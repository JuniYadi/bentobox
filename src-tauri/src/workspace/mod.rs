// @adr ADR-0003.D1
// @adr ADR-0026.D1
use crate::db::Store;
use tauri::State;
// @adr ADR-0035.D4
// @adr ADR-0038.D2
use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize)]
pub struct Worktree {
    pub path: String,
    pub branch: Option<String>,
    pub task_id: Option<String>,
    pub updated_at_secs: Option<u64>,
}

/// @adr ADR-0038.D2
#[derive(Debug, Clone, Serialize, serde::Deserialize)]
pub struct WorktreeDiffSummary {
    pub files_changed: usize,
    pub additions: usize,
    pub deletions: usize,
    pub diff: String,
}

/// @adr ADR-0038.D2
#[derive(Debug, Clone, Serialize, serde::Deserialize)]
pub struct MergeWorktreeResult {
    pub success: bool,
    pub message: String,
}

#[derive(Debug, Serialize)]
pub struct CreateWorktreeResult {
    pub worktree: Worktree,
    pub warnings: Vec<String>,
    #[serde(skip)]
    pub(crate) created_branch: bool,
}

// Read both pipes concurrently so a verbose Git process cannot block on a full pipe.
fn git_output(repo: &Path, args: &[&str], missing_ref_ok: bool) -> Result<Option<String>, String> {
    let mut child = Command::new("git")
        .current_dir(repo)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start git: {e}"))?;
    let mut stdout = child.stdout.take().ok_or("Could not capture git output")?;
    let mut stderr = child.stderr.take().ok_or("Could not capture git errors")?;
    let out = std::thread::spawn(move || { let mut bytes = Vec::new(); stdout.read_to_end(&mut bytes).map(|_| bytes) });
    let err = std::thread::spawn(move || { let mut bytes = Vec::new(); stderr.read_to_end(&mut bytes).map(|_| bytes) });
    let deadline = Instant::now() + Duration::from_secs(30);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            Ok(None) => { let _ = child.kill(); let _ = child.wait(); return Err("Git command timed out".into()); }
            Err(e) => { let _ = child.kill(); let _ = child.wait(); return Err(format!("Could not wait for git: {e}")); }
        }
    };
    let output = out.join().map_err(|_| "Could not read git output")?.map_err(|e| e.to_string())?;
    let errors = err.join().map_err(|_| "Could not read git errors")?.map_err(|e| e.to_string())?;
    if !status.success() {
        if missing_ref_ok && status.code() == Some(1) && errors.is_empty() { return Ok(None); }
        return Err(format!("Git command failed: {}", String::from_utf8_lossy(&errors).trim()));
    }
    String::from_utf8(output).map(Some).map_err(|_| "Git returned non-UTF-8 output".into())
}

fn git(repo: &Path, args: &[&str]) -> Result<String, String> {
    git_output(repo, args, false).map(|output| output.expect("successful Git command has output"))
}

fn validate_task_id(id: &str) -> Result<(), String> {
    if id.is_empty() || id.starts_with('-') || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
        return Err("Invalid task ID: use only letters, digits, underscores and hyphens, without a leading hyphen".into());
    }
    Ok(())
}

fn validate_branch(branch: &str) -> Result<(), String> {
    if branch.is_empty() || branch.starts_with('-') || branch.starts_with('/') || branch.ends_with('/')
        || branch.ends_with('.') || branch.contains("..") || branch.contains("@{") || branch == "@"
        || branch.split('/').any(|part| part.is_empty() || part.starts_with('.') || part.ends_with(".lock"))
        || branch.bytes().any(|c| c <= b' ' || c == 127 || b"~^:?*[\\".contains(&c)) {
        return Err("Invalid branch name".into());
    }
    Ok(())
}

