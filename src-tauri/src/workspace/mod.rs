// @adr ADR-0003.D1
// @adr ADR-0026.D1
// @adr ADR-0030.D4
use crate::db::Store;
use tauri::State;
// @adr ADR-0035.D4
// @adr ADR-0038.D2
// @adr ADR-0038.D6
pub(crate) mod adoption;
mod diff;
pub(crate) mod files;
// @adr ADR-0078.D4
pub(crate) mod git;
pub(crate) mod source;
use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub path: String,
    pub branch: Option<String>,
    pub task_id: Option<String>,
    pub instance: Option<String>,
    pub updated_at_secs: Option<u64>,
}

/// @adr ADR-0038.D2
#[derive(Debug, Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeDiffSummary {
    pub files_changed: usize,
    pub additions: usize,
    pub deletions: usize,
    pub diff: String,
    pub incomplete: bool,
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
struct GitExecResult {
    status: std::process::ExitStatus,
    stdout: String,
    stderr: String,
}

fn git_exec(repo: &Path, args: &[&str]) -> Result<GitExecResult, String> {
    let mut child = crate::background_command("git")
        .current_dir(repo)
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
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
    let stdout = String::from_utf8(output).map_err(|_| "Git returned non-UTF-8 output".to_string())?;
    let stderr = String::from_utf8(errors).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned());
    Ok(GitExecResult { status, stdout, stderr })
}

// Read both pipes concurrently so a verbose Git process cannot block on a full pipe.
fn git_output(repo: &Path, args: &[&str], missing_ref_ok: bool) -> Result<Option<String>, String> {
    let res = git_exec(repo, args)?;
    if !res.status.success() {
        if missing_ref_ok && res.status.code() == Some(1) && res.stderr.is_empty() { return Ok(None); }
        return Err(format!("Git command failed: {}", res.stderr.trim()));
    }
    Ok(Some(res.stdout))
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

/// @adr ADR-0065.D1
pub(crate) fn validate_source_branch(branch: &str) -> Result<(), String> { validate_branch(branch).map_err(|_| "invalid source branch".to_string()) }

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

#[derive(Debug)]
pub(crate) struct RepoLock { _file: std::fs::File, common: PathBuf }
#[derive(Debug)]
pub(crate) struct TaskLease { _file: std::fs::File, common: PathBuf, task_id: String }

/// Serialize cooperating BentoBox worktree operations across processes.
/// @adr ADR-0003.D1
pub(crate) fn lock_repository(repo: &Path) -> Result<RepoLock, String> {
    let common = git(repo, &["rev-parse", "--path-format=absolute", "--git-common-dir"])
        .map_err(|e| format!("Not a Git repository or Git is unavailable: {e}"))?;
    let common = Path::new(common.trim_end_matches(['\r', '\n'])).canonicalize().map_err(|e| e.to_string())?;
    let path = common.join("bentobox-worktree.lock");
    let file = std::fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(path).map_err(|e| format!("Cannot open worktree lock: {e}"))?;
    let deadline = Instant::now() + Duration::from_secs(35);
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(RepoLock { _file: file, common }),
            Err(std::fs::TryLockError::WouldBlock) => {
                if Instant::now() >= deadline {
                    return Err("Worktree operation already in progress or cannot be locked: WouldBlock".into());
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(error) => return Err(format!("Worktree operation already in progress or cannot be locked: {error}")),
        }
    }
}

/// A process-held lease prevents cooperating processes from operating on a running task.
/// @adr ADR-0003.D1
pub(crate) fn lock_task(repo: &Path, task_id: &str) -> Result<TaskLease, String> {
    validate_task_id(task_id)?;
    let common = git(repo, &["rev-parse", "--path-format=absolute", "--git-common-dir"])?;
    let common = Path::new(common.trim_end_matches(['\r', '\n'])).canonicalize().map_err(|e| e.to_string())?;
    let path = common.join(format!("bentobox-task-{task_id}.lock"));
    let file = std::fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).open(path).map_err(|e| format!("Cannot open task lease: {e}"))?;
    file.try_lock().map_err(|e| format!("Worktree for task {task_id} is in use or cannot be locked: {e}. Review it in Settings > Worktrees."))?;
    Ok(TaskLease { _file: file, common, task_id: task_id.to_owned() })
}

