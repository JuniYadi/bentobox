use super::*;
use std::fs;
use std::process::Command;

static NEXT_TEMP: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

struct Repo(PathBuf);
impl Repo {
    fn new() -> Self {
        let parent = std::env::temp_dir().join(format!("bentobox-worktree-{}-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos(), NEXT_TEMP.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
        fs::create_dir(&parent).unwrap();
        let path = parent.join("repo");
        fs::create_dir(&path).unwrap();
        run(&path, &["init", "-b", "main"]);
        run(&path, &["config", "user.email", "test@example.invalid"]);
        run(&path, &["config", "user.name", "BentoBox test"]);
        fs::write(path.join("tracked.txt"), "clean\n").unwrap();
        run(&path, &["add", "--", "tracked.txt"]);
        run(&path, &["commit", "-m", "initial"]);
        Self(path)
    }
}
impl Drop for Repo { fn drop(&mut self) { let _ = fs::remove_dir_all(self.0.parent().unwrap()); } }
fn run(cwd: &Path, args: &[&str]) {
    let output = Command::new("git").current_dir(cwd).args(args).env("GIT_TERMINAL_PROMPT", "0").output().unwrap();
    assert!(output.status.success(), "git {:?}: {}", args, String::from_utf8_lossy(&output.stderr));
}
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(unix)]
#[test]
fn worktree_disk_usage_counts_regular_files_and_reports_unavailable() { // [ADR-0003.D1] [ADR-0030.D4]
    let repo = Repo::new();
    let empty = repo.0.join("empty");
    fs::create_dir(&empty).unwrap();
    assert_eq!(directory_usage(&empty).unwrap(), 0);
    fs::create_dir(empty.join("nested")).unwrap();
    fs::write(empty.join("one"), b"123").unwrap();
    fs::write(empty.join("nested/two"), b"12345").unwrap();
    assert_eq!(directory_usage(&empty).unwrap(), 8);
    assert!(directory_usage(&empty.join("missing")).is_err());
    assert!(directory_usage(&empty.join("one")).is_err());

    let worktree = create(&repo.0, "disk-usage", "main", true).unwrap().unwrap().worktree;
    let path = Path::new(&worktree.path);
    assert!(managed_worktree_usage(&repo.0, path).unwrap().is_some());
    assert_eq!(managed_worktree_usage(&repo.0, &empty).unwrap(), None);
    fs::remove_dir_all(path).unwrap();
    assert!(managed_worktree_usage(&repo.0, path).is_err());
}

#[cfg(unix)]
#[test]
fn worktree_disk_usage_does_not_follow_symlinks() { // [ADR-0003.D1] [ADR-0030.D4]
    use std::os::unix::fs::symlink;
    let repo = Repo::new();
    let root = repo.0.join("usage");
    fs::create_dir(&root).unwrap();
    fs::write(root.join("file"), b"123").unwrap();
    symlink(&repo.0, root.join("outside")).unwrap();
    symlink(&root, root.join("cycle")).unwrap();
    symlink(root.join("missing"), root.join("broken")).unwrap();
    assert_eq!(directory_usage(&root).unwrap(), 3);
    assert!(directory_usage(&root.join("cycle")).is_err());
}

#[cfg(unix)]
#[test]
fn worktree_disk_usage_rejects_excessive_directory_depth() { // [ADR-0030.D4]
    let repo = Repo::new();
    let root = repo.0.join("deep");
    fs::create_dir(&root).unwrap();
    let mut dir = root.clone();
    for _ in 0..128 {
        dir.push("d");
        fs::create_dir(&dir).unwrap();
    }
    assert!(directory_usage(&root).is_err());
}

#[cfg(not(unix))]
#[test]
fn worktree_disk_usage_is_unavailable_on_unsupported_platforms() { // [ADR-0030.D4]
    assert!(directory_usage(Path::new(".")).is_err());
}

// [ADR-0003.D1] Changed paths retain non-ASCII characters and embedded newlines.
#[test]
fn changed_since_preserves_git_paths() {
    let repo = Repo::new();
    let base = resolve_commit(&repo.0, "main").unwrap();
    let created = create(&repo.0, "changed-paths", &base, true).unwrap().unwrap();
    let worktree = Path::new(&created.worktree.path);
    assert!(changed_since(&repo.0, &base, "bentobox/changed-paths").unwrap().is_empty());
    for name in ["café.txt", "line\nbreak.txt"] { fs::write(worktree.join(name), "content").unwrap(); }
    run(worktree, &["add", "--all"]);
    run(worktree, &["commit", "-m", "changed paths"]);
    assert_eq!(changed_since(&repo.0, &base, "bentobox/changed-paths").unwrap(), ["café.txt", "line\nbreak.txt"]);
}

// [ADR-0003.D1] Paths are relative to the selected workspace and cannot escape it.
#[test]
fn changed_since_respects_workspace_subdirectory() {
    let repo = Repo::new();
    let subdir = repo.0.join("nested");
    fs::create_dir(&subdir).unwrap();
    fs::write(subdir.join("base.txt"), "base").unwrap();
    run(&repo.0, &["add", "--all"]);
    run(&repo.0, &["commit", "-m", "add workspace"]);
    let base = resolve_commit(&repo.0, "HEAD").unwrap();
    fs::write(subdir.join("changed.txt"), "changed").unwrap();
    run(&repo.0, &["add", "--all"]);
    run(&repo.0, &["commit", "-m", "workspace change"]);
    assert_eq!(changed_since(&subdir, &base, "HEAD").unwrap(), ["changed.txt"]);

    fs::write(repo.0.join("outside.txt"), "outside").unwrap();
    run(&repo.0, &["add", "--all"]);
    run(&repo.0, &["commit", "-m", "outside change"]);
    let error = changed_since(&subdir, &base, "HEAD").unwrap_err();
    assert!(error.contains("outside the session workspace"), "{error}");
}

// [ADR-0003.D1] Changed files ignores moved repository HEAD and non-ancestor histories are rejected.
#[test]
fn changed_since_ignores_moved_head_and_rejects_non_ancestor() {
    let repo = Repo::new();
    let base = resolve_commit(&repo.0, "main").unwrap();
    let created = create(&repo.0, "moved-head", &base, true).unwrap().unwrap();
    let worktree = Path::new(&created.worktree.path);
    fs::write(worktree.join("task-only.txt"), "task content").unwrap();
    run(worktree, &["add", "task-only.txt"]);
    run(worktree, &["commit", "-m", "task commit"]);

    // Advance repo HEAD on main after the task branched.
    fs::write(repo.0.join("main-only.txt"), "main content").unwrap();
    run(&repo.0, &["add", "main-only.txt"]);
    run(&repo.0, &["commit", "-m", "main moved"]);

    let changed = changed_since(&repo.0, &base, "bentobox/moved-head").unwrap();
    assert_eq!(changed, ["task-only.txt"]);

    // If start is ahead of tip or on a non-ancestor branch, refuse it.
    let main_head = resolve_commit(&repo.0, "main").unwrap();
    let error = changed_since(&repo.0, &main_head, "bentobox/moved-head").unwrap_err();
    assert!(error.contains("not an ancestor"), "{error}");
}

#[test]
fn create_list_remove_worktree() { // [ADR-0003.D1]
    let repo = Repo::new();
    let created = create(&repo.0, "task_1", "main", true).unwrap().unwrap();
    let canonical_repo = repo.0.canonicalize().unwrap();
    let canonical_worktree = Path::new(&created.worktree.path).canonicalize().unwrap();
    assert!(!canonical_worktree.starts_with(&canonical_repo));
    let status = Command::new("git").args(["-C", repo.0.to_str().unwrap(), "status", "--porcelain"]).output().unwrap();
    assert!(status.status.success());
    assert!(status.stdout.is_empty(), "repository was dirtied: {}", String::from_utf8_lossy(&status.stdout));
    assert_eq!(created.worktree.branch.as_deref(), Some("bentobox/task_1"));
    assert!(Path::new(&created.worktree.path).join("tracked.txt").exists());
    assert_eq!(list(&repo.0, true).unwrap().len(), 1);
    remove(&repo.0, "task_1", false, true).unwrap();
    assert!(list(&repo.0, true).unwrap().is_empty());
}

#[test]
fn confirmed_instance_rejects_replacement_and_missing_marker() { // [ADR-0003.D1]
    let repo = Repo::new();
    let created = create(&repo.0, "task", "main", true).unwrap().unwrap().worktree;
    let path = Path::new(&created.path);
    let old = created.instance.unwrap();
    assert_eq!(list(&repo.0, true).unwrap()[0].instance.as_deref(), Some(old.as_str()));
    let marker = instance_marker(path).unwrap();
    fs::write(&marker, uuid::Uuid::new_v4().to_string()).unwrap();
    assert!(verify_instance(&repo.0, "task", path, &old).unwrap_err().contains("replaced"));
    assert!(marker.exists());
    fs::remove_file(&marker).unwrap();
    assert!(verify_instance(&repo.0, "task", path, &old).is_err());
    assert!(!marker.exists());
    let legacy = list(&repo.0, true).unwrap()[0].instance.clone().unwrap();
    assert_ne!(old, legacy);
    assert_eq!(list(&repo.0, true).unwrap()[0].instance.as_deref(), Some(legacy.as_str()));
    run(&repo.0, &["worktree", "remove", "--", &created.path]);
    run(&repo.0, &["branch", "-D", "bentobox/task"]);
    let replacement = create(&repo.0, "task", "main", true).unwrap().unwrap().worktree;
    fs::write(path.join("sentinel"), "keep").unwrap();
    assert!(verify_instance(&repo.0, "task", path, &legacy).unwrap_err().contains("replaced"));
    assert_eq!(fs::read_to_string(path.join("sentinel")).unwrap(), "keep");
    assert!(verify_instance(&repo.0, "task", path, replacement.instance.as_deref().unwrap()).is_ok());
}

#[test]
fn confirmed_instance_rejects_foreign_repository_at_worktree_path() { // [ADR-0003.D1]
    let repo = Repo::new();
    let worktree = create(&repo.0, "task", "main", true).unwrap().unwrap().worktree;
    let path = Path::new(&worktree.path);
    let instance = worktree.instance.unwrap();
    fs::remove_dir_all(path).unwrap();
    fs::create_dir_all(path).unwrap();
    run(path, &["init", "-b", "main"]);
    fs::write(path.join(".git/bentobox-instance"), &instance).unwrap();
    fs::write(path.join("sentinel"), "foreign data").unwrap();
    assert!(verify_instance(&repo.0, "task", path, &instance).unwrap_err().contains("replaced"));
    assert_eq!(fs::read_to_string(path.join("sentinel")).unwrap(), "foreign data");
}

#[test]
fn recreate_worktree_preserves_committed_changes() { // [ADR-0003.D1]
    let repo = Repo::new();
    let created = create(&repo.0, "resume", "main", true).unwrap().unwrap();
    let worktree = Path::new(&created.worktree.path);
    fs::write(worktree.join("task.txt"), "preserved commit\n").unwrap();
    run(worktree, &["add", "--", "task.txt"]);
    run(worktree, &["commit", "-m", "task work"]);
    remove(&repo.0, "resume", false, true).unwrap();
    let error = create(&repo.0, "resume", "main", true).unwrap_err();
    assert!(error.contains("already exists"));
    let preserved = git(&repo.0, &["show", "bentobox/resume:task.txt"]).unwrap();
    assert_eq!(preserved, "preserved commit\n");
}

#[test]
fn retry_reuses_existing_managed_worktree() { // [ADR-0026.D1]
    let repo = Repo::new();
    let claim = uuid::Uuid::new_v4().to_string();
    let created = create_claimed(&repo.0, "retry", "main", None, usize::MAX, &[], &claim).unwrap().unwrap();
    fs::write(Path::new(&created.worktree.path).join("unfinished.txt"), "keep me").unwrap();
    let retried = create_claimed(&repo.0, "retry", "main", None, usize::MAX, &[], &claim).unwrap().unwrap();
    assert_eq!(retried.worktree.path, created.worktree.path);
    assert_eq!(fs::read_to_string(Path::new(&retried.worktree.path).join("unfinished.txt")).unwrap(), "keep me");
}

#[test]
fn cleanup_removes_clean_worktree_and_branch() { // [ADR-0026.D1]
    let repo = Repo::new();
    let created = create(&repo.0, "clean", "main", true).unwrap().unwrap();
    cleanup(&repo.0, "clean", repo.0.parent().unwrap(), false).unwrap();
    assert!(!Path::new(&created.worktree.path).exists());
    assert!(git_output(&repo.0, &["show-ref", "--verify", "--quiet", "refs/heads/bentobox/clean"], true).unwrap().is_none());
}

#[test]
fn cleanup_backs_up_dirty_changes_before_removal() { // [ADR-0026.D1]
    let repo = Repo::new();
    let created = create(&repo.0, "dirty-backup", "main", true).unwrap().unwrap();
    fs::write(Path::new(&created.worktree.path).join("new.txt"), "precious changes\n").unwrap();
    cleanup(&repo.0, "dirty-backup", repo.0.parent().unwrap(), false).unwrap();
    let backup = fs::read_dir(repo.0.parent().unwrap().join("worktree-backups")).unwrap().next().unwrap().unwrap().path();
    assert!(fs::read_to_string(backup).unwrap().contains("+precious changes"));
    assert!(!Path::new(&created.worktree.path).exists());
}

#[test]
fn cleanup_preserves_ignored_data() { // [ADR-0026.D1]
    let repo = Repo::new();
    let created = create(&repo.0, "ignored-data", "main", true).unwrap().unwrap();
    let path = Path::new(&created.worktree.path);
    fs::write(path.join(".gitignore"), "private-data\n").unwrap();
    fs::write(path.join("private-data"), "valuable ignored data").unwrap();
    let err = cleanup(&repo.0, "ignored-data", repo.0.parent().unwrap(), false).unwrap_err();
    assert!(err.contains("worktree has ignored files; preserved at"));
    assert_eq!(fs::read_to_string(path.join("private-data")).unwrap(), "valuable ignored data");
}

#[test]
fn cleanup_preserves_untracked_nested_git_repository() { // [ADR-0026.D1]
    let repo = Repo::new();
    let created = create(&repo.0, "nested-git-data", "main", true).unwrap().unwrap();
    let path = Path::new(&created.worktree.path);
    let sub = path.join("sub-repo");
    fs::create_dir_all(&sub).unwrap();
    run(&sub, &["init", "-b", "main"]);
    fs::write(sub.join("subfile"), "sub-precious").unwrap();
    let err = cleanup(&repo.0, "nested-git-data", repo.0.parent().unwrap(), false).unwrap_err();
    assert!(err.contains("untracked nested repository"));
    assert!(sub.join("subfile").exists());
    assert_eq!(fs::read_to_string(sub.join("subfile")).unwrap(), "sub-precious");
}

#[test]
fn cleanup_keeps_dirty_worktree_if_backup_fails() { // [ADR-0026.D1]
    let repo = Repo::new();
    let created = create(&repo.0, "failed-backup", "main", true).unwrap().unwrap();
    fs::write(Path::new(&created.worktree.path).join("new.txt"), "preserve\n").unwrap();
    let not_a_directory = repo.0.parent().unwrap().join("file");
    fs::write(&not_a_directory, "file").unwrap();
    assert!(cleanup(&repo.0, "failed-backup", &not_a_directory, false).is_err());
    assert!(Path::new(&created.worktree.path).join("new.txt").exists());
}

#[test]
fn committed_work_is_bundled_before_cleanup() { // [ADR-0026.D1]
    let repo = Repo::new();
    let created = create(&repo.0, "committed", "main", true).unwrap().unwrap();
    let path = Path::new(&created.worktree.path);
    fs::write(path.join("commit.txt"), "valuable work\n").unwrap();
    run(path, &["add", "commit.txt"]);
    run(path, &["commit", "-m", "valuable work"]);
    let commit = git(path, &["rev-parse", "HEAD"]).unwrap().trim().to_owned();
    cleanup(&repo.0, "committed", repo.0.parent().unwrap(), false).unwrap();
    let backup = fs::read_dir(repo.0.parent().unwrap().join("worktree-backups")).unwrap().next().unwrap().unwrap().path();
    let refs = Command::new("git").args(["bundle", "list-heads", backup.to_str().unwrap()]).output().unwrap();
    assert!(refs.status.success());
    assert!(String::from_utf8(refs.stdout).unwrap().contains(&commit));
    assert!(!path.exists());
}

#[test]
fn committed_worktree_survives_failed_backup_and_review_cleanup() { // [ADR-0026.D1]
    let repo = Repo::new();
    let created = create(&repo.0, "committed-safe", "main", true).unwrap().unwrap();
    let path = Path::new(&created.worktree.path);
    fs::write(path.join("commit.txt"), "valuable work\n").unwrap();
    run(path, &["add", "commit.txt"]);
    run(path, &["commit", "-m", "valuable work"]);
    let invalid = repo.0.parent().unwrap().join("not-a-directory");
    fs::write(&invalid, "file").unwrap();
    assert!(cleanup(&repo.0, "committed-safe", &invalid, false).is_err());
    assert!(path.exists());
    assert!(git_output(&repo.0, &["show-ref", "--verify", "--quiet", "refs/heads/bentobox/committed-safe"], true).unwrap().is_some());
    cleanup(&repo.0, "committed-safe", repo.0.parent().unwrap(), true).unwrap();
    assert!(path.exists());
}

#[test]
fn existing_branch_checked_out_elsewhere_returns_clear_error() { // [ADR-0003.D1]
    let repo = Repo::new();
    run(&repo.0, &["branch", "bentobox/busy", "main"]);
    let elsewhere = repo.0.parent().unwrap().join("other worktree");
    run(&repo.0, &["worktree", "add", "--", elsewhere.to_str().unwrap(), "bentobox/busy"]);
    let error = create(&repo.0, "busy", "main", true).unwrap_err();
    assert!(error.contains("Branch bentobox/busy is already checked out at"), "{error}");
    assert!(error.contains(elsewhere.to_str().unwrap()), "{error}");
}

#[test]
fn opt_out_has_no_git_or_filesystem_effects() { // [ADR-0003.D1]
    let repo = Repo::new();
    assert!(create(&repo.0, "../escape", "-main", false).unwrap().is_none());
    assert!(list(&repo.0, false).unwrap().is_empty());
    remove(&repo.0, "../escape", false, false).unwrap();
    assert!(!repo.0.parent().unwrap().join(".bentobox-worktrees").exists());
}

#[test]
fn dirty_worktree_is_protected_unless_forced() { // [ADR-0003.D1]
    let repo = Repo::new();
    let created = create(&repo.0, "dirty", "main", true).unwrap().unwrap();
    fs::write(Path::new(&created.worktree.path).join("untracked.txt"), "keep me").unwrap();
    assert!(remove(&repo.0, "dirty", false, true).unwrap_err().contains("modified or untracked"));
    assert!(Path::new(&created.worktree.path).exists());
    remove(&repo.0, "dirty", true, true).unwrap();
    assert!(!Path::new(&created.worktree.path).exists());
}

#[test]
fn reject_injection_and_traversal_inputs() { // [ADR-0003.D1]
    let repo = Repo::new();
    for id in ["../escape", "-f", "a/b", ""] { assert!(create(&repo.0, id, "main", true).is_err()); }
    for branch in ["-main", "../main", "main/..", "bad name"] { assert!(create(&repo.0, "safe", branch, true).is_err()); }
    assert!(!repo.0.parent().unwrap().join("escape").exists());
}

#[test]
fn non_git_directory_returns_clear_error() { // [ADR-0003.D1]
    let dir = std::env::temp_dir().join(format!("bentobox-notgit-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    fs::create_dir_all(&dir).unwrap();
    let error = list(&dir, true).unwrap_err();
    assert!(error.contains("Not a Git repository"), "{error}");
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn resolves_editor_precedence_without_os_fallback() {
    // [ADR-0035.D4] A missing editor must not silently launch a file manager.
    let store = Store::open(":memory:").unwrap();

    assert!(resolve_editor_with(&store, None, None).is_none());

    // With $EDITOR
    assert!(resolve_editor_with(&store, None, Some("nano")).is_none());

    // With $VISUAL and $EDITOR
    let (prog, args) = resolve_editor_with(&store, Some("code --wait"), Some("nano")).unwrap();
    assert_eq!(prog, "code");
    assert_eq!(args, vec!["--wait"]);
    // [ADR-0035.D4] Quoted editor paths preserve spaces and arguments.
    let (prog, args) = resolve_editor_with(&store, Some("\"/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code\" --wait"), None).unwrap();
    assert_eq!(prog, "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code");
    // [ADR-0035.D4] A configured but missing editor is not available.
    assert!(!editor_program_available("/definitely-missing-bentobox-editor"));
    assert_eq!(args, vec!["--wait"]);

    // With general.editor setting overriding env
    store.connection().unwrap().execute(
        "INSERT INTO settings (key, value_type, value) VALUES ('general.editor', 'string', '\"subl -n\"')",
        [],
    ).unwrap();
    let (prog, args) = resolve_editor_with(&store, Some("code --wait"), Some("nano")).unwrap();
    assert_eq!(prog, "subl");
    assert_eq!(args, vec!["-n"]);
}

// [ADR-0035.D4] Saved commands use the launcher parser and require an available, non-terminal editor.
#[cfg(unix)]
#[test]
fn saved_editor_commands_validate_programs_and_literal_arguments() {
    use std::os::unix::fs::PermissionsExt;
    let repo = Repo::new();
    let program = repo.0.join("GUI editor");
    fs::write(&program, "#!/bin/sh\nexit 0\n").unwrap();
    fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
    let command = format!("\"{}\" --wait 'literal argument'", program.display());
    assert!(valid_editor_setting(&command));
    assert_eq!(parse_editor_command(&command).unwrap(), (program.to_str().unwrap().to_owned(), vec!["--wait".into(), "literal argument".into()]));
    assert!(valid_editor_setting(""), "empty is unset");
    for invalid in [" ", "'' --wait", "\"unterminated", "/definitely-missing-bentobox-editor", "nano", "/usr/bin/vim --wait"] {
        assert!(!valid_editor_setting(invalid), "{invalid:?} must be rejected");
    }
    fs::set_permissions(&program, fs::Permissions::from_mode(0o644)).unwrap();
    assert!(!valid_editor_setting(&command), "a file without execute permission is not an editor");
}

#[test]
fn validates_registered_project_root_and_managed_worktree_paths() {
    // [ADR-0035.D4] Path must be a directory that is a registered project root or managed worktree.
    let store = Store::open(":memory:").unwrap();
    let repo = Repo::new();
    let repo_canonical = repo.0.canonicalize().unwrap();
    let repo_str = repo_canonical.to_str().unwrap();

    // Not registered yet
    assert!(validate_editor_path(&store, repo_str).is_err());

    // Register project root
    store.connection().unwrap().execute(
        "INSERT INTO projects (name, root_path) VALUES ('test-proj', ?1)",
        [repo_str],
    ).unwrap();

    // Registered project root is allowed
    let validated_root = validate_editor_path(&store, repo_str).unwrap();
    assert_eq!(validated_root, repo_canonical);

    // Create a managed worktree
    let created = create(&repo.0, "editor-task", "main", true).unwrap().unwrap();
    let wt_path = created.worktree.path;

    // Managed worktree is allowed
    let validated_wt = validate_editor_path(&store, &wt_path).unwrap();
    assert_eq!(validated_wt, Path::new(&wt_path).canonicalize().unwrap());

    // Arbitrary external directory is rejected
    let temp_dir = std::env::temp_dir();
    assert!(validate_editor_path(&store, temp_dir.to_str().unwrap()).is_err());

    // Non-existent path is rejected
    let non_existent = repo.0.join("does-not-exist");
    assert!(validate_editor_path(&store, non_existent.to_str().unwrap()).is_err());
}

#[test]
fn editor_status_reports_why_the_worktree_cannot_be_opened() {
    // [ADR-0035.D4] The panel needs a reason, not just a disabled button, and there is no OS fallback.
    let store = Store::open(":memory:").unwrap();
    let repo = Repo::new();
    let created = create(&repo.0, "editor-status", "main", true).unwrap().unwrap();
    let repo_canonical = repo.0.canonicalize().unwrap();
    store.connection().unwrap().execute("INSERT INTO projects (name, root_path) VALUES ('p', ?1)", [repo_canonical.to_str().unwrap()]).unwrap();

    let none = editor_status_with(&store, &created.worktree.path, None, None);
    assert_eq!((none.available, none.reason), (false, Some(EditorBlock::NoEditor)));

    let missing = editor_status_with(&store, &created.worktree.path, Some("/definitely-missing-bentobox-editor"), None);
    assert_eq!((missing.available, missing.reason), (false, Some(EditorBlock::EditorMissing)));

    let invalid = editor_status_with(&store, std::env::temp_dir().to_str().unwrap(), Some("/bin/sh"), None);
    assert_eq!((invalid.available, invalid.reason), (false, Some(EditorBlock::InvalidWorktree)));

    let ready = editor_status_with(&store, &created.worktree.path, Some("/bin/sh"), None);
    assert_eq!((ready.available, ready.reason), (true, None));
    assert_eq!(serde_json::to_value(&none).unwrap(), serde_json::json!({"available": false, "reason": "no_editor"}));
}

#[test]
fn worktree_diff_and_merge_lifecycle() { // [ADR-0038.D2]
    let repo = Repo::new();
    let created = create(&repo.0, "diff_merge_task", "main", true).unwrap().unwrap();
    let wt_path = Path::new(&created.worktree.path);
    fs::write(wt_path.join("feature.txt"), "hello worktree\n").unwrap();
    run(wt_path, &["add", "feature.txt"]);
    run(wt_path, &["commit", "-m", "add feature"]);

    let diff_summary = worktree_diff(&repo.0, "diff_merge_task", "main").unwrap();
    assert_eq!(diff_summary.files_changed, 1);
    assert!(diff_summary.additions >= 1);
    assert!(diff_summary.diff.contains("hello worktree"));

    let merge_res = merge_worktree(&repo.0, "diff_merge_task", "main").unwrap();
    assert!(merge_res.success, "merge should succeed: {}", merge_res.message);
    assert!(repo.0.join("feature.txt").exists());
}

#[test]
fn worktree_diff_includes_final_changes_without_mutating_files_or_index() { // [ADR-0038.D2]
    let repo = Repo::new();
    fs::write(repo.0.join(".gitignore"), "ignored.txt\n").unwrap();
    run(&repo.0, &["add", ".gitignore"]);
    run(&repo.0, &["commit", "-m", "ignore fixture"]);
    let created = create(&repo.0, "all-layers", "main", true).unwrap().unwrap();
    let wt = Path::new(&created.worktree.path);
    assert!(worktree_diff(&repo.0, "all-layers", "main").unwrap().diff.is_empty());

    fs::write(wt.join("committed.txt"), "committed content\n").unwrap();
    run(wt, &["add", "committed.txt"]);
    run(wt, &["commit", "-m", "task commit"]);
    fs::write(wt.join("tracked.txt"), "staged content\n").unwrap();
    run(wt, &["add", "tracked.txt"]);
    fs::write(wt.join("tracked.txt"), "unstaged content\n").unwrap();
    fs::write(wt.join("new\nfile.txt"), "untracked content\n").unwrap();
    fs::write(wt.join("binary.dat"), [0, 1, 2, 255]).unwrap();
    fs::write(wt.join("empty.txt"), "").unwrap();
    fs::write(wt.join("ignored.txt"), "ignored content\n").unwrap();
    let index_path = git(wt, &["rev-parse", "--git-path", "index"]).unwrap();
    let index = wt.join(index_path.trim());
    let before_index = fs::read(&index).unwrap();
    let before_status = git(wt, &["status", "--porcelain=v1", "-z", "--untracked-files=all"]).unwrap();
    let before_file = fs::read(wt.join("tracked.txt")).unwrap();

    let result = worktree_diff(&repo.0, "all-layers", "main").unwrap();
    assert_eq!(result.files_changed, 5);
    assert_eq!((result.additions, result.deletions), (3, 1));
    for text in ["committed content", "unstaged content", "Untracked file:", "untracked content", "binary.dat", "Binary file", "empty.txt"] {
        assert!(result.diff.contains(text), "missing {text:?} in {}", result.diff);
    }
    assert!(!result.diff.contains("+staged content"));
    assert!(result.incomplete);
    assert!(!result.diff.contains("ignored content"));
    assert_eq!(fs::read(&index).unwrap(), before_index);
    assert_eq!(fs::read(wt.join("tracked.txt")).unwrap(), before_file);
    assert_eq!(git(wt, &["status", "--porcelain=v1", "-z", "--untracked-files=all"]).unwrap(), before_status);
    assert!(worktree_diff(&repo.0, "all-layers", "missing-branch").is_err());
    assert!(worktree_diff(&repo.0, "missing-task", "main").is_err());
}

#[test]
fn worktree_diff_reports_each_uncommitted_layer_by_itself() { // [ADR-0038.D2]
    for layer in ["staged", "unstaged", "untracked"] {
        let repo = Repo::new();
        let created = create(&repo.0, layer, "main", true).unwrap().unwrap();
        let wt = Path::new(&created.worktree.path);
        let file = if layer == "untracked" { "-new file.txt" } else { "tracked.txt" };
        fs::write(wt.join(file), format!("{layer} content\n")).unwrap();
        if layer == "staged" { run(wt, &["add", "--", file]); }
        let result = worktree_diff(&repo.0, layer, "main").unwrap();
        assert_eq!(result.files_changed, 1, "{layer}");
        assert!(result.diff.contains(&format!("{layer} content")), "{layer}: {}", result.diff);
    }
}

#[test]
fn worktree_diff_and_inventory_use_frontend_wire_names() { // [ADR-0038.D2]
    let repo = Repo::new();
    let worktree = create(&repo.0, "wire", "main", true).unwrap().unwrap().worktree;
    let inventory = serde_json::to_value(&worktree).unwrap();
    assert_eq!(inventory["taskId"], "wire");
    assert!(inventory.get("updatedAtSecs").is_some());
    assert!(inventory.get("task_id").is_none());
    let summary = worktree_diff(&repo.0, "wire", "main").unwrap();
    let json = serde_json::to_value(summary).unwrap();
    assert_eq!(json["filesChanged"], 0);
    assert!(json.get("files_changed").is_none());
}

#[test]
fn worktree_diff_counts_only_the_final_tracked_state() { // [ADR-0038.D2]
    let repo = Repo::new();
    let created = create(&repo.0, "net-counts", "main", true).unwrap().unwrap();
    let wt = Path::new(&created.worktree.path);
    fs::write(wt.join("tracked.txt"), "committed\n").unwrap();
    run(wt, &["add", "tracked.txt"]);
    run(wt, &["commit", "-m", "task change"]);
    fs::write(wt.join("tracked.txt"), "staged\n").unwrap();
    run(wt, &["add", "tracked.txt"]);
    fs::write(wt.join("tracked.txt"), "final\n").unwrap();
    let result = worktree_diff(&repo.0, "net-counts", "main").unwrap();
    assert_eq!((result.files_changed, result.additions, result.deletions), (1, 1, 1));
    assert!(result.diff.contains("+final"));
    assert!(!result.diff.contains("+committed"));
    assert!(!result.diff.contains("+staged"));
}

#[test]
fn worktree_diff_ignores_forced_git_color() { // [ADR-0038.D2]
    let repo = Repo::new();
    run(&repo.0, &["config", "color.ui", "always"]);
    let created = create(&repo.0, "no-color", "main", true).unwrap().unwrap();
    let wt = Path::new(&created.worktree.path);
    fs::write(wt.join("tracked.txt"), "changed\n").unwrap();
    let result = worktree_diff(&repo.0, "no-color", "main").unwrap();
    assert!(result.diff.contains("+changed"));
    assert!(!result.diff.contains('\u{1b}'));
    assert_eq!((result.files_changed, result.additions, result.deletions), (1, 1, 1));
}

#[test]
fn worktree_diff_reports_cancelled_index_changes() { // [ADR-0038.D2]
    let repo = Repo::new();
    let created = create(&repo.0, "cancelled", "main", true).unwrap().unwrap();
    let wt = Path::new(&created.worktree.path);
    fs::write(wt.join("tracked.txt"), "staged\n").unwrap();
    run(wt, &["add", "tracked.txt"]);
    fs::write(wt.join("tracked.txt"), "clean\n").unwrap();
    let result = worktree_diff(&repo.0, "cancelled", "main").unwrap();
    assert!(result.diff.contains("no net difference"));
    assert_eq!((result.additions, result.deletions), (0, 0));
}

#[test]
fn worktree_diff_handles_non_utf8_content_and_unicode_paths() { // [ADR-0038.D2]
    let repo = Repo::new();
    let created = create(&repo.0, "nonutf8", "main", true).unwrap().unwrap();
    let wt = Path::new(&created.worktree.path);
    fs::write(wt.join("tracked.txt"), b"tracked \xff\n").unwrap();
    fs::write(wt.join("café.txt"), "unicode content\n").unwrap();
    let result = worktree_diff(&repo.0, "nonutf8", "main").unwrap();
    assert_eq!(result.files_changed, 2);
    assert!(result.diff.contains("non-UTF-8"));
    assert!(result.diff.contains("unicode content"));
    assert!(result.diff.contains("café.txt"));
    assert!(result.incomplete);
}

// macOS filesystems reject non-UTF-8 path components at creation time.
#[cfg(all(unix, not(target_os = "macos")))]
#[test]
fn worktree_diff_handles_non_utf8_paths() { // [ADR-0038.D2]
    use std::os::unix::ffi::OsStringExt;
    let repo = Repo::new();
    let created = create(&repo.0, "nonutf8-path", "main", true).unwrap().unwrap();
    let wt = Path::new(&created.worktree.path);
    fs::write(wt.join(std::ffi::OsString::from_vec(b"odd-\xff.txt".to_vec())), b"untracked \xfe\n").unwrap();
    let result = worktree_diff(&repo.0, "nonutf8-path", "main").unwrap();
    assert_eq!(result.files_changed, 1);
    assert!(result.diff.contains("Filename contains non-UTF-8"));
    assert!(result.diff.contains("Content contains non-UTF-8"));
    assert!(result.incomplete);
}

#[test]
fn worktree_diff_bounds_large_and_many_untracked_files() { // [ADR-0038.D2]
    let repo = Repo::new();
    let created = create(&repo.0, "bounded", "main", true).unwrap().unwrap();
    let wt = Path::new(&created.worktree.path);
    fs::write(wt.join("000-large.bin"), vec![0; 128 * 1024]).unwrap();
    for i in 0..270 { fs::write(wt.join(format!("file-{i:03}.txt")), "content\n").unwrap(); }
    let result = worktree_diff(&repo.0, "bounded", "main").unwrap();
    assert!(result.incomplete);
    assert!(result.diff.contains("content omitted (32 KiB limit)"));
    assert!(result.diff.contains("Additional untracked files omitted"));
    assert_eq!(result.files_changed, 256);
    assert!(result.diff.len() < 1024 * 1024);
}

#[test]
fn worktree_diff_reports_unreadable_entries_without_losing_other_files() { // [ADR-0038.D2]
    let repo = Repo::new();
    let created = create(&repo.0, "partial", "main", true).unwrap().unwrap();
    let wt = Path::new(&created.worktree.path);
    let nested = wt.join("nested");
    fs::create_dir(&nested).unwrap();
    run(&nested, &["init"]);
    fs::write(wt.join("visible.txt"), "visible content\n").unwrap();
    let result = worktree_diff(&repo.0, "partial", "main").unwrap();
    assert!(result.incomplete);
    assert!(result.diff.contains("Could not read untracked file"));
    assert!(result.diff.contains("visible content"));
}

#[test]
fn session_worktree_resolves_via_session_workspace_path_not_arbitrary_client_path() { // [ADR-0038.D2]
    let repo = Repo::new();
    let created = create(&repo.0, "client_path_task", "main", true).unwrap().unwrap();
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("session_client_path").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.0.to_str().unwrap(), session_id]).unwrap();
    let task = crate::session::PlanTask { id: "client_path_task".into(), title: "Task".into(), team: String::new(), harness: "omp".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: vec![], estimated_tokens: None, pinned: false, prompt: None, base_branch: None, start_commit: None, status: "queued".into() };
    let plan = crate::session::propose(&store, session_id, vec![task]).unwrap();
    crate::session::approve(&store, session_id, plan.revision).unwrap();
    let claim = store.worktree_claim(session_id, plan.revision, "client_path_task", true).unwrap().unwrap();
    store.establish_worktree_claim(session_id, plan.revision, "client_path_task", &claim).unwrap();
    let marker = claim_marker(Path::new(&created.worktree.path)).unwrap();
    fs::write(marker, &claim).unwrap();

    // Passing another path of another repo fails managed_root check
    let other_repo = Repo::new();
    assert!(session_worktree(&store, session_id, &other_repo.0, "client_path_task").is_err());

    // Correct session resolution succeeds
    let session = store.list_sessions().unwrap().into_iter().find(|s| s.id == session_id).unwrap();
    let resolved = session_worktree(&store, session_id, Path::new(&session.workspace_path), "client_path_task").unwrap();
    assert_eq!(resolved.as_deref(), Some(Path::new(&created.worktree.path)));
}

#[test]
fn legacy_task_id_alone_never_establishes_ownership() { // [ADR-0038.D6]
    let repo = Repo::new();
    let created = create(&repo.0, "legacy_task", "main", true).unwrap().unwrap();
    let path = Path::new(&created.worktree.path);
    let bytes = [0, 1, 2, 0xff, b'\n'];
    fs::write(path.join("unsaved.bin"), bytes).unwrap();
    let refs_before = git(&repo.0, &["for-each-ref", "--format=%(refname) %(objectname)"]).unwrap();
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("legacy").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.0.to_str().unwrap(), session_id]).unwrap();
    let task = crate::session::PlanTask { id: "legacy_task".into(), title: "Legacy task".into(), team: String::new(), harness: "omp".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: vec![], estimated_tokens: None, pinned: false, prompt: None, base_branch: None, start_commit: None, status: "queued".into() };
    let plan = crate::session::propose(&store, session_id, vec![task]).unwrap();