pub(crate) fn managed_root(repo: &Path) -> Result<PathBuf, String> {
    let common = git(repo, &["rev-parse", "--path-format=absolute", "--git-common-dir"])
        .map_err(|e| format!("Not a Git repository or Git is unavailable: {e}"))?;
    let common = PathBuf::from(common.trim_end_matches(['\r', '\n']));
    let common = common.canonicalize().map_err(|e| format!("Cannot resolve Git directory: {e}"))?;
    // Only non-bare repositories with a standard .git directory have an unambiguous owner.
    if common.file_name().and_then(|s| s.to_str()) != Some(".git") {
        return Err("Worktree isolation requires a non-bare repository with a .git directory".into());
    }
    let owner = common.parent().ok_or("Cannot determine repository root")?;
    let parent = owner.parent().ok_or("Cannot determine repository parent")?;
    let name = owner.file_name().ok_or("Cannot determine repository name")?;
    Ok(parent.join(".bentobox-worktrees").join(name))
}

fn is_managed(root: &Path, item: &Worktree) -> bool {
    let path = Path::new(&item.path);
    let Some(id) = path.file_name().and_then(|name| name.to_str()) else { return false; };
    let Some(parent) = path.parent() else { return false; };
    validate_task_id(id).is_ok() && item.branch.as_deref() == Some(&format!("bentobox/{id}"))
        && (parent == root || (parent.file_name() == root.file_name()
            && parent.parent().and_then(Path::file_name).is_some_and(|name| name == ".bentobox-worktrees")
            && std::fs::read_to_string(parent.join(".bentobox-owner")).ok().as_deref() == root.to_str()))
}

static CREATE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn list_all(repo: &Path) -> Result<Vec<Worktree>, String> {
    let output = git(repo, &["worktree", "list", "--porcelain", "-z"])?;
    let mut result = Vec::new();
    let mut current: Option<Worktree> = None;
    for field in output.split('\0') {
        if let Some(path) = field.strip_prefix("worktree ") {
            if let Some(item) = current.take() { result.push(item); }
            let task_id = Path::new(path).file_name().and_then(|n| n.to_str()).map(|s| s.to_owned());
            let metadata_time = std::fs::metadata(path).ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs());
            current = Some(Worktree { path: path.to_owned(), branch: None, task_id, updated_at_secs: metadata_time });
        } else if let Some(branch) = field.strip_prefix("branch refs/heads/") {
            if let Some(item) = current.as_mut() { item.branch = Some(branch.to_owned()); }
        }
    }
    if let Some(item) = current { result.push(item); }
    Ok(result)
}