fn list_all(repo: &Path) -> Result<Vec<Worktree>, String> {
    let output = git(repo, &["worktree", "list", "--porcelain", "-z"])?;
    let mut result = Vec::new();
    let mut current: Option<Worktree> = None;
    for field in output.split('\0') {
        if let Some(path) = field.strip_prefix("worktree ") {
            if let Some(item) = current.take() { result.push(item); }
            let task_id = Path::new(path).file_name().and_then(|n| n.to_str()).map(|s| s.to_owned());
            let metadata_time = std::fs::metadata(path).ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs());
            current = Some(Worktree { path: path.to_owned(), branch: None, task_id, instance: None, updated_at_secs: metadata_time });
        } else if let Some(branch) = field.strip_prefix("branch refs/heads/") {
            if let Some(item) = current.as_mut() { item.branch = Some(branch.to_owned()); }
        }
    }
    if let Some(item) = current { result.push(item); }
    Ok(result)
}
// A linked worktree's administrative directory must point back to its own
// .git file. A redirected .git file must never redirect our metadata writes.
fn linked_worktree_git_dir(path: &Path) -> Result<PathBuf, String> {
    let dir = git(path, &["rev-parse", "--absolute-git-dir"])?;
    let dir = Path::new(dir.trim_end_matches(['\r', '\n'])).canonicalize().map_err(|e| e.to_string())?;
    let common = git(path, &["rev-parse", "--path-format=absolute", "--git-common-dir"])?;
    let common = Path::new(common.trim_end_matches(['\r', '\n'])).canonicalize().map_err(|e| e.to_string())?;
    if dir.parent() != Some(common.join("worktrees").as_path()) { return Err("Worktree Git directory is not a registered linked worktree".into()); }
    let backlink = std::fs::read_to_string(dir.join("gitdir")).map_err(|e| format!("Cannot read worktree Git backlink: {e}"))?;
    let backlink = Path::new(backlink.trim_end_matches(['\r', '\n']));
    let dot_git = path.join(".git");
    let metadata = std::fs::symlink_metadata(&dot_git).map_err(|e| e.to_string())?;
    let backlink_parent = backlink.parent().ok_or("Invalid worktree Git backlink")?.canonicalize().map_err(|e| e.to_string())?;
    let worktree = path.canonicalize().map_err(|e| e.to_string())?;
    if !metadata.file_type().is_file() || backlink.file_name() != Some(std::ffi::OsStr::new(".git"))
        || backlink_parent != worktree {
        return Err("Worktree Git directory points to another worktree".into());
    }
    Ok(dir)
}

fn claim_marker(path: &Path) -> Result<PathBuf, String> {
    Ok(linked_worktree_git_dir(path)?.join("bentobox-claim"))
}

fn instance_marker(path: &Path) -> Result<PathBuf, String> {
    Ok(linked_worktree_git_dir(path)?.join("bentobox-instance"))
}

// Called under the repository lock; removal never creates markers.
fn issue_instance(path: &Path) -> Result<String, String> {
    use std::io::Write;
    let marker = instance_marker(path)?;
    match std::fs::OpenOptions::new().write(true).create_new(true).open(&marker) {
        Ok(mut file) => file.write_all(uuid::Uuid::new_v4().to_string().as_bytes()).map_err(|e| format!("Cannot write worktree instance: {e}"))?,
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {},
        Err(e) => return Err(format!("Cannot create worktree instance: {e}")),
    }
    let value = std::fs::read_to_string(marker).map_err(|e| format!("Cannot read worktree instance: {e}"))?;
    uuid::Uuid::parse_str(&value).map_err(|_| "Invalid worktree instance marker")?;
    Ok(value)
}

fn verify_instance(repo: &Path, task_id: &str, path: &Path, instance: &str) -> Result<(), String> {
    let changed = || "Worktree replaced since confirmation".to_string();
    if task_worktree(repo, task_id).map_err(|_| changed())?.as_deref() != Some(path) { return Err(changed()); }
    let common = |dir: &Path| -> Result<PathBuf, String> {
        let value = git(dir, &["rev-parse", "--path-format=absolute", "--git-common-dir"])?;
        Path::new(value.trim_end_matches(['\r', '\n'])).canonicalize().map_err(|e| e.to_string())
    };
    if common(repo).map_err(|_| changed())? != common(path).map_err(|_| changed())? { return Err(changed()); }
    let marker = instance_marker(path).map_err(|_| changed())?;
    if instance.is_empty() || std::fs::read_to_string(marker).ok().as_deref() != Some(instance) { return Err(changed()); }
    Ok(())
}

#[derive(Debug, Clone, serde::Deserialize)]
pub struct ConfirmedWorktree { pub path: String, pub instance: String }

fn require_claim(path: &Path, claim: &str) -> Result<(), String> {
    if uuid::Uuid::parse_str(claim).is_err() { return Err("Invalid worktree claim".into()); }
    let marker = claim_marker(path)?;
    match existing_adoption_marker(&marker, claim) {
        Ok(true) => Ok(()),
        _ => Err(format!("Worktree at {} belongs to another task or has unknown ownership; manage it in Settings > Worktrees", path.display())),
    }
}