    assert!(session_worktree(&store, session_id, &repo.0, "legacy_task").unwrap_err().contains("ownership is unknown"));
    assert!(store.worktree_claim(session_id, plan.revision, "legacy_task", false).unwrap().is_none());
    assert!(!claim_marker(path).unwrap().exists());
    assert_eq!(fs::read(path.join("unsaved.bin")).unwrap(), bytes);
    assert_eq!(git(&repo.0, &["for-each-ref", "--format=%(refname) %(objectname)"]).unwrap(), refs_before);
}

#[test]
fn prior_revision_claim_is_not_automatically_transferred() { // [ADR-0038.D6]
    let repo = Repo::new();
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("revision").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.0.to_str().unwrap(), session_id]).unwrap();
    let task = crate::session::PlanTask { id: "revision_task".into(), title: "Revision task".into(), team: String::new(), harness: "omp".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: vec![], estimated_tokens: None, pinned: false, prompt: None, base_branch: None, start_commit: None, status: "queued".into() };
    let plan = crate::session::propose(&store, session_id, vec![task]).unwrap();
    let claim = store.worktree_claim(session_id, plan.revision, "revision_task", true).unwrap().unwrap();
    let worktree = create_claimed(&repo.0, "revision_task", "main", None, 10, &[], &claim).unwrap().unwrap().worktree;
    store.establish_worktree_claim(session_id, plan.revision, "revision_task", &claim).unwrap();
    let marker = claim_marker(Path::new(&worktree.path)).unwrap();
    let original_marker = fs::read(&marker).unwrap();
    let refs_before = git(&repo.0, &["for-each-ref", "--format=%(refname) %(objectname)"]).unwrap();
    store.mutate_plan(session_id, |raw| {
        let mut plan: crate::session::Plan = serde_json::from_str(&raw.unwrap()).unwrap();
        plan.revision += 1;
        Ok((serde_json::to_string(&plan).unwrap(), ()))
    }).unwrap();

    assert!(session_worktree(&store, session_id, &repo.0, "revision_task").unwrap_err().contains("ownership is unknown"));
    assert!(store.worktree_claim(session_id, plan.revision + 1, "revision_task", false).unwrap().is_none());
    assert!(store.worktree_claim_established(session_id, plan.revision, "revision_task").unwrap());
    assert_eq!(fs::read(marker).unwrap(), original_marker);
    assert_eq!(git(&repo.0, &["for-each-ref", "--format=%(refname) %(objectname)"]).unwrap(), refs_before);
}