pub(crate) fn create_configured(repo: &Path, task_id: &str, base_branch: &str, enabled: bool, base: Option<&Path>, max_parallel: usize, projects: &[PathBuf]) -> Result<Option<CreateWorktreeResult>, String> {
    if !enabled { return Ok(None); }
    validate_task_id(task_id)?;
    validate_branch(base_branch)?;
    let _creation = CREATE_LOCK.lock().map_err(|_| "Worktree creation lock poisoned")?;
    let default_root = managed_root(repo)?;
    let root = match base {
        Some(base) => base.canonicalize().map_err(|e| format!("Cannot resolve worktree base directory: {e}"))?.join(".bentobox-worktrees").join(default_root.file_name().ok_or("Cannot determine project name")?),
        None => default_root.clone(),
    };
    let path = root.join(task_id);
    let path_str = path.to_str().ok_or("Worktree path is not UTF-8")?;
    let branch = format!("bentobox/{task_id}");
    let worktrees = list_all(repo)?;
    let branch_ref = format!("refs/heads/{branch}");
    let branch_exists = git_output(repo, &["show-ref", "--verify", "--quiet", &branch_ref], true)?.is_some();
    if branch_exists {
        if let Some(item) = worktrees.iter().find(|item| item.branch.as_deref() == Some(&branch)) {
            if is_managed(&default_root, item) {
                return Ok(Some(CreateWorktreeResult { worktree: item.clone(), warnings: Vec::new(), created_branch: false }));
            }
            return Err(format!("Branch {branch} is already checked out at {}", item.path));
        }
    }
    let mut count = worktrees.iter().filter(|item| is_managed(&default_root, item)).count();
    let mut seen = std::collections::HashSet::from([default_root.clone()]);
    for project in projects {
        let project_root = managed_root(project)?;
        if seen.insert(project_root.clone()) { count += list_all(project)?.iter().filter(|item| is_managed(&project_root, item)).count(); }
    }
    if count >= max_parallel { return Err("Maximum parallel worktrees reached".into()); }
    let warnings = worktrees.into_iter().filter(|item| item.branch.as_deref() == Some(base_branch))
        .map(|item| format!("Base branch {base_branch} is already checked out at {}", item.path)).collect();
    std::fs::create_dir_all(&root).map_err(|e| format!("Cannot create managed worktree directory: {e}"))?;
    if root != default_root {
        let marker = root.join(".bentobox-owner");
        let expected = default_root.to_str().ok_or("Worktree root is not UTF-8")?;
        match std::fs::read_to_string(&marker) {
            Ok(owner) if owner == expected => {},
            Ok(_) => return Err("Worktree directory belongs to another project".into()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                if std::fs::read_dir(&root).map_err(|e| e.to_string())?.next().is_some() { return Err("Worktree directory is not owned by BentoBox".into()); }
                use std::io::Write;
                let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&marker).map_err(|e| e.to_string())?;
                file.write_all(expected.as_bytes()).map_err(|e| e.to_string())?;
            }
            Err(error) => return Err(format!("Cannot read worktree ownership marker: {error}")),
        }
    }
    if branch_exists { git(repo, &["worktree", "add", "--", path_str, &branch])?; }
    else { git(repo, &["worktree", "add", "-b", &branch, "--", path_str, base_branch])?; }
    Ok(Some(CreateWorktreeResult { worktree: Worktree { path: path_str.to_owned(), branch: Some(branch), task_id: Some(task_id.to_string()), updated_at_secs: Some(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs()) }, warnings, created_branch: !branch_exists }))
}

#[cfg(test)]
pub(crate) fn create(repo: &Path, task_id: &str, base_branch: &str, enabled: bool) -> Result<Option<CreateWorktreeResult>, String> {
    create_configured(repo, task_id, base_branch, enabled, None, usize::MAX, &[])
}

fn list(repo: &Path, enabled: bool) -> Result<Vec<Worktree>, String> {
    if !enabled { return Ok(Vec::new()); }
    let root = managed_root(repo)?;
    Ok(list_all(repo)?.into_iter().filter(|item| is_managed(&root, item)).collect())
}

fn remove(repo: &Path, task_id: &str, force: bool, enabled: bool) -> Result<(), String> {
    if !enabled { return Ok(()); }
    validate_task_id(task_id)?;
    let root = managed_root(repo)?;
    let branch = format!("bentobox/{task_id}");
    let item = list_all(repo)?.into_iter().find(|item| item.branch.as_deref() == Some(&branch) && is_managed(&root, item)).ok_or("Managed worktree not found")?;
    let path_str = item.path.as_str();
    // Git itself checks tracked and untracked changes atomically with its removal operation.
    if force { git(repo, &["worktree", "remove", "--force", "--", path_str])?; }
    else { git(repo, &["worktree", "remove", "--", path_str])?; }
    Ok(())
}
/// @adr ADR-0038.D2
pub fn worktree_diff(repo: &Path, task_id: &str, base_branch: &str) -> Result<WorktreeDiffSummary, String> {
    validate_task_id(task_id)?;
    validate_branch(base_branch)?;
    let branch = format!("bentobox/{task_id}");
    let branch_ref = format!("refs/heads/{branch}");
    let branch_exists = git_output(repo, &["show-ref", "--verify", "--quiet", &branch_ref], true)?.is_some();
    if !branch_exists {
        return Ok(WorktreeDiffSummary {
            files_changed: 0,
            additions: 0,
            deletions: 0,
            diff: String::new(),
        });
    }
    let range = format!("{base_branch}...{branch}");
    let numstat_raw = git(repo, &["diff", "--numstat", &range])?;
    let mut files_changed = 0;
    let mut additions = 0;
    let mut deletions = 0;
    for line in numstat_raw.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() >= 3 {
            files_changed += 1;
            if let Ok(a) = parts[0].parse::<usize>() { additions += a; }
            if let Ok(d) = parts[1].parse::<usize>() { deletions += d; }
        }
    }
    let diff_text = git(repo, &["diff", &range])?;
    Ok(WorktreeDiffSummary {
        files_changed,
        additions,
        deletions,
        diff: diff_text,
    })
}