fn existing_adoption_marker(marker: &Path, claim: &str) -> Result<bool, String> {
    let metadata = match std::fs::symlink_metadata(marker) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(format!("Cannot inspect worktree claim: {error}")),
    };
    if !metadata.file_type().is_file() || metadata.len() != claim.len() as u64 || claim.len() >= 64 {
        return Err("Worktree claim marker conflicts with existing evidence".into());
    }
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(rustix::fs::OFlags::NOFOLLOW.bits() as i32);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options.open(marker).map_err(|e| format!("Cannot read worktree claim: {e}"))?;
    let opened = file.metadata().map_err(|e| format!("Cannot inspect worktree claim: {e}"))?;
    if !opened.is_file() || opened.file_type().is_symlink() || opened.len() != claim.len() as u64 { return Err("Worktree claim marker conflicts with existing evidence".into()); }
    let mut bytes = [0u8; 64];
    let mut reader = file.take((claim.len() + 1) as u64);
    let mut size = 0;
    loop {
        let count = reader.read(&mut bytes[size..]).map_err(|e| format!("Cannot read worktree claim: {e}"))?;
        if count == 0 { break; }
        size += count;
    }
    if &bytes[..size] != claim.as_bytes() { return Err("Worktree claim marker conflicts with existing evidence".into()); }
    Ok(true)
}

#[cfg(test)]
fn publish_adoption_marker(path: &Path, claim: &str) -> Result<(), String> {
    publish_marker_at(&claim_marker(path)?, claim)
}

fn sync_claim_directory(parent: &Path) -> Result<(), String> {
    #[cfg(unix)]
    std::fs::File::open(parent).and_then(|dir| dir.sync_all()).map_err(|e| format!("Cannot sync worktree claim directory: {e}"))?;
    #[cfg(not(unix))]
    let _ = parent;
    Ok(())
}

fn publish_marker_at(marker: &Path, claim: &str) -> Result<(), String> {
    use std::io::Write;
    if uuid::Uuid::parse_str(claim).is_err() { return Err("Invalid worktree claim".into()); }
    let parent = marker.parent().ok_or("Invalid worktree marker path")?;
    if existing_adoption_marker(marker, claim)? { return sync_claim_directory(parent); }
    let temporary = parent.join(format!(".bentobox-claim-{}", uuid::Uuid::new_v4()));
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&temporary)
        .map_err(|e| format!("Cannot create temporary worktree claim: {e}"))?;
    let result = (|| {
        file.write_all(claim.as_bytes()).map_err(|e| format!("Cannot write worktree claim: {e}"))?;
        file.sync_all().map_err(|e| format!("Cannot sync worktree claim: {e}"))?;
        match std::fs::hard_link(&temporary, &marker) {
            Ok(()) => sync_claim_directory(parent),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                if existing_adoption_marker(marker, claim)? { sync_claim_directory(parent) } else { Err("Worktree claim marker disappeared during publication".into()) }
            }
            Err(e) => Err(format!("Cannot publish worktree claim: {e}")),
        }
    })();
    drop(file);
    let _ = std::fs::remove_file(&temporary);
    result
}

/// Confirmed inputs must be kept in memory and used while holding both worktree locks.
pub(crate) struct AdoptionEvidence<'a> {
    pub session_id: i64,
    pub incarnation: &'a str,
    pub revision: u64,
    pub task_id: &'a str,
    pub task_status: &'a str,
    pub path: &'a Path,
    pub instance: &'a str,
    pub head: &'a str,
    pub recorded_baseline: Option<&'a str>,
    pub baseline: &'a str,
    pub claim: &'a str,
}

fn verify_adoption_evidence(repo: &Path, evidence: &AdoptionEvidence<'_>) -> Result<PathBuf, String> {
    if uuid::Uuid::parse_str(evidence.instance).is_err() || uuid::Uuid::parse_str(evidence.claim).is_err() {
        return Err("Invalid worktree identity evidence".into());
    }
    verify_instance(repo, evidence.task_id, evidence.path, evidence.instance)?;
    if resolve_commit(evidence.path, "HEAD")? != evidence.head { return Err("Worktree HEAD changed since confirmation".into()); }
    if resolve_commit(repo, evidence.baseline)? != evidence.baseline { return Err("Invalid worktree baseline".into()); }
    git(repo, &["merge-base", "--is-ancestor", evidence.baseline, evidence.head])
        .map_err(|_| "Worktree baseline is not an ancestor of HEAD".to_string())?;
    let marker = claim_marker(evidence.path)?;
    existing_adoption_marker(&marker, evidence.claim)?;
    Ok(marker)
}

pub(crate) struct PreparedAdoption<'a> {
    evidence: &'a AdoptionEvidence<'a>,
    marker: PathBuf,
    marker_present: bool,
    workspace: String,
    sessions: Vec<(i64, String)>,
    contenders: Vec<i64>,
    snapshot: Option<&'a str>,
    status: Option<&'a str>,
    evidence_kind: Option<&'a str>,
    evidence_revision: Option<u64>,
}

impl<'a> PreparedAdoption<'a> {
    pub(crate) fn evidence(&self) -> &AdoptionEvidence<'a> { self.evidence }
    pub(crate) fn workspace(&self) -> &str { &self.workspace }
    pub(crate) fn marker_present(&self) -> bool { self.marker_present }
    pub(crate) fn sessions(&self) -> &[(i64, String)] { &self.sessions }
    pub(crate) fn snapshot(&self) -> Option<&str> { self.snapshot }
    pub(crate) fn evidence_kind(&self) -> Option<&str> { self.evidence_kind }
    pub(crate) fn evidence_revision(&self) -> Option<u64> { self.evidence_revision }
    pub(crate) fn contenders(&self) -> &[i64] { &self.contenders }
}