#[test]
fn interrupted_claim_and_matching_marker_do_not_establish_ownership() { // [ADR-0038.D6]
    let repo = Repo::new();
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("interrupted").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.0.to_str().unwrap(), session_id]).unwrap();
    let task = crate::session::PlanTask { id: "interrupted_task".into(), title: "Interrupted task".into(), team: String::new(), harness: "omp".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: vec![], estimated_tokens: None, pinned: false, prompt: None, base_branch: None, start_commit: None, status: "queued".into() };
    let plan = crate::session::propose(&store, session_id, vec![task]).unwrap();
    let claim = store.worktree_claim(session_id, plan.revision, "interrupted_task", true).unwrap().unwrap();
    let worktree = create_claimed(&repo.0, "interrupted_task", "main", None, 10, &[], &claim).unwrap().unwrap().worktree;
    let path = Path::new(&worktree.path);
    let marker = claim_marker(path).unwrap();
    let original_marker = fs::read(&marker).unwrap();
    fs::write(path.join("unsaved"), b"preserve\0bytes").unwrap();
    let refs_before = git(&repo.0, &["for-each-ref", "--format=%(refname) %(objectname)"]).unwrap();

    assert!(session_worktree(&store, session_id, &repo.0, "interrupted_task").unwrap_err().contains("never established"));
    assert!(!store.worktree_claim_established(session_id, plan.revision, "interrupted_task").unwrap());
    assert_eq!(fs::read(marker).unwrap(), original_marker);
    assert_eq!(fs::read(path.join("unsaved")).unwrap(), b"preserve\0bytes");
    assert_eq!(git(&repo.0, &["for-each-ref", "--format=%(refname) %(objectname)"]).unwrap(), refs_before);
}