/// @adr ADR-0038.D2
pub fn merge_worktree(repo: &Path, task_id: &str, base_branch: &str) -> Result<MergeWorktreeResult, String> {
    validate_task_id(task_id)?;
    validate_branch(base_branch)?;
    let branch = format!("bentobox/{task_id}");
    let branch_ref = format!("refs/heads/{branch}");
    let branch_exists = git_output(repo, &["show-ref", "--verify", "--quiet", &branch_ref], true)?.is_some();
    if !branch_exists {
        return Err(format!("Task branch {branch} does not exist"));
    }
    // Preflight using git merge-tree base_branch branch
    let precheck = git_output(repo, &["merge-tree", base_branch, &branch], false);
    match precheck {
        Err(e) => {
            return Ok(MergeWorktreeResult {
                success: false,
                message: format!("Merge precheck failed with conflict: {e}"),
            });
        }
        Ok(Some(output)) if output.contains("<<<<<<<") || output.contains("conflict") => {
            return Ok(MergeWorktreeResult {
                success: false,
                message: "Merge precheck detected conflicts with target branch".to_string(),
            });
        }
        _ => {}
    }
    // Check current branch of main repo
    let current_branch = git(repo, &["rev-parse", "--abbrev-ref", "HEAD"])?.trim().to_string();
    if current_branch != base_branch {
        return Err(format!("Repository is on branch '{current_branch}', but expected base branch '{base_branch}'"));
    }
    // Check working directory clean before merge
    let repo_dirty = !git(repo, &["status", "--porcelain"])?.trim().is_empty();
    if repo_dirty {
        return Err("Cannot merge into working tree with uncommitted changes".into());
    }
    // Perform merge into base_branch
    let merge_result = match git(repo, &["merge", "--no-ff", "-m", &format!("Merge worktree {branch} into {base_branch}"), &branch]) {
        Ok(res) => res,
        Err(err) => {
            let _ = git(repo, &["merge", "--abort"]);
            return Ok(MergeWorktreeResult {
                success: false,
                message: format!("Merge aborted: {err}"),
            });
        }
    };
    Ok(MergeWorktreeResult {
        success: true,
        message: merge_result,
    })
}

pub(crate) fn cleanup(repo: &Path, task_id: &str, data_dir: &Path, preserve_committed: bool) -> Result<(), String> {
    validate_task_id(task_id)?;
    let root = managed_root(repo)?;
    let worktrees = list_all(repo)?;
    let Some(item) = worktrees.iter().find(|item| item.branch.as_deref() == Some(&format!("bentobox/{task_id}")) && is_managed(&root, item)) else { return Ok(()); };
    let path = PathBuf::from(&item.path);
    let branch = format!("bentobox/{task_id}");
    let range = format!("HEAD..{branch}");
    let commits: u64 = git(repo, &["rev-list", "--count", &range])?.trim().parse().map_err(|_| "Invalid Git commit count")?;
    if preserve_committed && commits > 0 { return Ok(()); }
    let porcelain = git(&path, &["status", "--porcelain", "--ignored", "--untracked-files=all"])?;
    if porcelain.lines().any(|line| line.starts_with("!! ")) {
        return Err(format!("worktree has ignored files; preserved at {}", path.display()));
    }
    let dirty = !porcelain.lines().all(|line| line.trim().is_empty());
    let backup_dir = data_dir.join("worktree-backups");
    let timestamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_nanos();
    if commits > 0 || dirty {
        std::fs::create_dir_all(&backup_dir).map_err(|e| format!("Cannot create worktree backup directory: {e}"))?;
    }
    if commits > 0 {
        let bundle = backup_dir.join(format!("{task_id}-{timestamp}.bundle"));
        let bundle_path = bundle.to_str().ok_or("Backup path is not UTF-8")?;
        git(repo, &["bundle", "create", bundle_path, &branch]).map_err(|e| format!("Cannot write worktree commit backup: {e}"))?;
    }
    if dirty {
        git(&path, &["add", "-A"])?;
        let patch = git(&path, &["diff", "--cached", "--binary", "HEAD"])?;
        let backup = backup_dir.join(format!("{task_id}-{timestamp}.patch"));
        std::fs::write(&backup, patch).map_err(|e| format!("Cannot write worktree backup {}: {e}", backup.display()))?;
    }
    remove(repo, task_id, true, true)?;
    git(repo, &["branch", "-D", "--", &branch])?;
    Ok(())
}