pub(crate) fn publish_prepared_adoption(prepared: &PreparedAdoption<'_>) -> Result<(), String> {
    publish_marker_at(&prepared.marker, prepared.evidence.claim)
}

pub(crate) fn revalidate_prepared_adoption(prepared: &PreparedAdoption<'_>) -> Result<(), String> {
    let marker = verify_adoption_evidence(Path::new(&prepared.workspace), prepared.evidence)?;
    if marker != prepared.marker || existing_adoption_marker(&marker, prepared.evidence.claim)? != prepared.marker_present {
        return Err("Worktree ownership evidence changed since confirmation".into());
    }
    if let Some(status) = prepared.status {
        if git(prepared.evidence.path, &["status", "--porcelain", "-z", "--untracked-files=all"])? != status {
            return Err("Worktree activity changed since confirmation".into());
        }
    }
    if prepared.evidence_kind == Some("legacyIncarnationUnknown") && !prepared.marker_present {
        return Err("Legacy evidence has no matching marker".into());
    }
    Ok(())
}

#[cfg(test)]
/// Holds both guards through verification, marker publication and the database commit.
pub(crate) fn adopt_worktree_core<'a>(store: &Store, repo: &Path, evidence: &'a AdoptionEvidence<'a>, lease: &TaskLease, lock: &RepoLock) -> Result<(), String> {
    adopt_worktree_core_snapshot(store, repo, evidence, lease, lock, None, None, None, None, None)
}

fn adopt_worktree_core_snapshot<'a>(store: &Store, repo: &Path, evidence: &'a AdoptionEvidence<'a>, lease: &TaskLease, lock: &RepoLock, snapshot: Option<&'a str>, status: Option<&'a str>, evidence_kind: Option<&'a str>, evidence_revision: Option<u64>, expected_marker: Option<bool>) -> Result<(), String> {
    if lease.common != lock.common || lease.task_id != evidence.task_id { return Err("Worktree guards do not match adoption".into()); }
    let common = git(repo, &["rev-parse", "--path-format=absolute", "--git-common-dir"])?;
    let common = Path::new(common.trim_end_matches(['\r', '\n'])).canonicalize().map_err(|e| e.to_string())?;
    if common != lock.common { return Err("Repository guard does not match adoption".into()); }
    let workspace = store.adoption_workspace(evidence.session_id)?;
    let root = managed_root(repo)?;
    if managed_root(Path::new(&workspace))? != root { return Err("Session belongs to another repository".into()); }
    let sessions = store.adoption_sessions()?;
    let contenders = sessions.iter().filter(|(id, path)| *id != evidence.session_id && managed_root(Path::new(path)).map_or(true, |candidate| candidate == root)).map(|(id, _)| *id).collect();
    let marker = verify_adoption_evidence(repo, evidence)?;
    let marker_present = existing_adoption_marker(&marker, evidence.claim)?;
    if expected_marker.is_some_and(|expected| expected != marker_present) { return Err("Worktree ownership evidence changed since confirmation".into()); }
    let prepared = PreparedAdoption { evidence, marker, marker_present, workspace, sessions, contenders, snapshot, status, evidence_kind, evidence_revision };
    store.commit_prepared_adoption(&prepared)
}

pub(crate) fn create_claimed(repo: &Path, task_id: &str, base_branch: &str, base: Option<&Path>, max_parallel: usize, projects: &[PathBuf], claim: &str) -> Result<Option<CreateWorktreeResult>, String> {
    create_configured_inner(repo, task_id, base_branch, true, base, max_parallel, projects, Some(claim))
}


pub(crate) fn create_configured(repo: &Path, task_id: &str, base_branch: &str, enabled: bool, base: Option<&Path>, max_parallel: usize, projects: &[PathBuf]) -> Result<Option<CreateWorktreeResult>, String> {
    create_configured_inner(repo, task_id, base_branch, enabled, base, max_parallel, projects, None)
}

