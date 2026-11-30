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
fn recreate_worktree_preserves_committed_changes() { // [ADR-0003.D1]
    let repo = Repo::new();
    let created = create(&repo.0, "resume", "main", true).unwrap().unwrap();
    let worktree = Path::new(&created.worktree.path);
    fs::write(worktree.join("task.txt"), "preserved commit\n").unwrap();
    run(worktree, &["add", "--", "task.txt"]);
    run(worktree, &["commit", "-m", "task work"]);
    remove(&repo.0, "resume", false, true).unwrap();
    let recreated = create(&repo.0, "resume", "main", true).unwrap().unwrap();
    assert_eq!(fs::read_to_string(Path::new(&recreated.worktree.path).join("task.txt")).unwrap(), "preserved commit\n");
}

#[test]
fn retry_reuses_existing_managed_worktree() { // [ADR-0026.D1]
    let repo = Repo::new();
    let created = create(&repo.0, "retry", "main", true).unwrap().unwrap();
    fs::write(Path::new(&created.worktree.path).join("unfinished.txt"), "keep me").unwrap();
    let retried = create(&repo.0, "retry", "main", true).unwrap().unwrap();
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