/// The managed worktree checked out on `bentobox/<task_id>` for this repository, if any.
/// @adr ADR-0003.D1
pub(crate) fn task_worktree(repo: &Path, task_id: &str) -> Result<Option<PathBuf>, String> {
    validate_task_id(task_id)?;
    let root = managed_root(repo)?;
    let branch = format!("bentobox/{task_id}");
    Ok(list_all(repo)?.into_iter().find(|item| item.branch.as_deref() == Some(&branch) && is_managed(&root, item)).map(|item| PathBuf::from(item.path)))
}

/// Paths with uncommitted (staged, unstaged or untracked) changes in `dir`.
/// @adr ADR-0003.D1
pub(crate) fn uncommitted(dir: &Path) -> Result<bool, String> {
    Ok(!git(dir, &["status", "--porcelain", "--untracked-files=all"])?.trim().is_empty())
}

/// Resolve a validated revision to an immutable commit ID.
/// @adr ADR-0003.D1
pub(crate) fn resolve_commit(repo: &Path, revision: &str) -> Result<String, String> {
    validate_branch(revision)?;
    Ok(git(repo, &["rev-parse", "--verify", &format!("{revision}^{{commit}}")])?.trim().to_owned())
}

/// Return paths changed between an ancestor and a resolved tip.
/// @adr ADR-0003.D1
pub(crate) fn changed_since(repo: &Path, start: &str, tip: &str) -> Result<Vec<String>, String> {
    validate_branch(start)?;
    validate_branch(tip)?;
    if git_output(repo, &["merge-base", "--is-ancestor", start, tip], true)?.is_none() {
        return Err("task starting commit is not an ancestor of the source tip".into());
    }
    let range = format!("{start}..{tip}");
    let prefix = git(repo, &["rev-parse", "--show-prefix"])?;
    let prefix = prefix.strip_suffix('\n').ok_or("cannot determine workspace path within repository")?;
    let output = git(repo, &["diff", "--no-relative", "--name-only", "-z", "--no-renames", "--diff-filter=d", &range])?;
    output.split('\0').filter(|path| !path.is_empty()).map(|path| {
        let relative = path.strip_prefix(prefix).filter(|path| !path.is_empty())
            .ok_or("changed file is outside the session workspace and cannot be handed off safely")?;
        Ok(relative.to_owned())
    }).collect()
}