fn create_configured_inner(repo: &Path, task_id: &str, base_branch: &str, enabled: bool, base: Option<&Path>, max_parallel: usize, projects: &[PathBuf], claim: Option<&str>) -> Result<Option<CreateWorktreeResult>, String> {
    if !enabled { return Ok(None); }
    validate_task_id(task_id)?;
    validate_branch(base_branch)?;
    let _creation = CREATE_LOCK.lock().map_err(|_| "Worktree creation lock poisoned")?;
    let _repository_lock = lock_repository(repo)?;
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
                let claim = claim.ok_or_else(|| format!("Branch {branch} is already checked out at {}", item.path))?;
                require_claim(Path::new(&item.path), claim)?;
                let mut worktree = item.clone();
                worktree.instance = issue_instance(Path::new(&item.path)).ok();
                return Ok(Some(CreateWorktreeResult { worktree, warnings: Vec::new(), created_branch: false }));
            }
            return Err(format!("Branch {branch} is already checked out at {}", item.path));
        }
        return Err(format!("Branch {branch} already exists without a verifiable worktree; manage it in Settings > Worktrees"));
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
    git(repo, &["worktree", "add", "-b", &branch, "--", path_str, base_branch])?;
    let instance = issue_instance(&path).map_err(|error| format!("{error}; worktree preserved at {path_str}"))?;
    if let Some(claim) = claim {
        let write_claim = claim_marker(&path).and_then(|marker| publish_marker_at(&marker, claim));
        if let Err(error) = write_claim {
            let rollback = verify_instance(repo, task_id, &path, &instance)
                .and_then(|()| remove(repo, task_id, false, true))
                .and_then(|()| git(repo, &["branch", "-D", "--", &branch]).map(|_| ()));
            return match rollback {
                Ok(()) => Err(error),
                Err(rollback_error) => Err(format!("{error}; could not roll back worktree at {path_str}: {rollback_error}")),
            };
        }
    }
    Ok(Some(CreateWorktreeResult { worktree: Worktree { path: path_str.to_owned(), branch: Some(branch), task_id: Some(task_id.to_string()), instance: Some(instance), updated_at_secs: Some(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs()) }, warnings, created_branch: !branch_exists }))
}

#[cfg(test)]
pub(crate) fn create(repo: &Path, task_id: &str, base_branch: &str, enabled: bool) -> Result<Option<CreateWorktreeResult>, String> {
    create_configured(repo, task_id, base_branch, enabled, None, usize::MAX, &[])
}

fn list_unlocked(repo: &Path, enabled: bool) -> Result<Vec<Worktree>, String> {
    if !enabled { return Ok(Vec::new()); }
    let root = managed_root(repo)?;
    Ok(list_all(repo)?.into_iter().filter(|item| is_managed(&root, item)).map(|mut item| {
        item.instance = issue_instance(Path::new(&item.path)).ok();
        item
    }).collect())
}

fn list(repo: &Path, enabled: bool) -> Result<Vec<Worktree>, String> {
    if !enabled { return Ok(Vec::new()); }
    let _lock = lock_repository(repo)?;
    list_unlocked(repo, enabled)
}

// Open directories relative to their parent with NOFOLLOW so concurrent
// replacements cannot redirect traversal through a symlink.
#[cfg(unix)]
fn directory_usage(root: &Path) -> std::io::Result<u64> {
    use rustix::fs::{self, AtFlags, Dir, FileType, Mode, OFlags};

    const MAX_DEPTH: usize = 128;
    let flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
    // Resolve existing ancestor aliases first, then walk the resolved path by
    // descriptor so a later ancestor replacement cannot redirect the scan.
    let parent = root.parent().ok_or_else(|| std::io::Error::other("Worktree has no parent"))?.canonicalize()?;
    let name = root.file_name().ok_or_else(|| std::io::Error::other("Worktree has no name"))?;
    let mut parent_fd = fs::open("/", flags, Mode::empty())?;
    for component in parent.components() {
        match component {
            std::path::Component::RootDir => (),
            std::path::Component::Normal(part) => parent_fd = fs::openat(&parent_fd, part, flags, Mode::empty())?,
            _ => return Err(std::io::Error::other("Invalid worktree parent")),
        }
    }
    let root = fs::openat(&parent_fd, name, flags, Mode::empty())?;
    let mut dirs = vec![Dir::new(root)?];
    let mut total = 0u64;
    loop {
        let depth = dirs.len();
        let Some(dir) = dirs.last_mut() else { break; };
        let Some(entry) = dir.read() else { dirs.pop(); continue; };
        let entry = match entry {
            Ok(entry) => entry,
            Err(rustix::io::Errno::NOENT) => continue,
            Err(error) => return Err(error.into()),
        };
        let name = entry.file_name();
        if name.to_bytes() == b"." || name.to_bytes() == b".." { continue; }
        let fd = dir.fd()?;
        let metadata = match fs::statat(fd, name, AtFlags::SYMLINK_NOFOLLOW) {
            Ok(metadata) => metadata,
            Err(rustix::io::Errno::NOENT) => continue,
            Err(error) => return Err(error.into()),
        };
        let kind = FileType::from_raw_mode(metadata.st_mode);
        if kind.is_dir() {
            if depth >= MAX_DEPTH {
                return Err(std::io::Error::other("Worktree directory nesting limit exceeded"));
            }
            let child = match fs::openat(fd, name, flags, Mode::empty()) {
                Ok(child) => child,
                Err(rustix::io::Errno::NOENT) => continue,
                Err(error) => return Err(error.into()),
            };
            dirs.push(Dir::new(child)?);
        } else if kind.is_file() {
            let size = u64::try_from(metadata.st_size).map_err(|_| std::io::Error::other("Invalid file size"))?;
            total = total.checked_add(size).ok_or_else(|| std::io::Error::other("Worktree usage overflow"))?;
        }
    }
    Ok(total)
}