#[test]
fn markerless_reserved_claim_is_not_ownership() { // [ADR-0038.D6]
    let repo = Repo::new();
    let worktree = create(&repo.0, "reserved_task", "main", true).unwrap().unwrap().worktree;
    let path = Path::new(&worktree.path);
    fs::write(path.join("unsaved"), b"preserve\0bytes").unwrap();
    let refs_before = git(&repo.0, &["for-each-ref", "--format=%(refname) %(objectname)"]).unwrap();
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("reserved").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.0.to_str().unwrap(), session_id]).unwrap();
    let task = crate::session::PlanTask { id: "reserved_task".into(), title: "Reserved task".into(), team: String::new(), harness: "omp".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: vec![], estimated_tokens: None, pinned: false, prompt: None, base_branch: None, start_commit: None, status: "queued".into() };
    let plan = crate::session::propose(&store, session_id, vec![task]).unwrap();
    let claim = store.worktree_claim(session_id, plan.revision, "reserved_task", true).unwrap().unwrap();

    assert!(session_worktree(&store, session_id, &repo.0, "reserved_task").unwrap_err().contains("never established"));
    assert_eq!(store.worktree_claim(session_id, plan.revision, "reserved_task", false).unwrap().as_deref(), Some(claim.as_str()));
    assert!(!store.worktree_claim_established(session_id, plan.revision, "reserved_task").unwrap());
    assert!(!claim_marker(path).unwrap().exists());
    assert_eq!(fs::read(path.join("unsaved")).unwrap(), b"preserve\0bytes");
    assert_eq!(git(&repo.0, &["for-each-ref", "--format=%(refname) %(objectname)"]).unwrap(), refs_before);
}

#[test]
fn adoption_task_lease_refuses_a_competing_holder() { // [ADR-0038.D6]
    let repo = Repo::new();
    let lease = lock_task(&repo.0, "lease_test").unwrap();
    assert!(lock_task(&repo.0, "lease_test").is_err());
    drop(lease);
    assert!(lock_task(&repo.0, "lease_test").is_ok());
}

#[test]
fn adoption_audit_redacts_secrets_in_evidence() { // [ADR-0038.D6]
    let repo = Repo::new();
    let task_id = "sk-abcd1234";
    let worktree = create(&repo.0, task_id, "main", true).unwrap().unwrap().worktree;
    let store = Store::open(":memory:").unwrap();
    let id = store.create_session("adoption").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.0.to_str().unwrap(), id]).unwrap();
    let task = crate::session::PlanTask { id: task_id.into(), title: "Task".into(), team: String::new(), harness: "omp".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: vec![], estimated_tokens: None, pinned: false, prompt: None, base_branch: None, start_commit: None, status: "queued".into() };
    let plan = crate::session::propose(&store, id, vec![task]).unwrap();
    let claim = store.worktree_claim(id, plan.revision, task_id, true).unwrap().unwrap();
    let incarnation = store.session_incarnation(id).unwrap();
    let path = Path::new(&worktree.path);
    let head = resolve_commit(path, "HEAD").unwrap();
    let evidence = AdoptionEvidence { session_id: id, incarnation: &incarnation, revision: plan.revision, task_id, task_status: "queued", path, instance: worktree.instance.as_deref().unwrap(), head: &head, recorded_baseline: None, baseline: &head, claim: &claim };
    let unrelated = store.create_session("unrelated").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.0.to_str().unwrap(), unrelated]).unwrap();
    store.connection().unwrap().execute("INSERT INTO session_plans (session_id, plan) VALUES (?1, '{')", [unrelated]).unwrap();
    let _task = lock_task(&repo.0, task_id).unwrap();
    let _repository = lock_repository(&repo.0).unwrap();
    let active = store.create_task(unrelated, "unknown", "running").unwrap();
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    assert!(!claim_marker(path).unwrap().exists());
    store.connection().unwrap().execute("DELETE FROM tasks WHERE id = ?1", [active]).unwrap();
    adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).unwrap();
    let events = store.events(id, 0, 100).unwrap();
    let audit = events.iter().find(|event| event.kind == "worktree_adopted").unwrap();
    assert!(!audit.payload.to_string().contains(task_id));
}