/// Fingerprint of a repository's HEAD, status and the content of every changed or untracked regular file
/// (at most `SNAPSHOT_FILE_BYTES` each; symlinks and special files are fingerprinted by metadata, never opened).
/// It cannot see ignored files, paths outside the repository, or `.git` hooks and config.
/// @adr ADR-0003.D1
const SNAPSHOT_FILE_BYTES: u64 = 16 << 20;
pub(crate) fn snapshot(repo: &Path) -> Result<String, String> {
    use std::hash::{Hash, Hasher};
    let head = git_output(repo, &["rev-parse", "--verify", "-q", "HEAD"], true)?.unwrap_or_default();
    let status = git(repo, &["status", "--porcelain=v1", "-z", "--untracked-files=all"])?;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    let mut entries = status.split('\0').filter(|entry| !entry.is_empty());
    while let Some(entry) = entries.next() {
        let Some(path) = entry.get(3..) else { continue };
        if matches!(entry.as_bytes()[0], b'R' | b'C') { entries.next(); }
        path.hash(&mut hasher);
        let full = repo.join(path);
        match std::fs::symlink_metadata(&full) {
            Ok(metadata) if metadata.file_type().is_file() => {
                metadata.len().hash(&mut hasher);
                let mut bytes = Vec::new();
                match std::fs::File::open(&full).and_then(|file| file.take(SNAPSHOT_FILE_BYTES).read_to_end(&mut bytes)) {
                    Ok(_) => bytes.hash(&mut hasher),
                    Err(error) => error.kind().hash(&mut hasher),
                }
            }
            Ok(metadata) if metadata.file_type().is_symlink() => std::fs::read_link(&full).ok().hash(&mut hasher),
            Ok(metadata) => (metadata.len(), metadata.modified().ok()).hash(&mut hasher),
            Err(error) => error.kind().hash(&mut hasher),
        }
    }
    Ok(format!("{}\n{status}\n{:016x}", head.trim(), hasher.finish()))
}
pub(crate) fn prune_candidates(repo: &Path, protected: &std::collections::HashSet<String>) -> Result<Vec<Worktree>, String> {
    Ok(list(repo, true)?.into_iter().filter(|worktree| Path::new(&worktree.path).file_name().and_then(|name| name.to_str()).is_some_and(|id| !protected.contains(id))).collect())
}

#[derive(Debug, Serialize)]
pub struct PruneFailure {
    pub path: String,
    pub error: String,
}

#[derive(Debug, Default, Serialize)]
pub struct PruneResult {
    pub removed: Vec<String>,
    pub failures: Vec<PruneFailure>,
}

/// Removes every inactive worktree it can. One worktree failing (for example because it holds ignored files) is reported
/// and the rest are still processed; only a failure to list the candidates aborts the run.
pub(crate) fn prune(repo: &Path, protected: &std::collections::HashSet<String>, data_dir: &Path) -> Result<PruneResult, String> {
    let mut result = PruneResult::default();
    for worktree in prune_candidates(repo, protected)? {
        let outcome = match Path::new(&worktree.path).file_name().and_then(|name| name.to_str()) {
            Some(task_id) => cleanup(repo, task_id, data_dir, false),
            None => Err("worktree path has no directory name".to_string()),
        };
        match outcome {
            Ok(()) => result.removed.push(worktree.path),
            Err(error) => result.failures.push(PruneFailure { path: worktree.path, error }),
        }
    }
    Ok(result)
}

pub(crate) fn resolve_editor(store: &Store) -> Option<(String, Vec<String>)> {
    resolve_editor_with(
        store,
        std::env::var("VISUAL").ok().as_deref(),
        std::env::var("EDITOR").ok().as_deref(),
    )
}

pub(crate) fn resolve_editor_with(store: &Store, visual_env: Option<&str>, editor_env: Option<&str>) -> Option<(String, Vec<String>)> {
    let configured = store.get_setting("general.editor").ok().flatten();
    let command = configured.as_ref().and_then(|value| value.as_str()).filter(|value| !value.trim().is_empty())
        .or_else(|| visual_env.filter(|value| !value.trim().is_empty()))
        .or_else(|| editor_env.filter(|value| !value.trim().is_empty()))?;
    parse_editor_command(command)
}

fn parse_editor_command(command: &str) -> Option<(String, Vec<String>)> {
    let command = command.trim();
    let parts = if Path::new(command).is_file() { vec![command.to_string()] } else { shell_words::split(command).ok()? };
    let (program, args) = parts.split_first()?;
    if program.is_empty() { return None; }
    let name = Path::new(program).file_name()?.to_str()?;
    if matches!(name, "vi" | "vim" | "nvim" | "nano" | "emacs" | "ed") { return None; }
    Some((program.clone(), args.to_vec()))
}