#[cfg(not(unix))]
fn directory_usage(_root: &Path) -> std::io::Result<u64> {
    Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "Worktree usage is unavailable on this platform"))
}

fn managed_worktree_usage(repo: &Path, path: &Path) -> Result<Option<u64>, String> {
    if !cfg!(unix) { return Ok(None); }
    let root = managed_root(repo)?;
    let managed = list_all(repo)?.into_iter().any(|item| Path::new(&item.path) == path && is_managed(&root, &item));
    if !managed { return Ok(None); }
    let bytes = directory_usage(path).map_err(|error| format!("Cannot measure worktree {}: {error}", path.display()))?;
    // JavaScript numbers cannot represent larger integer byte counts exactly.
    if bytes > 9_007_199_254_740_991 { return Err("Worktree usage exceeds the supported size".into()); }
    Ok(Some(bytes))
}

fn remove(repo: &Path, task_id: &str, force: bool, enabled: bool) -> Result<(), String> {
    if !enabled { return Ok(()); }
    validate_task_id(task_id)?;
    let root = managed_root(repo)?;
    let branch = format!("bentobox/{task_id}");
    let item = list_all(repo)?.into_iter().find(|item| item.branch.as_deref() == Some(&branch) && is_managed(&root, item)).ok_or("Managed worktree not found")?;
    let path_str = item.path.as_str();
    let status = git(Path::new(path_str), &["status", "--porcelain", "--ignored", "--untracked-files=all"])?;
    if status.lines().any(|line| line.starts_with("!! ")) { return Err(format!("worktree has ignored files; preserved at {path_str}")); }
    // Git itself checks tracked and untracked changes atomically with its removal operation.
    if force { git(repo, &["worktree", "remove", "--force", "--", path_str])?; }
    else { git(repo, &["worktree", "remove", "--", path_str])?; }
    Ok(())
}
/// @adr ADR-0038.D2
pub fn worktree_diff(repo: &Path, task_id: &str, base_branch: &str) -> Result<WorktreeDiffSummary, String> {
    let worktree = task_worktree(repo, task_id)?.ok_or("worktree not found")?;
    diff::worktree_diff_at(&worktree, base_branch)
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
    // Preflight using git merge-tree base_branch branch.
    let precheck = git_exec(repo, &["merge-tree", base_branch, &branch])?;
    let combined = format!("{}\n{}", precheck.stdout, precheck.stderr);
    if combined.contains("<<<<<<<") || combined.contains("conflict") || combined.contains("CONFLICT") {
        return Ok(MergeWorktreeResult {
            success: false,
            message: "Merge precheck detected conflicts with target branch".to_string(),
        });
    }
    if !precheck.status.success() {
        return Err(format!("Merge precheck failed: Git command failed: {}", precheck.stderr.trim()));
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
    for line in porcelain.lines() {
        if line.starts_with("?? ") {
            let rel = line.strip_prefix("?? ").unwrap().trim();
            let untracked_path = path.join(rel);
            if untracked_path.is_dir() && (untracked_path.join(".git").exists() || untracked_path.join(".git").is_file()) {
                return Err(format!("worktree has untracked nested repository at {}; preserved at {}", rel, path.display()));
            }
        }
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

/// Resolve only a worktree whose marker matches the current plan's backend claim.
/// @adr ADR-0003.D1
pub(crate) fn session_worktree(store: &Store, session_id: i64, repo: &Path, task_id: &str) -> Result<Option<PathBuf>, String> {
    let session = store.list_sessions()?.into_iter().find(|session| session.id == session_id).ok_or("unknown session")?;
    if managed_root(Path::new(&session.workspace_path))? != managed_root(repo)? { return Err("session belongs to another repository".into()); }
    let raw = store.load_plan(session_id)?.ok_or("session has no plan")?;
    let plan: crate::session::Plan = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    let claim = store.worktree_claim(session_id, plan.revision, task_id, false)?.ok_or("worktree ownership is unknown")?;
    if !store.worktree_claim_established(session_id, plan.revision, task_id)? { return Err("worktree ownership was never established".into()); }
    let path = task_worktree(repo, task_id)?;
    if let Some(path) = &path { require_claim(path, &claim)?; }
    Ok(path)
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
    Ok(list_unlocked(repo, true)?.into_iter().filter(|worktree| Path::new(&worktree.path).file_name().and_then(|name| name.to_str()).is_some_and(|id| !protected.contains(id))).collect())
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

/// Removes only the worktree instances explicitly confirmed by the user.
pub(crate) fn prune(runner: &crate::runner::Runner, repo: &Path, confirmed: &[ConfirmedWorktree], data_dir: &Path) -> Result<PruneResult, String> {
    let mut result = PruneResult::default();
    for worktree in confirmed {
        let outcome = (|| {
            let task_id = Path::new(&worktree.path).file_name().and_then(|name| name.to_str()).ok_or("worktree path has no directory name")?;
            let _lease = lock_task(repo, task_id)?;
            let _repository_lock = lock_repository(repo)?;
            runner.with_lock_guard_prune(repo, task_id, || {
                verify_instance(repo, task_id, Path::new(&worktree.path), &worktree.instance)?;
                cleanup(repo, task_id, data_dir, false)
            })
        })();
        match outcome {
            Ok(()) => result.removed.push(worktree.path.clone()),
            Err(error) => result.failures.push(PruneFailure { path: worktree.path.clone(), error }),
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
    let mut cmd = crate::background_command(&program);
    cmd.args(&base_args);
    cmd.arg(&canonical_path);
    let mut child = cmd.spawn().map_err(|e| format!("failed to launch editor {program}: {e}"))?;
    std::thread::spawn(move || { let _ = child.wait(); });
    Ok(())
}

#[tauri::command]
pub async fn open_worktree_in_editor(store: State<'_, Store>, session_id: i64, task_id: String) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let session = store.list_sessions()?.into_iter().find(|session| session.id == session_id).ok_or("unknown session")?;
        let repo = Path::new(&session.workspace_path);
        let _lock = lock_repository(repo)?;
        let path = session_worktree(&store, session_id, repo, &task_id)?.ok_or("worktree not found")?;
        launch_editor_for_path(&store, path.to_str().ok_or("worktree path is not UTF-8")?)
    }).await.map_err(|e| e.to_string())?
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
pub async fn worktree_editor_available(store: State<'_, Store>, session_id: i64, task_id: String) -> Result<EditorStatus, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let session = store.list_sessions()?.into_iter().find(|session| session.id == session_id).ok_or("unknown session")?;
        let repo = Path::new(&session.workspace_path);
        let _lock = lock_repository(repo)?;
        let path = session_worktree(&store, session_id, repo, &task_id)?.ok_or("worktree not found")?;
        Ok(editor_status_with(&store, path.to_str().ok_or("worktree path is not UTF-8")?, std::env::var("VISUAL").ok().as_deref(), std::env::var("EDITOR").ok().as_deref()))
    }).await.map_err(|e| e.to_string())?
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

/// @adr ADR-0003.D1
#[tauri::command]
pub async fn worktree_disk_usage(repo_path: String, path: String) -> Result<Option<u64>, String> {
    tauri::async_runtime::spawn_blocking(move || managed_worktree_usage(Path::new(&repo_path), Path::new(&path)))
        .await.map_err(|error| format!("Worktree usage task failed: {error}"))?
}

/// @adr ADR-0038.D2
#[tauri::command]
pub async fn list_session_worktrees(store: State<'_, Store>, repo_path: String, session_id: i64) -> Result<Vec<Worktree>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let repo = Path::new(&repo_path);
        let _repository_lock = lock_repository(repo)?;
        let mut owned = Vec::new();
        for item in list_unlocked(repo, true)? {
            if let Some(task_id) = item.task_id.as_deref() {
                if session_worktree(&store, session_id, repo, task_id).ok().flatten().as_deref() == Some(Path::new(&item.path)) { owned.push(item); }
            }
        }
        Ok(owned)
    }).await.map_err(|e| e.to_string())?
}

pub(crate) fn guarded_remove(runner: &crate::runner::Runner, repo: &Path, task_id: &str, path: &Path, instance: &str, force: bool, enabled: bool) -> Result<(), String> {
    if !enabled { return Ok(()); }
    let _task_lock = lock_task(repo, task_id)?;
    let _repository_lock = lock_repository(repo)?;
    runner.with_lock_guard_prune(repo, task_id, || {
        verify_instance(repo, task_id, path, instance)?;
        if force { return Err("Forced removal without a backup is unavailable; use Prune inactive worktrees to back up changes first".into()); }
        remove(repo, task_id, force, enabled)
    })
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
pub async fn remove_worktree(app: tauri::AppHandle, repo_path: String, task_id: String, path: String, instance: String, force: bool, enabled: bool) -> Result<(), String> {
    use tauri::Manager;
    let runner = app.state::<crate::runner::Runner>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || guarded_remove(&runner, Path::new(&repo_path), &task_id, Path::new(&path), &instance, force, enabled)).await.map_err(|e| e.to_string())?
}

/// The branch checked out in a repository, or an error for a detached HEAD.
/// @adr ADR-0038.D2
pub(crate) fn current_branch(repo: &Path) -> Result<String, String> {
    let branch = git(repo, &["branch", "--show-current"])?;
    let branch = branch.trim();
    if branch.is_empty() { return Err("Repository is in detached HEAD state".into()); }
    Ok(branch.to_owned())
}

/// Preview the base a new worktree would use and how many uncommitted files it leaves out.
/// @adr ADR-0065.D1
/// @adr ADR-0065.D2
#[tauri::command]
pub async fn worktree_source_preview(store: State<'_, Store>, project_id: i64) -> Result<source::SourceBase, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = store.project_root(project_id)?;
        let configured = store.project_source_branch(project_id)?;
        source::resolve_source(Path::new(&root), configured.as_deref(), true)
    }).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0038.D2
#[tauri::command]
pub async fn get_repo_branch(repo_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || current_branch(Path::new(&repo_path))).await.map_err(|e| e.to_string())?
}