#[test]
fn adoption_marker_is_atomic_and_never_replaces_evidence() { // [ADR-0038.D6]
    let repo = Repo::new();
    let worktree = create(&repo.0, "atomic_marker", "main", true).unwrap().unwrap().worktree;
    let path = PathBuf::from(&worktree.path);
    let marker = claim_marker(&path).unwrap();
    let a = uuid::Uuid::new_v4().to_string();
    let b = uuid::Uuid::new_v4().to_string();
    let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
    let handles: Vec<_> = [a.clone(), b.clone()].into_iter().map(|claim| {
        let path = path.clone();
        let barrier = barrier.clone();
        std::thread::spawn(move || { barrier.wait(); (claim.clone(), publish_adoption_marker(&path, &claim)) })
    }).collect();
    let results: Vec<_> = handles.into_iter().map(|handle| handle.join().unwrap()).collect();
    assert_eq!(results.iter().filter(|(_, result)| result.is_ok()).count(), 1);
    let winner = &results.iter().find(|(_, result)| result.is_ok()).unwrap().0;
    assert_eq!(fs::read(&marker).unwrap(), winner.as_bytes());
    publish_adoption_marker(&path, winner).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let directory = marker.parent().unwrap();
        let original = fs::metadata(directory).unwrap().permissions();
        fs::set_permissions(directory, fs::Permissions::from_mode(0o555)).unwrap();
        let retry = publish_adoption_marker(&path, winner);
        fs::set_permissions(directory, original).unwrap();
        retry.unwrap();
    }
    fs::write(&marker, &winner.as_bytes()[..8]).unwrap();
    assert!(publish_adoption_marker(&path, winner).is_err());
    assert_eq!(fs::read(&marker).unwrap(), &winner.as_bytes()[..8]);
    let oversized = vec![b'x'; 4096];
    fs::write(&marker, &oversized).unwrap();
    assert!(publish_adoption_marker(&path, winner).is_err());
    assert_eq!(fs::read(&marker).unwrap(), oversized);
    fs::remove_file(&marker).unwrap();
    fs::create_dir(&marker).unwrap();
    assert!(publish_adoption_marker(&path, winner).is_err());
    assert!(marker.is_dir());
    assert!(!fs::read_dir(marker.parent().unwrap()).unwrap().any(|entry| entry.unwrap().file_name().to_string_lossy().starts_with(".bentobox-claim-")));
}

#[test]
fn adoption_matching_marker_publishers_both_succeed() { // [ADR-0038.D6]
    let repo = Repo::new();
    let worktree = create(&repo.0, "same_marker", "main", true).unwrap().unwrap().worktree;
    let path = PathBuf::from(worktree.path);
    let claim = uuid::Uuid::new_v4().to_string();
    let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
    let first_barrier = barrier.clone();
    std::thread::scope(|scope| {
        let first = scope.spawn(|| { first_barrier.wait(); publish_adoption_marker(&path, &claim) });
        let second = scope.spawn(|| { barrier.wait(); publish_adoption_marker(&path, &claim) });
        first.join().unwrap().unwrap();
        second.join().unwrap().unwrap();
    });
    assert_eq!(fs::read(claim_marker(&path).unwrap()).unwrap(), claim.as_bytes());
}

#[test]
fn adoption_interrupted_temporary_marker_is_not_ownership() { // [ADR-0038.D6]
    let repo = Repo::new();
    let worktree = create(&repo.0, "interrupted_temp", "main", true).unwrap().unwrap().worktree;
    let path = Path::new(&worktree.path);
    let marker = claim_marker(path).unwrap();
    let abandoned = marker.parent().unwrap().join(".bentobox-claim-interrupted");
    fs::write(&abandoned, b"partial").unwrap();
    let claim = uuid::Uuid::new_v4().to_string();
    assert!(require_claim(path, &claim).is_err());
    publish_adoption_marker(path, &claim).unwrap();
    assert_eq!(fs::read(&marker).unwrap(), claim.as_bytes());
    assert_eq!(fs::read(&abandoned).unwrap(), b"partial");
}

#[cfg(unix)]
#[test]
fn adoption_does_not_follow_a_claim_marker_symlink() { // [ADR-0038.D6]
    use std::os::unix::fs::symlink;
    let repo = Repo::new();
    let worktree = create(&repo.0, "symlink_marker", "main", true).unwrap().unwrap().worktree;
    let path = Path::new(&worktree.path);
    let marker = claim_marker(path).unwrap();
    let target = marker.parent().unwrap().join("foreign-evidence");
    let claim = uuid::Uuid::new_v4().to_string();
    fs::write(&target, claim.as_bytes()).unwrap();
    symlink(&target, &marker).unwrap();
    assert!(publish_adoption_marker(path, &claim).is_err());
    assert!(require_claim(path, &claim).is_err());
    assert!(fs::symlink_metadata(&marker).unwrap().file_type().is_symlink());
    assert_eq!(fs::read(target).unwrap(), claim.as_bytes());
}