fn editor_program_available(program: &str) -> bool {
    if Path::new(program).components().count() > 1 {
        crate::agent::is_executable(Path::new(program))
    } else {
        crate::agent::find_executable(program, &std::env::var_os("PATH").unwrap_or_default()).is_some()
    }
}

/// Empty means unset; otherwise the same command the launcher parses must name an available GUI editor.
pub(crate) fn valid_editor_setting(command: &str) -> bool {
    !command.contains('\0') && command.len() <= 4096
        && (command.is_empty() || parse_editor_command(command).is_some_and(|(program, _)| editor_program_available(&program)))
}

pub(crate) fn validate_editor_path(store: &Store, path_str: &str) -> Result<PathBuf, String> {
    let target = Path::new(path_str);
    if !target.is_dir() {
        return Err("path is not a valid directory".into());
    }
    let target_canonical = target.canonicalize().map_err(|e| format!("cannot canonicalize path: {e}"))?;

    let conn = store.connection().map_err(|e| e.to_string())?;
    let mut stmt = conn.prepare("SELECT root_path FROM projects").map_err(|e| e.to_string())?;
    let project_roots: Vec<String> = stmt.query_map([], |row| row.get(0)).map_err(|e| e.to_string())?
        .filter_map(Result::ok).collect();

    for root in &project_roots {
        let root_path = Path::new(root);
        if let Ok(root_canonical) = root_path.canonicalize() {
            if target_canonical == root_canonical {
                return Ok(target_canonical);
            }
            if let Ok(managed) = managed_root(&root_canonical) {
                if let Ok(managed_canonical) = managed.canonicalize() {
                    if target_canonical.starts_with(&managed_canonical) && target_canonical != managed_canonical {
                        return Ok(target_canonical);
                    }
                }
            }
        }
    }

    Err("path is not a registered project root or a managed worktree".into())
}

pub(crate) fn launch_editor_for_path(store: &Store, path_str: &str) -> Result<(), String> {
    let canonical_path = validate_editor_path(store, path_str)?;
    let (program, base_args) = resolve_editor(store).ok_or("no editor configured")?;
    let mut cmd = Command::new(&program);
    cmd.args(&base_args);
    cmd.arg(&canonical_path);
    let mut child = cmd.spawn().map_err(|e| format!("failed to launch editor {program}: {e}"))?;
    std::thread::spawn(move || { let _ = child.wait(); });
    Ok(())
}

#[tauri::command]
pub async fn open_worktree_in_editor(store: State<'_, Store>, path: String) -> Result<(), String> {
    let store_clone = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || launch_editor_for_path(&store_clone, &path)).await.map_err(|e| e.to_string())?
}

/// Why the worktree cannot be opened in an editor; absent when it can.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum EditorBlock { NoEditor, EditorMissing, InvalidWorktree }

#[derive(Debug, Serialize)]
pub struct EditorStatus { pub available: bool, pub reason: Option<EditorBlock> }

pub(crate) fn editor_status_with(store: &Store, path: &str, visual_env: Option<&str>, editor_env: Option<&str>) -> EditorStatus {
    let reason = match resolve_editor_with(store, visual_env, editor_env) {
        None => Some(EditorBlock::NoEditor),
        Some((program, _)) if !editor_program_available(&program) => Some(EditorBlock::EditorMissing),
        Some(_) if validate_editor_path(store, path).is_err() => Some(EditorBlock::InvalidWorktree),
        Some(_) => None,
    };
    EditorStatus { available: reason.is_none(), reason }
}