/// One directory level of a registered project root or managed worktree.
/// @adr ADR-0060.D1
/// @adr ADR-0060.D3
#[tauri::command]
pub async fn list_dir(store: State<'_, Store>, root: String, rel_path: String, show_ignored: bool) -> Result<files::DirListing, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = validate_editor_path(&store, &root)?;
        files::list_dir_at(&root, &rel_path, show_ignored)
    }).await.map_err(|e| e.to_string())?
}

/// Read-only text preview of one file under a registered root.
/// @adr ADR-0060.D1
/// @adr ADR-0060.D3
#[tauri::command]
pub async fn read_file_preview(store: State<'_, Store>, root: String, rel_path: String) -> Result<files::FilePreview, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = validate_editor_path(&store, &root)?;
        files::read_preview_at(&root, &rel_path)
    }).await.map_err(|e| e.to_string())?
}

/// A whole text file for editing.
/// @adr ADR-0076.D3
#[tauri::command]
pub async fn read_file_editable(store: State<'_, Store>, root: String, rel_path: String) -> Result<files::EditableFile, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = validate_editor_path(&store, &root)?;
        files::read_editable_at(&root, &rel_path)
    }).await.map_err(|e| e.to_string())?
}

/// Save an existing file under a registered root; returns the new modification time.
/// @adr ADR-0076.D3
#[tauri::command]
pub async fn write_file(store: State<'_, Store>, root: String, rel_path: String, content: String, expected_modified_ms: Option<u64>) -> Result<u64, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = validate_editor_path(&store, &root)?;
        files::write_file_at(&root, &rel_path, &content, expected_modified_ms)
    }).await.map_err(|e| e.to_string())?
}