#[test]
fn adoption_commit_revalidates_and_preserves_data() { // [ADR-0038.D6]
    let repo = Repo::new();
    let worktree = create(&repo.0, "adopt_test", "main", true).unwrap().unwrap().worktree;
    fs::write(repo.0.join("main-only.txt"), b"new main commit").unwrap();
    run(&repo.0, &["add", "main-only.txt"]);
    run(&repo.0, &["commit", "-m", "advance main"]);
    let non_ancestor = resolve_commit(&repo.0, "HEAD").unwrap();
    let path = Path::new(&worktree.path);
    fs::write(path.join("unsaved.bin"), b"\0unsaved\xff").unwrap();
    let gitdir = claim_marker(path).unwrap().parent().unwrap().to_path_buf();
    let index = fs::read(gitdir.join("index")).unwrap();
    let tracked = fs::read(path.join("tracked.txt")).unwrap();
    let ref_path = repo.0.join(".git/refs/heads/bentobox/adopt_test");
    let ref_bytes = fs::read(&ref_path).unwrap();
    let head_bytes = fs::read(gitdir.join("HEAD")).unwrap();
    let refs = git(&repo.0, &["for-each-ref", "--format=%(refname) %(objectname)"]).unwrap();
    let database = repo.0.parent().unwrap().join("adoption.sqlite");
    let store = Store::open(&database).unwrap();
    let id = store.create_session("adoption").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.0.to_str().unwrap(), id]).unwrap();
    let task = crate::session::PlanTask { id: "adopt_test".into(), title: "Task".into(), team: String::new(), harness: "omp".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: vec![], estimated_tokens: None, pinned: false, prompt: None, base_branch: None, start_commit: None, status: "queued".into() };
    let plan = crate::session::propose(&store, id, vec![task.clone()]).unwrap();
    let claim = store.worktree_claim(id, plan.revision, "adopt_test", true).unwrap().unwrap();
    let incarnation = store.session_incarnation(id).unwrap();
    let head = resolve_commit(path, "HEAD").unwrap();
    let mut evidence = AdoptionEvidence { session_id: id, incarnation: &incarnation, revision: plan.revision, task_id: "adopt_test", task_status: "queued", path, instance: worktree.instance.as_deref().unwrap(), head: &head, recorded_baseline: None, baseline: &head, claim: &claim };
    let _task = lock_task(&repo.0, "adopt_test").unwrap();
    let wrong_task = lock_task(&repo.0, "different_task").unwrap();
    let _repository = lock_repository(&repo.0).unwrap();
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &wrong_task, &_repository).is_err());
    let other_repo = Repo::new();
    let wrong_repository = lock_repository(&other_repo.0).unwrap();
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &wrong_repository).is_err());
    assert!(!claim_marker(path).unwrap().exists());
    let active = store.create_task(id, "active", "running").unwrap();
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    assert!(!claim_marker(path).unwrap().exists());
    store.connection().unwrap().execute("DELETE FROM tasks WHERE id = ?1", [active]).unwrap();
    evidence.head = &non_ancestor;
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    assert!(!claim_marker(path).unwrap().exists());
    evidence.head = &head;
    evidence.revision += 1;
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    evidence.revision -= 1;
    assert!(!claim_marker(path).unwrap().exists());
    let rival = store.create_session("rival").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.0.to_str().unwrap(), rival]).unwrap();
    let rival_plan = crate::session::propose(&store, rival, vec![task.clone()]).unwrap();
    let rival_claim = store.worktree_claim(rival, rival_plan.revision, "adopt_test", true).unwrap().unwrap();
    store.establish_worktree_claim(rival, rival_plan.revision, "adopt_test", &rival_claim).unwrap();
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    assert!(!claim_marker(path).unwrap().exists());
    crate::session::delete(&store, rival).unwrap();
    publish_adoption_marker(path, &claim).unwrap();
    let marker = claim_marker(path).unwrap();
    let foreign_marker = uuid::Uuid::new_v4().to_string();
    fs::write(&marker, &foreign_marker).unwrap();
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    assert_eq!(fs::read(&marker).unwrap(), foreign_marker.as_bytes());
    assert!(!store.worktree_claim_established(id, plan.revision, "adopt_test").unwrap());
    fs::write(&marker, &claim).unwrap();
    assert!(store.connection().unwrap().execute("INSERT INTO worktree_claims (session_id, revision, task_id, claim) VALUES (?1, ?2, 'different_task', ?3)", rusqlite::params![id, plan.revision, claim]).is_err());
    store.connection().unwrap().execute("UPDATE worktree_claims SET claim = 'partial' WHERE session_id = ?1 AND revision = ?2 AND task_id = 'adopt_test'", rusqlite::params![id, plan.revision]).unwrap();
    fs::write(&marker, b"partial").unwrap();
    evidence.claim = "partial";
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    store.connection().unwrap().execute("UPDATE worktree_claims SET claim = ?3 WHERE session_id = ?1 AND revision = ?2 AND task_id = 'adopt_test'", rusqlite::params![id, plan.revision, claim]).unwrap();
    fs::write(&marker, &claim).unwrap();
    evidence.claim = &claim;
    let instance_marker = instance_marker(path).unwrap();
    fs::write(&instance_marker, b"partial").unwrap();
    evidence.instance = "partial";
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    fs::write(&instance_marker, worktree.instance.as_deref().unwrap()).unwrap();
    evidence.instance = worktree.instance.as_deref().unwrap();
    evidence.incarnation = "stale";
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    evidence.incarnation = &incarnation;
    evidence.revision += 1;
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    evidence.revision -= 1;
    evidence.instance = "stale";
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    evidence.instance = worktree.instance.as_deref().unwrap();
    evidence.path = &repo.0;
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    evidence.path = path;
    evidence.head = &non_ancestor;
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    evidence.head = "stale";
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    evidence.head = &head;
    evidence.baseline = "stale";
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    evidence.baseline = &non_ancestor;
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    evidence.baseline = &head;
    evidence.recorded_baseline = Some(&head);
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    evidence.recorded_baseline = None;
    store.mutate_plan(id, |raw| {
        let mut current: crate::session::Plan = serde_json::from_str(&raw.unwrap()).unwrap();
        current.tasks[0].start_commit = Some(head.clone());
        Ok((serde_json::to_string(&current).unwrap(), ()))
    }).unwrap();
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).unwrap_err().contains("Baseline changed"));
    store.mutate_plan(id, |raw| {
        let mut current: crate::session::Plan = serde_json::from_str(&raw.unwrap()).unwrap();
        current.tasks[0].start_commit = None;
        Ok((serde_json::to_string(&current).unwrap(), ()))
    }).unwrap();
    evidence.claim = "different-token";
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    evidence.claim = &claim;
    store.mutate_plan(id, |raw| {
        let mut current: crate::session::Plan = serde_json::from_str(&raw.unwrap()).unwrap();
        current.tasks[0].status = "running".into();
        Ok((serde_json::to_string(&current).unwrap(), ()))
    }).unwrap();
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    store.mutate_plan(id, |raw| {
        let mut current: crate::session::Plan = serde_json::from_str(&raw.unwrap()).unwrap();
        current.tasks[0].status = "review".into();
        Ok((serde_json::to_string(&current).unwrap(), ()))
    }).unwrap();
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    store.mutate_plan(id, |raw| {
        let mut current: crate::session::Plan = serde_json::from_str(&raw.unwrap()).unwrap();
        current.tasks[0].status = "completed".into();
        Ok((serde_json::to_string(&current).unwrap(), ()))
    }).unwrap();
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).unwrap_err().contains("status changed"));
    store.mutate_plan(id, |raw| {
        let mut current: crate::session::Plan = serde_json::from_str(&raw.unwrap()).unwrap();
        current.tasks[0].status = "queued".into();
        Ok((serde_json::to_string(&current).unwrap(), ()))
    }).unwrap();
    let other = store.create_session("other").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.0.to_str().unwrap(), other]).unwrap();
    let other_plan = crate::session::propose(&store, other, vec![task]).unwrap();
    let other_claim = store.worktree_claim(other, other_plan.revision, "adopt_test", true).unwrap().unwrap();
    store.establish_worktree_claim(other, other_plan.revision, "adopt_test", &other_claim).unwrap();
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    store.mutate_plan(other, |raw| {
        let mut current: crate::session::Plan = serde_json::from_str(&raw.unwrap()).unwrap();
        current.revision += 1;
        current.tasks.clear();
        Ok((serde_json::to_string(&current).unwrap(), ()))
    }).unwrap();
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    store.mutate_plan(other, |_| Ok((serde_json::to_string(&other_plan).unwrap(), ()))).unwrap();
    store.connection().unwrap().execute("DELETE FROM worktree_claims WHERE session_id = ?1", [other]).unwrap();
    assert!(store.connection().unwrap().execute("INSERT INTO worktree_claims (session_id, revision, task_id, claim) VALUES (?1, ?2, 'adopt_test', ?3)", rusqlite::params![other, other_plan.revision, claim]).is_err());
    store.mutate_plan(other, |raw| {
        let mut current: crate::session::Plan = serde_json::from_str(&raw.unwrap()).unwrap();
        current.tasks[0].status = "running".into();
        Ok((serde_json::to_string(&current).unwrap(), ()))
    }).unwrap();
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    store.mutate_plan(other, |raw| {
        let mut current: crate::session::Plan = serde_json::from_str(&raw.unwrap()).unwrap();
        current.tasks[0].status = "queued".into();
        Ok((serde_json::to_string(&current).unwrap(), ()))
    }).unwrap();
    store.connection().unwrap().execute_batch("CREATE TRIGGER reject_adoption_event BEFORE INSERT ON events WHEN new.kind = 'worktree_adopted' BEGIN SELECT RAISE(ABORT, 'test interruption'); END;").unwrap();
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).is_err());
    assert!(!store.worktree_claim_established(id, plan.revision, "adopt_test").unwrap());
    let current: crate::session::Plan = serde_json::from_str(&store.load_plan(id).unwrap().unwrap()).unwrap();
    assert_eq!(current.tasks[0].start_commit, None);
    store.connection().unwrap().execute_batch("DROP TRIGGER reject_adoption_event;").unwrap();
    let second = Store::open(&database).unwrap();
    std::thread::scope(|scope| {
        let first = scope.spawn(|| adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository));
        let second = scope.spawn(|| adopt_worktree_core(&second, &repo.0, &evidence, &_task, &_repository));
        first.join().unwrap().unwrap();
        second.join().unwrap().unwrap();
    });
    assert!(store.worktree_claim_established(id, plan.revision, "adopt_test").unwrap());
    let events = store.events(id, 0, 100).unwrap();
    let audit: Vec<_> = events.iter().filter(|event| event.kind == "worktree_adopted").collect();
    assert_eq!(audit.len(), 1);
    let payload = audit[0].payload.to_string();
    assert!(!payload.contains(&claim) && !payload.contains(&incarnation) && !payload.contains(evidence.instance));
    assert_eq!(fs::read(path.join("unsaved.bin")).unwrap(), b"\0unsaved\xff");
    assert_eq!(fs::read(gitdir.join("index")).unwrap(), index);
    assert_eq!(fs::read(path.join("tracked.txt")).unwrap(), tracked);
    assert_eq!(fs::read(&ref_path).unwrap(), ref_bytes);
    assert_eq!(fs::read(gitdir.join("HEAD")).unwrap(), head_bytes);
    assert_eq!(git(&repo.0, &["for-each-ref", "--format=%(refname) %(objectname)"]).unwrap(), refs);
    {
        let conn = store.connection().unwrap();
        conn.execute("DELETE FROM events WHERE session_id = ?1", [id]).unwrap();
        conn.execute("DELETE FROM worktree_claims WHERE session_id = ?1", [id]).unwrap();
        conn.execute("DELETE FROM session_plans WHERE session_id = ?1", [id]).unwrap();
        conn.execute("DELETE FROM sessions WHERE id = ?1", [id]).unwrap();
        conn.execute("INSERT INTO sessions (id, state, workspace_path) VALUES (?1, 'new', ?2)", rusqlite::params![id, repo.0.to_str().unwrap()]).unwrap();
    }
    let replacement = crate::session::propose(&store, id, vec![plan.tasks[0].clone()]).unwrap();
    store.connection().unwrap().execute("INSERT INTO worktree_claims (session_id, revision, task_id, claim) VALUES (?1, ?2, 'adopt_test', ?3)", rusqlite::params![id, replacement.revision, claim]).unwrap();
    assert_ne!(store.session_incarnation(id).unwrap(), incarnation);
    assert!(adopt_worktree_core(&store, &repo.0, &evidence, &_task, &_repository).unwrap_err().contains("Session changed"));
    assert!(!store.worktree_claim_established(id, replacement.revision, "adopt_test").unwrap());
}

#[test]
fn merge_worktree_conflict_rejected() { // [ADR-0038.D2]
    let repo = Repo::new();
    let created = create(&repo.0, "conflict_task", "main", true).unwrap().unwrap();
    let wt_path = Path::new(&created.worktree.path);
    fs::write(wt_path.join("tracked.txt"), "task changes\n").unwrap();
    run(wt_path, &["add", "tracked.txt"]);
    run(wt_path, &["commit", "-m", "conflict from task"]);

    // Conflicting commit in main
    fs::write(repo.0.join("tracked.txt"), "main branch changes\n").unwrap();
    run(&repo.0, &["add", "tracked.txt"]);
    run(&repo.0, &["commit", "-m", "conflict from main"]);

    let merge_res = merge_worktree(&repo.0, "conflict_task", "main").unwrap();
    assert!(!merge_res.success, "merge with conflict must fail preflight");
    assert!(merge_res.message.contains("conflict"));
}

#[test]
fn merge_worktree_nonexistent_base_fails_with_clear_error() { // [ADR-0038.D2]
    let repo = Repo::new();
    let _created = create(&repo.0, "nonexistent_base_task", "main", true).unwrap().unwrap();
    let merge_err = merge_worktree(&repo.0, "nonexistent_base_task", "definitely-nonexistent-base").unwrap_err();
    assert!(merge_err.contains("Merge precheck failed") || merge_err.contains("not exist") || merge_err.contains("Git command failed"), "{merge_err}");
}

#[test]
fn merge_worktree_detects_conflict_with_exit_status_or_markers() { // [ADR-0038.D2]
    let repo = Repo::new();
    let created = create(&repo.0, "conflict_detect_task", "main", true).unwrap().unwrap();
    let wt_path = Path::new(&created.worktree.path);
    fs::write(wt_path.join("tracked.txt"), "divergent a\n").unwrap();
    run(wt_path, &["add", "tracked.txt"]);
    run(wt_path, &["commit", "-m", "task commit"]);

    fs::write(repo.0.join("tracked.txt"), "divergent b\n").unwrap();
    run(&repo.0, &["add", "tracked.txt"]);
    run(&repo.0, &["commit", "-m", "main commit"]);

    let merge_res = merge_worktree(&repo.0, "conflict_detect_task", "main").unwrap();
    assert!(!merge_res.success);
    assert!(merge_res.message.contains("conflict"));
}

#[test]
fn worktree_diff_diverged_base() { // [ADR-0038.D2]
    let repo = Repo::new();
    let created = create(&repo.0, "diverged_task", "main", true).unwrap().unwrap();
    let wt_path = Path::new(&created.worktree.path);

    // Commit on worktree branch
    fs::write(wt_path.join("task_file.txt"), "task content\n").unwrap();
    run(wt_path, &["add", "task_file.txt"]);
    run(wt_path, &["commit", "-m", "commit on task branch"]);

    // Diverging commit on main branch
    fs::write(repo.0.join("main_file.txt"), "main content\n").unwrap();
    run(&repo.0, &["add", "main_file.txt"]);
    run(&repo.0, &["commit", "-m", "commit on main branch"]);

    // Triple dot diff main...bentobox/diverged_task compares merge base to task branch tip
    let diff_summary = worktree_diff(&repo.0, "diverged_task", "main").unwrap();
    assert_eq!(diff_summary.files_changed, 1);
    assert!(diff_summary.diff.contains("task_file.txt"));
    assert!(!diff_summary.diff.contains("main_file.txt"));
}

#[test]
fn detached_repository_branch_is_not_fabricated() { // [ADR-0038.D2]
    let repo = Repo::new();
    run(&repo.0, &["checkout", "--detach"]);
    let result = tauri::async_runtime::block_on(get_repo_branch(repo.0.to_str().unwrap().to_owned()));
    assert!(result.unwrap_err().contains("detached HEAD"));
}

fn adoption_fixture(id: &str) -> (Repo, Store, i64, Worktree) {
    let repo = Repo::new();
    let worktree = create(&repo.0, id, "main", true).unwrap().unwrap().worktree;
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("adoption").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1, title = 'Owner' WHERE id = ?2", rusqlite::params![repo.0.to_str().unwrap(), session]).unwrap();
    let task = crate::session::PlanTask { id: id.into(), title: "Task title".into(), team: String::new(), harness: "omp".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: vec![], estimated_tokens: None, pinned: false, prompt: None, base_branch: None, start_commit: None, status: "queued".into() };
    crate::session::propose(&store, session, vec![task]).unwrap();
    (repo, store, session, worktree)
}