#[tauri::command]
pub async fn worktree_editor_available(store: State<'_, Store>, path: String) -> Result<EditorStatus, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || editor_status_with(&store, &path, std::env::var("VISUAL").ok().as_deref(), std::env::var("EDITOR").ok().as_deref()))
        .await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn create_worktree(store: State<'_, Store>, repo_path: String, task_id: String, base_branch: String, enabled: bool) -> Result<Option<CreateWorktreeResult>, String> {
    if !enabled { return Ok(None); }
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || { let (base, limit, projects) = store.worktree_config()?; create_configured(Path::new(&repo_path), &task_id, &base_branch, enabled, base.as_deref(), limit, &projects) }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn list_worktrees(repo_path: String, enabled: bool) -> Result<Vec<Worktree>, String> {
    tauri::async_runtime::spawn_blocking(move || list(Path::new(&repo_path), enabled)).await.map_err(|e| e.to_string())?
}

pub(crate) fn guarded_remove(runner: &crate::runner::Runner, repo: &Path, task_id: &str, force: bool, enabled: bool) -> Result<(), String> {
    runner.with_lock_guard_task(repo, task_id, || remove(repo, task_id, force, enabled))
}

pub(crate) fn guarded_merge(runner: &crate::runner::Runner, repo: &Path, task_id: &str, base: &str) -> Result<MergeWorktreeResult, String> {
    runner.with_lock_guard_task(repo, task_id, || merge_worktree(repo, task_id, base))
}

pub(crate) fn guarded_discard(runner: &crate::runner::Runner, repo: &Path, task_id: &str, data_dir: &Path) -> Result<(), String> {
    runner.with_lock_guard_task(repo, task_id, || {
        // `cleanup` treats a missing worktree as already clean, which is right for automatic cleanup but would let a
        // user-requested discard report "backup saved" when nothing existed to back up.
        validate_task_id(task_id)?;
        let root = managed_root(repo)?;
        let branch = format!("bentobox/{task_id}");
        if !list_all(repo)?.iter().any(|item| item.branch.as_deref() == Some(branch.as_str()) && is_managed(&root, item)) {
            return Err(format!("Worktree for task '{task_id}' not found in managed list"));
        }
        cleanup(repo, task_id, data_dir, false)
    })
}

#[tauri::command]
pub async fn remove_worktree(app: tauri::AppHandle, repo_path: String, task_id: String, force: bool, enabled: bool) -> Result<(), String> {
    use tauri::Manager;
    let runner = app.try_state::<crate::runner::Runner>().ok_or("Runner unavailable; cannot remove worktree safely")?.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        guarded_remove(&runner, Path::new(&repo_path), &task_id, force, enabled)
    }).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0038.D2
#[tauri::command]
pub async fn get_repo_branch(repo_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let repo = Path::new(&repo_path);
        let branch = git(repo, &["branch", "--show-current"])?;
        let branch = branch.trim();
        if branch.is_empty() { return Err("Repository is in detached HEAD state".into()); }
        Ok(branch.to_owned())
    }).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0038.D2
#[tauri::command]
pub async fn worktree_diff_command(repo_path: String, task_id: String, base_branch: String) -> Result<WorktreeDiffSummary, String> {
    tauri::async_runtime::spawn_blocking(move || worktree_diff(Path::new(&repo_path), &task_id, &base_branch)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0038.D2
#[tauri::command]
pub async fn merge_worktree_command(app: tauri::AppHandle, repo_path: String, task_id: String, base_branch: String) -> Result<MergeWorktreeResult, String> {
    use tauri::Manager;
    let runner = app.try_state::<crate::runner::Runner>().ok_or("Runner unavailable; cannot merge worktree safely")?.inner().clone();
    tauri::async_runtime::spawn_blocking(move || guarded_merge(&runner, Path::new(&repo_path), &task_id, &base_branch)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0038.D2
#[tauri::command]
pub async fn discard_worktree_with_backup(app: tauri::AppHandle, repo_path: String, task_id: String) -> Result<(), String> {
    use tauri::Manager;
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let runner = app.try_state::<crate::runner::Runner>().ok_or("Runner unavailable; cannot discard worktree safely")?.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        guarded_discard(&runner, Path::new(&repo_path), &task_id, &data_dir)
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "workspace_test.rs"]
mod tests;

#[cfg(test)]
#[path = "worktree_policy_test.rs"]
mod worktree_policy_tests;