/// The file's content at HEAD for a diff, or null when it has no committed version.
/// @adr ADR-0076.D4
#[tauri::command]
pub async fn read_file_head(store: State<'_, Store>, root: String, rel_path: String) -> Result<Option<String>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = validate_editor_path(&store, &root)?;
        files::head_content_at(&root, &rel_path)
    }).await.map_err(|e| e.to_string())?
}

/// Files under a registered root matching an `@` query, for composer suggestions.
/// @adr ADR-0067.D3
#[tauri::command]
pub async fn search_files(store: State<'_, Store>, root: String, query: String, limit: Option<usize>) -> Result<Vec<String>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = validate_editor_path(&store, &root)?;
        files::search_files_at(&root, &query, limit.unwrap_or(20))
    }).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0038.D2
#[tauri::command]
pub async fn worktree_diff_command(store: State<'_, Store>, session_id: i64, _repo_path: String, task_id: String, base_branch: String) -> Result<WorktreeDiffSummary, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let session = store.list_sessions()?.into_iter().find(|s| s.id == session_id).ok_or("unknown session")?;
        let repo = Path::new(&session.workspace_path);
        let _repository_lock = lock_repository(repo)?;
        let worktree = session_worktree(&store, session_id, repo, &task_id)?.ok_or("worktree not found")?;
        diff::worktree_diff_at(&worktree, &base_branch)
    }).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0038.D2
#[tauri::command]
pub async fn merge_worktree_command(app: tauri::AppHandle, store: State<'_, Store>, session_id: i64, _repo_path: String, task_id: String, base_branch: String) -> Result<MergeWorktreeResult, String> {
    use tauri::Manager;
    let runner = app.try_state::<crate::runner::Runner>().ok_or("Runner unavailable; cannot merge worktree safely")?.inner().clone();
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let session = store.list_sessions()?.into_iter().find(|s| s.id == session_id).ok_or("unknown session")?;
        let repo = Path::new(&session.workspace_path);
        let _task_lock = lock_task(repo, &task_id)?;
        let _repository_lock = lock_repository(repo)?;
        session_worktree(&store, session_id, repo, &task_id)?.ok_or("worktree not found")?;
        guarded_merge(&runner, repo, &task_id, &base_branch)
    }).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0038.D2
#[tauri::command]
pub async fn discard_worktree_with_backup(app: tauri::AppHandle, store: State<'_, Store>, session_id: i64, _repo_path: String, task_id: String) -> Result<(), String> {
    use tauri::Manager;
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let runner = app.try_state::<crate::runner::Runner>().ok_or("Runner unavailable; cannot discard worktree safely")?.inner().clone();
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let session = store.list_sessions()?.into_iter().find(|s| s.id == session_id).ok_or("unknown session")?;
        let repo = Path::new(&session.workspace_path);
        let _task_lock = lock_task(repo, &task_id)?;
        let _repository_lock = lock_repository(repo)?;
        session_worktree(&store, session_id, repo, &task_id)?.ok_or("worktree not found")?;
        guarded_discard(&runner, repo, &task_id, &data_dir)
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "workspace_test.rs"]
mod tests;

#[cfg(test)]
#[path = "worktree_policy_test.rs"]
mod worktree_policy_tests;

#[cfg(test)]
#[path = "git_test.rs"]
mod git_tests;