#[test]
fn adoption_discovery_requires_confirmation_and_preserves_bytes() { // [ADR-0038.D6]
    let (repo, store, session, worktree) = adoption_fixture("candidate");
    let path = Path::new(&worktree.path);
    fs::write(path.join("unsaved"), b"\0private\xff").unwrap();
    let gitdir = claim_marker(path).unwrap().parent().unwrap().to_path_buf();
    let index = fs::read(gitdir.join("index")).unwrap();
    let refs = git(&repo.0, &["for-each-ref", "--format=%(refname) %(objectname)"]).unwrap();
    let candidate = adoption::discover(&store, session, "main").unwrap().remove(0);
    assert_eq!(candidate.evidence_kind, "markerless");
    assert!(candidate.dirty);
    assert!(adoption::submit(&store, &candidate, false).is_err());
    assert!(!claim_marker(path).unwrap().exists());
    assert!(session_worktree(&store, session, &repo.0, "candidate").is_err());
    adoption::submit(&store, &candidate, true).unwrap();
    assert_eq!(session_worktree(&store, session, &repo.0, "candidate").unwrap().as_deref(), Some(path));
    assert!(adoption::discover(&store, session, "main").unwrap().is_empty());
    assert_eq!(fs::read(path.join("unsaved")).unwrap(), b"\0private\xff");
    assert_eq!(fs::read(gitdir.join("index")).unwrap(), index);
    assert_eq!(git(&repo.0, &["for-each-ref", "--format=%(refname) %(objectname)"]).unwrap(), refs);
}

#[test]
fn adoption_refuses_stale_confirmation_and_live_leases() { // [ADR-0038.D6]
    let (repo, store, session, worktree) = adoption_fixture("stale_candidate");
    let candidate = adoption::discover(&store, session, "main").unwrap().remove(0);
    let lease = lock_task(&repo.0, "stale_candidate").unwrap();
    assert!(adoption::submit(&store, &candidate, true).is_err());
    drop(lease);
    fs::write(Path::new(&worktree.path).join("new-file"), b"changed").unwrap();
    assert!(adoption::submit(&store, &candidate, true).is_err());
    assert!(!claim_marker(Path::new(&worktree.path)).unwrap().exists());
    let candidate = adoption::discover(&store, session, "main").unwrap().remove(0);
    store.mutate_plan(session, |raw| { let mut plan: crate::session::Plan = serde_json::from_str(&raw.unwrap()).unwrap(); plan.revision += 1; Ok((serde_json::to_string(&plan).unwrap(), ())) }).unwrap();
    assert!(adoption::submit(&store, &candidate, true).is_err());
}

#[test]
fn adoption_recovers_prior_revision_without_replacing_marker() { // [ADR-0038.D6]
    let (repo, store, session, worktree) = adoption_fixture("prior_candidate");
    let raw = store.load_plan(session).unwrap().unwrap();
    let plan: crate::session::Plan = serde_json::from_str(&raw).unwrap();
    let baseline = resolve_commit(&repo.0, "HEAD").unwrap();
    crate::session::record_start_commit(&store, session, "prior_candidate", plan.revision, &baseline).unwrap();
    fs::write(Path::new(&worktree.path).join("task-change"), b"work").unwrap();
    run(Path::new(&worktree.path), &["add", "task-change"]);
    run(Path::new(&worktree.path), &["commit", "-m", "task work"]);
    run(&repo.0, &["merge", "--ff-only", "bentobox/prior_candidate"]);
    let claim = store.worktree_claim(session, plan.revision, "prior_candidate", true).unwrap().unwrap();
    publish_adoption_marker(Path::new(&worktree.path), &claim).unwrap();
    store.establish_worktree_claim(session, plan.revision, "prior_candidate", &claim).unwrap();
    store.mutate_plan(session, |raw| { let mut plan: crate::session::Plan = serde_json::from_str(&raw.unwrap()).unwrap(); plan.revision += 1; plan.tasks[0].start_commit = None; Ok((serde_json::to_string(&plan).unwrap(), ())) }).unwrap();
    let candidate = adoption::discover(&store, session, "main").unwrap().remove(0);
    assert_eq!(candidate.evidence_kind, "priorRevision");
    assert_eq!(candidate.baseline_source, "historical");
    assert_eq!(candidate.baseline, baseline);
    assert_eq!(candidate.ahead, 1);
    assert!(candidate.blocked.is_none());
    adoption::submit(&store, &candidate, true).unwrap();
    assert_eq!(fs::read(claim_marker(Path::new(&worktree.path)).unwrap()).unwrap(), claim.as_bytes());
    assert!(session_worktree(&store, session, &repo.0, "prior_candidate").unwrap().is_some());
}

#[test]
fn adoption_interrupted_reservation_is_recoverable() { // [ADR-0038.D6]
    let (_repo, store, session, worktree) = adoption_fixture("retry_candidate");
    let raw = store.load_plan(session).unwrap().unwrap();
    let plan: crate::session::Plan = serde_json::from_str(&raw).unwrap();
    let claim = store.worktree_claim(session, plan.revision, "retry_candidate", true).unwrap().unwrap();
    let before_marker = adoption::discover(&store, session, "main").unwrap().remove(0);
    assert_eq!(before_marker.evidence_kind, "interrupted");
    publish_adoption_marker(Path::new(&worktree.path), &claim).unwrap();
    assert!(adoption::submit(&store, &before_marker, true).is_err());
    let after_marker = adoption::discover(&store, session, "main").unwrap().remove(0);
    assert_eq!(after_marker.evidence_kind, "interrupted");
    adoption::submit(&store, &after_marker, true).unwrap();
    assert!(store.worktree_claim_established(session, plan.revision, "retry_candidate").unwrap());
}

#[test]
fn adoption_reports_and_refuses_active_or_established_contenders() { // [ADR-0038.D6]
    let (repo, store, session, worktree) = adoption_fixture("contended_candidate");
    let other = store.create_session("other").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1, title = 'Other' WHERE id = ?2", rusqlite::params![repo.0.to_str().unwrap(), other]).unwrap();
    let plan: crate::session::Plan = serde_json::from_str(&store.load_plan(session).unwrap().unwrap()).unwrap();
    let mut task = plan.tasks[0].clone();
    task.title = "Competing task".into();
    let other_plan = crate::session::propose(&store, other, vec![task]).unwrap();
    let candidate = adoption::discover(&store, session, "main").unwrap().remove(0);
    assert_eq!(candidate.contenders.len(), 1);
    assert_eq!(candidate.contenders[0].session_title, "Other");
    let active = store.create_task(other, "active", "running").unwrap();
    assert!(adoption::submit(&store, &candidate, true).is_err());
    let blocked = adoption::discover(&store, session, "main").unwrap().remove(0);
    assert!(blocked.blocked.is_some());
    store.connection().unwrap().execute("DELETE FROM tasks WHERE id = ?1", [active]).unwrap();
    let rival = store.worktree_claim(other, other_plan.revision, "contended_candidate", true).unwrap().unwrap();
    store.establish_worktree_claim(other, other_plan.revision, "contended_candidate", &rival).unwrap();
    let blocked = adoption::discover(&store, session, "main").unwrap().remove(0);
    assert!(blocked.blocked.is_some());
    assert!(adoption::submit(&store, &blocked, true).is_err());
    assert!(!claim_marker(Path::new(&worktree.path)).unwrap().exists());
}

#[test]
fn adoption_refuses_head_and_baseline_changes() { // [ADR-0038.D6]
    let (_repo, store, session, worktree) = adoption_fixture("head_candidate");
    let candidate = adoption::discover(&store, session, "main").unwrap().remove(0);
    let path = Path::new(&worktree.path);
    fs::write(path.join("new-commit"), b"new").unwrap();
    run(path, &["add", "new-commit"]);
    run(path, &["commit", "-m", "change head"]);
    assert!(adoption::submit(&store, &candidate, true).is_err());
    let candidate = adoption::discover(&store, session, "main").unwrap().remove(0);
    store.mutate_plan(session, |raw| { let mut plan: crate::session::Plan = serde_json::from_str(&raw.unwrap()).unwrap(); plan.tasks[0].start_commit = Some(candidate.head.clone()); Ok((serde_json::to_string(&plan).unwrap(), ())) }).unwrap();
    assert!(adoption::submit(&store, &candidate, true).is_err());
    assert!(!claim_marker(path).unwrap().exists());
}

#[test]
fn adoption_reconciles_exact_quarantined_marker_without_losing_evidence() { // [ADR-0038.D6]
    let (repo, store, session, worktree) = adoption_fixture("legacy_candidate");
    let claim = uuid::Uuid::new_v4().to_string();
    {
        let conn = store.connection().unwrap();
        // Seed the exact row a v15 migration quarantines, then restore its guard.
        let trigger: String = conn.query_row("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'claim_owner_insert'", [], |row| row.get(0)).unwrap();
        conn.execute_batch("DROP TRIGGER claim_owner_insert").unwrap();
        conn.execute("INSERT INTO worktree_claims (session_id, incarnation, revision, task_id, claim, established) VALUES (?1, 'legacy-v14:' || ?1, 1, 'legacy_candidate', ?2, 1)", rusqlite::params![session, claim]).unwrap();
        conn.execute_batch(&trigger).unwrap();
    }
    let blocked = adoption::discover(&store, session, "main").unwrap().remove(0);
    assert!(blocked.blocked.is_some());
    publish_adoption_marker(Path::new(&worktree.path), &claim).unwrap();
    let unavailable = adoption::discover(&store, session, "main").unwrap().remove(0);
    assert_eq!(unavailable.baseline_source, "unavailable");
    assert!(unavailable.blocked.is_some());
    let plan: crate::session::Plan = serde_json::from_str(&store.load_plan(session).unwrap().unwrap()).unwrap();
    let baseline = resolve_commit(&repo.0, "HEAD").unwrap();
    crate::session::record_start_commit(&store, session, "legacy_candidate", plan.revision, &baseline).unwrap();
    let candidate = adoption::discover(&store, session, "main").unwrap().remove(0);
    assert_eq!(candidate.evidence_kind, "legacyIncarnationUnknown");
    assert!(candidate.blocked.is_none());
    adoption::submit(&store, &candidate, true).unwrap();
    assert_eq!(store.quarantined_worktree_claims(session, "legacy_candidate").unwrap(), vec![(1, claim.clone(), true)]);
    assert_eq!(fs::read(claim_marker(Path::new(&worktree.path)).unwrap()).unwrap(), claim.as_bytes());
    assert!(session_worktree(&store, session, &repo.0, "legacy_candidate").unwrap().is_some());
}

#[test]
fn adoption_blocks_prior_revision_without_baseline_history() { // [ADR-0038.D6]
    let (_repo, store, session, worktree) = adoption_fixture("missing_history");
    let plan: crate::session::Plan = serde_json::from_str(&store.load_plan(session).unwrap().unwrap()).unwrap();
    let claim = store.worktree_claim(session, plan.revision, "missing_history", true).unwrap().unwrap();
    publish_adoption_marker(Path::new(&worktree.path), &claim).unwrap();
    store.establish_worktree_claim(session, plan.revision, "missing_history", &claim).unwrap();
    store.mutate_plan(session, |raw| { let mut plan: crate::session::Plan = serde_json::from_str(&raw.unwrap()).unwrap(); plan.revision += 1; Ok((serde_json::to_string(&plan).unwrap(), ())) }).unwrap();
    let candidate = adoption::discover(&store, session, "main").unwrap().remove(0);
    assert_eq!(candidate.baseline_source, "unavailable");
    assert!(candidate.blocked.as_deref().unwrap().contains("baseline"));
    assert!(adoption::submit(&store, &candidate, true).is_err());
}

#[test]
fn adoption_refuses_redirected_gitdir_without_hiding_other_candidates() { // [ADR-0038.D6]
    let (repo, store, session, first) = adoption_fixture("redirected_candidate");
    let second = create(&repo.0, "healthy_candidate", "main", true).unwrap().unwrap().worktree;
    store.mutate_plan(session, |raw| { let mut plan: crate::session::Plan = serde_json::from_str(&raw.unwrap()).unwrap(); let mut task = plan.tasks[0].clone(); task.id = "healthy_candidate".into(); plan.tasks.push(task); Ok((serde_json::to_string(&plan).unwrap(), ())) }).unwrap();
    let other_git = linked_worktree_git_dir(Path::new(&second.path)).unwrap();
    let first_git = Path::new(&first.path).join(".git");
    let saved = fs::read(&first_git).unwrap();
    fs::write(&first_git, format!("gitdir: {}\n", other_git.display())).unwrap();
    assert!(claim_marker(Path::new(&first.path)).is_err());
    let candidates = adoption::discover(&store, session, "main").unwrap();
    assert!(candidates.iter().any(|candidate| candidate.task_id == "redirected_candidate" && candidate.blocked.is_some()));
    assert!(candidates.iter().any(|candidate| candidate.task_id == "healthy_candidate" && candidate.blocked.is_none()));
    fs::write(first_git, saved).unwrap();
}

#[test]
fn list_dir_lists_one_level_folders_first_and_hides_git() { // [ADR-0060.D1]
    let repo = Repo::new();
    fs::create_dir_all(repo.0.join("src/deep")).unwrap();
    fs::write(repo.0.join("src/deep/inner.txt"), "x").unwrap();
    fs::write(repo.0.join("Zed.md"), "z").unwrap();
    fs::write(repo.0.join("alpha.md"), "a").unwrap();
    let listing = files::list_dir_at(&repo.0, "", false).unwrap();
    let names: Vec<_> = listing.entries.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(names, ["src", "alpha.md", "tracked.txt", "Zed.md"]);
    assert!(!names.contains(&".git"));
    assert_eq!(listing.entries[0].kind, "dir");
    let nested = files::list_dir_at(&repo.0, "src", false).unwrap();
    assert_eq!(nested.entries.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(), ["deep"]);
}

#[test]
fn list_dir_marks_ignored_and_hides_them_unless_requested() { // [ADR-0060.D1]
    let repo = Repo::new();
    fs::write(repo.0.join(".gitignore"), "node_modules/\n*.log\n").unwrap();
    fs::create_dir(repo.0.join("node_modules")).unwrap();
    fs::write(repo.0.join("debug.log"), "x").unwrap();
    let hidden = files::list_dir_at(&repo.0, "", false).unwrap();
    assert!(hidden.entries.iter().all(|e| e.name != "node_modules" && e.name != "debug.log"));
    let shown = files::list_dir_at(&repo.0, "", true).unwrap();
    assert!(shown.entries.iter().any(|e| e.name == "node_modules" && e.ignored));
    assert!(shown.entries.iter().any(|e| e.name == "debug.log" && e.ignored));
    assert!(shown.entries.iter().any(|e| e.name == "tracked.txt" && !e.ignored));
}

#[test]
fn list_dir_works_outside_a_git_repository() { // [ADR-0060.D1]
    let dir = std::env::temp_dir().join(format!("bentobox-files-nogit-{}-{}", std::process::id(), NEXT_TEMP.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("a.txt"), "a").unwrap();
    let listing = files::list_dir_at(&dir, "", false).unwrap();
    assert_eq!(listing.entries.len(), 1);
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn list_dir_caps_entries_and_reports_the_remainder() { // [ADR-0060.D3]
    let repo = Repo::new();
    let big = repo.0.join("big");
    fs::create_dir(&big).unwrap();
    for i in 0..5_003 { fs::write(big.join(format!("f{i:05}")), "").unwrap(); }
    let listing = files::list_dir_at(&repo.0, "big", false).unwrap();
    assert_eq!(listing.entries.len(), 5_000);
    assert_eq!(listing.hidden_count, 3);
}

#[test]
fn file_access_rejects_parent_absolute_and_symlink_escapes() { // [ADR-0060.D3]
    let repo = Repo::new();
    let outside = repo.0.parent().unwrap().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("secret.txt"), "secret").unwrap();
    assert!(files::list_dir_at(&repo.0, "..", false).is_err());
    assert!(files::list_dir_at(&repo.0, "src/../..", false).is_err());
    assert!(files::list_dir_at(&repo.0, outside.to_str().unwrap(), false).is_err());
    assert!(files::read_preview_at(&repo.0, "../outside/secret.txt").is_err());
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&outside, repo.0.join("escape")).unwrap();
        std::os::unix::fs::symlink(outside.join("secret.txt"), repo.0.join("secret-link")).unwrap();
        assert!(files::list_dir_at(&repo.0, "escape", false).is_err());
        assert!(files::read_preview_at(&repo.0, "secret-link").is_err());
        let listing = files::list_dir_at(&repo.0, "", false).unwrap();
        assert!(listing.entries.iter().any(|e| e.name == "escape" && e.kind == "link"));
    }
}

#[test]
fn preview_returns_text_truncates_and_flags_binary() { // [ADR-0060.D1]
    let repo = Repo::new();
    let preview = files::read_preview_at(&repo.0, "tracked.txt").unwrap();
    assert_eq!((preview.content.as_str(), preview.binary, preview.truncated), ("clean\n", false, false));
    fs::write(repo.0.join("big.txt"), "é".repeat(200_000)).unwrap();
    let big = files::read_preview_at(&repo.0, "big.txt").unwrap();
    assert!(big.truncated && big.size == 400_000 && big.content.len() <= 256 * 1024 && !big.content.contains('\u{fffd}'));
    fs::write(repo.0.join("bin.dat"), [0u8, 1, 2, 3]).unwrap();
    let bin = files::read_preview_at(&repo.0, "bin.dat").unwrap();
    assert!(bin.binary && bin.content.is_empty() && bin.size == 4);
    assert!(files::read_preview_at(&repo.0, "").is_err());
}

#[test]
fn editable_read_and_save_round_trip_and_detect_outside_changes() { // [ADR-0076.D3]
    let repo = Repo::new();
    let first = files::read_editable_at(&repo.0, "tracked.txt").unwrap();
    assert_eq!((first.content.as_str(), first.binary, first.too_large), ("clean\n", false, false));
    let saved = files::write_file_at(&repo.0, "tracked.txt", "edited\n", Some(first.modified_ms)).unwrap();
    assert_eq!(fs::read_to_string(repo.0.join("tracked.txt")).unwrap(), "edited\n");
    assert_eq!(files::read_editable_at(&repo.0, "tracked.txt").unwrap().modified_ms, saved);
    // A stale expected time refuses to overwrite and leaves the file alone.
    let error = files::write_file_at(&repo.0, "tracked.txt", "lost\n", Some(saved.wrapping_sub(5_000))).unwrap_err();
    assert!(error.starts_with("conflict:"), "{error}");
    assert_eq!(fs::read_to_string(repo.0.join("tracked.txt")).unwrap(), "edited\n");
    // No expected time (the user chose to overwrite) always writes.
    files::write_file_at(&repo.0, "tracked.txt", "forced\n", None).unwrap();
    assert_eq!(fs::read_to_string(repo.0.join("tracked.txt")).unwrap(), "forced\n");
}

#[test]
fn editable_rejects_binary_large_and_outside_paths() { // [ADR-0076.D3]
    let repo = Repo::new();
    fs::write(repo.0.join("bin.dat"), [0u8, 159, 146, 150]).unwrap();
    assert!(files::read_editable_at(&repo.0, "bin.dat").unwrap().binary);
    fs::write(repo.0.join("big.txt"), "x".repeat(2 * 1024 * 1024 + 1)).unwrap();
    assert!(files::read_editable_at(&repo.0, "big.txt").unwrap().too_large);
    assert!(files::write_file_at(&repo.0, "../escape.txt", "x", None).is_err());
    assert!(files::write_file_at(&repo.0, "/etc/hosts", "x", None).is_err());
    assert!(files::write_file_at(&repo.0, "missing.txt", "x", None).is_err(), "save never creates files");
    assert!(!repo.0.parent().unwrap().join("escape.txt").exists());
    #[cfg(unix)]
    {
        let outside = repo.0.parent().unwrap().join("outside.txt");
        fs::write(&outside, "keep").unwrap();
        std::os::unix::fs::symlink(&outside, repo.0.join("link.txt")).unwrap();
        assert!(files::write_file_at(&repo.0, "link.txt", "x", None).is_err());
        assert_eq!(fs::read_to_string(&outside).unwrap(), "keep");
    }
}

#[test]
fn head_content_returns_committed_text_or_none() { // [ADR-0076.D4]
    let repo = Repo::new();
    fs::write(repo.0.join("tracked.txt"), "changed\n").unwrap();
    assert_eq!(files::head_content_at(&repo.0, "tracked.txt").unwrap().as_deref(), Some("clean\n"));
    fs::write(repo.0.join("new.txt"), "n").unwrap();
    assert_eq!(files::head_content_at(&repo.0, "new.txt").unwrap(), None);
    assert!(files::head_content_at(&repo.0, "../x").is_err());
}

#[test]
fn search_files_ranks_name_prefix_first_and_skips_ignored() { // [ADR-0067.D3]
    let repo = Repo::new();
    fs::write(repo.0.join(".gitignore"), "secret.log\n").unwrap();
    fs::create_dir_all(repo.0.join("src/lib")).unwrap();
    fs::write(repo.0.join("src/lib/main.rs"), "").unwrap();
    fs::write(repo.0.join("src/domain.rs"), "").unwrap();
    fs::write(repo.0.join("main.md"), "").unwrap();
    fs::write(repo.0.join("secret.log"), "").unwrap();
    let found = files::search_files_at(&repo.0, "main", 20).unwrap();
    assert_eq!(found, ["main.md", "src/lib/main.rs", "src/domain.rs"]);
    let by_path = files::search_files_at(&repo.0, "lib/", 20).unwrap();
    assert_eq!(by_path, ["src/lib/main.rs"]);
    assert!(files::search_files_at(&repo.0, "secret", 20).unwrap().is_empty());
    assert_eq!(files::search_files_at(&repo.0, "", 2).unwrap().len(), 2);
}

#[test]
fn search_files_walks_outside_a_repository_and_skips_heavy_folders() { // [ADR-0067.D3]
    let dir = std::env::temp_dir().join(format!("bentobox-search-nogit-{}-{}", std::process::id(), NEXT_TEMP.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    fs::create_dir_all(dir.join("node_modules/pkg")).unwrap();
    fs::write(dir.join("node_modules/pkg/index.js"), "").unwrap();
    fs::write(dir.join("index.html"), "").unwrap();
    let found = files::search_files_at(&dir, "index", 20).unwrap();
    assert_eq!(found, ["index.html"]);
    fs::remove_dir_all(&dir).unwrap();
}
