// @adr ADR-0078.D4
use super::{git, git_exec, validate_branch};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitFileChange {
    pub path: String,
    pub orig_path: Option<String>,
    pub status: String,
    pub staged: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusResult {
    pub branch: Option<String>,
    pub oid: Option<String>,
    pub upstream: Option<String>,
    pub ahead: usize,
    pub behind: usize,
    pub in_progress: Option<String>,
    pub can_undo_commit: bool,
    pub last_commit_subject: Option<String>,
    pub staged: Vec<GitFileChange>,
    pub unstaged: Vec<GitFileChange>,
    pub untracked: Vec<GitFileChange>,
    pub conflicted: Vec<GitFileChange>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchInfo {
    pub name: String,
    pub is_remote: bool,
    pub is_current: bool,
    pub upstream: Option<String>,
    pub ahead: usize,
    pub behind: usize,
    pub worktree_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitGraphCommit {
    pub graph: String,
    pub hash: String,
    pub short_hash: String,
    pub subject: String,
    pub author: String,
    pub relative_time: String,
    pub refs: Vec<String>,
    pub worktrees: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitFile {
    pub status: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitDetail {
    pub hash: String,
    pub short_hash: String,
    pub subject: String,
    pub body: String,
    pub author: String,
    pub relative_time: String,
    pub files: Vec<GitCommitFile>,
}

fn validate_rel_path(file_path: &str) -> Result<(), String> {
    if file_path.is_empty() || file_path.starts_with('/') || file_path.contains('\0') {
        return Err("Invalid file path".into());
    }
    let path = Path::new(file_path);
    if path
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir | std::path::Component::RootDir))
    {
        return Err("Path traversal is not allowed".into());
    }
    Ok(())
}

fn validate_commit_hash(hash: &str) -> Result<(), String> {
    if hash.is_empty()
        || hash.len() > 64
        || !hash.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("Invalid commit hash".into());
    }
    Ok(())
}

fn detect_in_progress(repo: &Path) -> Option<String> {
    let git_dir_out = git(repo, &["rev-parse", "--git-dir"]).ok()?;
    let git_dir_raw = git_dir_out.trim();
    let git_dir = if Path::new(git_dir_raw).is_absolute() {
        Path::new(git_dir_raw).to_path_buf()
    } else {
        repo.join(git_dir_raw)
    };
    if git_dir.join("MERGE_HEAD").exists() {
        Some("merge".into())
    } else if git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists() {
        Some("rebase".into())
    } else if git_dir.join("CHERRY_PICK_HEAD").exists() {
        Some("cherry-pick".into())
    } else if git_dir.join("REVERT_HEAD").exists() {
        Some("revert".into())
    } else {
        None
    }
}

fn map_xy_status(code: char) -> &'static str {
    match code {
        'M' => "modified",
        'A' => "added",
        'D' => "deleted",
        'R' => "renamed",
        'C' => "copied",
        'T' => "typechange",
        'U' => "conflicted",
        _ => "modified",
    }
}

pub(crate) fn parse_porcelain_v2(output: &str) -> GitStatusResult {
    let mut result = GitStatusResult {
        branch: None,
        oid: None,
        upstream: None,
        ahead: 0,
        behind: 0,
        in_progress: None,
        can_undo_commit: false,
        last_commit_subject: None,
        staged: Vec::new(),
        unstaged: Vec::new(),
        untracked: Vec::new(),
        conflicted: Vec::new(),
    };

    let mut records = output.split('\0').peekable();
    while let Some(rec) = records.next() {
        if rec.is_empty() {
            continue;
        }
        if let Some(rest) = rec.strip_prefix("# ") {
            if let Some(oid) = rest.strip_prefix("branch.oid ") {
                if oid != "(initial)" {
                    result.oid = Some(oid.to_string());
                }
            } else if let Some(head) = rest.strip_prefix("branch.head ") {
                if head != "(detached)" {
                    result.branch = Some(head.to_string());
                }
            } else if let Some(up) = rest.strip_prefix("branch.upstream ") {
                result.upstream = Some(up.to_string());
            } else if let Some(ab) = rest.strip_prefix("branch.ab ") {
                for part in ab.split_whitespace() {
                    if let Some(a) = part.strip_prefix('+') {
                        result.ahead = a.parse().unwrap_or(0);
                    } else if let Some(b) = part.strip_prefix('-') {
                        result.behind = b.parse().unwrap_or(0);
                    }
                }
            }
            continue;
        }

        if let Some(path) = rec.strip_prefix("? ") {
            result.untracked.push(GitFileChange {
                path: path.to_string(),
                orig_path: None,
                status: "untracked".into(),
                staged: false,
            });
        } else if rec.starts_with("1 ") {
            // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
            let parts: Vec<&str> = rec.splitn(9, ' ').collect();
            if parts.len() == 9 {
                let xy: Vec<char> = parts[1].chars().collect();
                let path = parts[8].to_string();
                if xy.len() == 2 {
                    if xy[0] != '.' {
                        result.staged.push(GitFileChange {
                            path: path.clone(),
                            orig_path: None,
                            status: map_xy_status(xy[0]).into(),
                            staged: true,
                        });
                    }
                    if xy[1] != '.' {
                        result.unstaged.push(GitFileChange {
                            path,
                            orig_path: None,
                            status: map_xy_status(xy[1]).into(),
                            staged: false,
                        });
                    }
                }
            }
        } else if rec.starts_with("2 ") {
            // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>
            let parts: Vec<&str> = rec.splitn(10, ' ').collect();
            let orig = records.next().map(|s| s.to_string());
            if parts.len() == 10 {
                let xy: Vec<char> = parts[1].chars().collect();
                let path = parts[9].to_string();
                if xy.len() == 2 {
                    if xy[0] != '.' {
                        result.staged.push(GitFileChange {
                            path: path.clone(),
                            orig_path: orig.clone(),
                            status: map_xy_status(xy[0]).into(),
                            staged: true,
                        });
                    }
                    if xy[1] != '.' {
                        result.unstaged.push(GitFileChange {
                            path,
                            orig_path: orig,
                            status: map_xy_status(xy[1]).into(),
                            staged: false,
                        });
                    }
                }
            }
        } else if rec.starts_with("u ") {
            // u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
            let parts: Vec<&str> = rec.splitn(11, ' ').collect();
            if parts.len() == 11 {
                result.conflicted.push(GitFileChange {
                    path: parts[10].to_string(),
                    orig_path: None,
                    status: "conflicted".into(),
                    staged: false,
                });
            }
        }
    }

    result
}

pub(crate) fn git_status(repo: &Path) -> Result<GitStatusResult, String> {
    let out = git(
        repo,
        &["-c", "core.quotepath=false", "status", "--porcelain=v2", "--branch", "-z"],
    )?;
    let mut status = parse_porcelain_v2(&out);
    status.in_progress = detect_in_progress(repo);

    if let Ok(res) = git_exec(repo, &["rev-parse", "--verify", "HEAD~1"]) {
        status.can_undo_commit = res.status.success();
    }
    if let Ok(subj) = git(repo, &["log", "-1", "--format=%s"]) {
        let trimmed = subj.trim();
        if !trimmed.is_empty() {
            status.last_commit_subject = Some(trimmed.to_string());
        }
    }
    Ok(status)
}

pub(crate) fn git_file_diff(
    repo: &Path,
    file_path: &str,
    staged: bool,
    untracked: bool,
) -> Result<String, String> {
    validate_rel_path(file_path)?;
    if untracked {
        let full = repo.join(file_path);
        let bytes = std::fs::read(&full).map_err(|e| format!("Cannot read file: {e}"))?;
        if bytes.len() > 256 * 1024 {
            return Ok(format!(
                "--- /dev/null\n+++ b/{file_path}\n@@ -0,0 +1,1 @@\n+[File too large to preview ({} bytes)]\n",
                bytes.len()
            ));
        }
        if bytes.contains(&0) {
            return Ok(format!(
                "--- /dev/null\n+++ b/{file_path}\n@@ -0,0 +1,1 @@\n+[Binary file ({} bytes)]\n",
                bytes.len()
            ));
        }
        let text = String::from_utf8_lossy(&bytes);
        let lines: Vec<&str> = text.lines().collect();
        let mut out = format!(
            "diff --git a/{file_path} b/{file_path}\nnew file mode 100644\n--- /dev/null\n+++ b/{file_path}\n@@ -0,0 +1,{} @@\n",
            lines.len().max(1)
        );
        for line in lines {
            out.push('+');
            out.push_str(line);
            out.push('\n');
        }
        return Ok(out);
    }

    let args = if staged {
        vec!["-c", "core.quotepath=false", "diff", "--cached", "--no-ext-diff", "--no-color", "--", file_path]
    } else {
        vec!["-c", "core.quotepath=false", "diff", "--no-ext-diff", "--no-color", "--", file_path]
    };
    git(repo, &args)
}

pub(crate) fn git_stage_file(repo: &Path, file_path: &str) -> Result<(), String> {
    validate_rel_path(file_path)?;
    git(repo, &["add", "--", file_path])?;
    Ok(())
}

pub(crate) fn git_unstage_file(repo: &Path, file_path: &str) -> Result<(), String> {
    validate_rel_path(file_path)?;
    let has_head = git_exec(repo, &["rev-parse", "--verify", "HEAD"])
        .map(|r| r.status.success())
        .unwrap_or(false);
    if has_head {
        git(repo, &["reset", "HEAD", "--", file_path])?;
    } else {
        git(repo, &["rm", "--cached", "--", file_path])?;
    }
    Ok(())
}

pub(crate) fn git_stage_all(repo: &Path) -> Result<(), String> {
    git(repo, &["add", "-A"])?;
    Ok(())
}

pub(crate) fn git_unstage_all(repo: &Path) -> Result<(), String> {
    let has_head = git_exec(repo, &["rev-parse", "--verify", "HEAD"])
        .map(|r| r.status.success())
        .unwrap_or(false);
    if has_head {
        git(repo, &["reset", "HEAD"])?;
    } else {
        git(repo, &["rm", "-r", "--cached", "."])?;
    }
    Ok(())
}

pub(crate) fn git_apply_hunk(
    repo: &Path,
    patch: &str,
    cached: bool,
    reverse: bool,
) -> Result<(), String> {
    let mut args = vec!["apply", "--unidiff-zero"];
    if cached {
        args.push("--cached");
    }
    if reverse {
        args.push("--reverse");
    }
    let mut child = Command::new("git")
        .current_dir(repo)
        .args(&args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start git apply: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(patch.as_bytes())
            .map_err(|e| format!("Failed to write patch to git apply: {e}"))?;
    }
    let output = child
        .wait_with_output()
        .map_err(|e| format!("Failed waiting for git apply: {e}"))?;
    if !output.status.success() {
        return Err(format!(
            "Git apply failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(())
}

pub(crate) fn git_discard_file(repo: &Path, file_path: &str, untracked: bool) -> Result<(), String> {
    validate_rel_path(file_path)?;
    if untracked {
        let target = repo.join(file_path);
        if target.is_dir() {
            std::fs::remove_dir_all(&target).map_err(|e| format!("Cannot remove directory: {e}"))?;
        } else if target.exists() {
            std::fs::remove_file(&target).map_err(|e| format!("Cannot remove file: {e}"))?;
        }
        return Ok(());
    }
    git(repo, &["checkout", "--", file_path])?;
    Ok(())
}

pub(crate) fn git_discard_all(repo: &Path) -> Result<(), String> {
    git(repo, &["checkout", "--", "."])?;
    git(repo, &["clean", "-fd"])?;
    Ok(())
}

pub(crate) fn git_commit(
    repo: &Path,
    summary: &str,
    description: &str,
    amend: bool,
    no_verify: bool,
    signoff: bool,
) -> Result<String, String> {
    let summary = summary.trim();
    if summary.is_empty() && !amend {
        return Err("Commit summary is required".into());
    }
    let mut args = vec!["commit".to_string()];
    if amend {
        args.push("--amend".into());
    }
    if no_verify {
        args.push("--no-verify".into());
    }
    if signoff {
        args.push("--signoff".into());
    }
    if !summary.is_empty() {
        let msg = if description.trim().is_empty() {
            summary.to_string()
        } else {
            format!("{summary}\n\n{}", description.trim())
        };
        args.push("-m".into());
        args.push(msg);
    } else if amend {
        args.push("--no-edit".into());
    }
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    git(repo, &refs)
}

pub(crate) fn git_undo_last_commit(repo: &Path) -> Result<(), String> {
    git(repo, &["reset", "--soft", "HEAD~1"])?;
    Ok(())
}

fn worktree_branch_map(repo: &Path) -> HashMap<String, Vec<String>> {
    let mut map: HashMap<String, Vec<String>> = HashMap::new();
    let Ok(out) = git(repo, &["worktree", "list", "--porcelain"]) else {
        return map;
    };
    let mut cur_path: Option<String> = None;
    for line in out.lines() {
        if let Some(p) = line.strip_prefix("worktree ") {
            cur_path = Some(p.to_string());
        } else if let Some(b) = line.strip_prefix("branch refs/heads/") {
            if let Some(ref p) = cur_path {
                map.entry(b.to_string()).or_default().push(p.clone());
            }
        } else if line.is_empty() {
            cur_path = None;
        }
    }
    map
}

pub(crate) fn git_list_branches(repo: &Path) -> Result<Vec<GitBranchInfo>, String> {
    let wt_map = worktree_branch_map(repo);
    let out = git(
        repo,
        &[
            "for-each-ref",
            "--format=%(HEAD)\x1f%(refname:short)\x1f%(refname)\x1f%(upstream:short)\x1f%(upstream:track,nobracket)",
            "refs/heads",
            "refs/remotes",
        ],
    )?;
    let mut branches = Vec::new();
    for line in out.lines() {
        if line.is_empty() {
            continue;
        }
        let parts: Vec<&str> = line.split('\x1f').collect();
        if parts.len() < 5 {
            continue;
        }
        let is_current = parts[0].trim() == "*";
        let name = parts[1].to_string();
        let full = parts[2];
        if full.ends_with("/HEAD") {
            continue;
        }
        let is_remote = full.starts_with("refs/remotes/");
        let upstream = if parts[3].is_empty() {
            None
        } else {
            Some(parts[3].to_string())
        };
        let mut ahead = 0usize;
        let mut behind = 0usize;
        for tok in parts[4].split(',') {
            let tok = tok.trim();
            if let Some(n) = tok.strip_prefix("ahead ") {
                ahead = n.parse().unwrap_or(0);
            } else if let Some(n) = tok.strip_prefix("behind ") {
                behind = n.parse().unwrap_or(0);
            }
        }
        let worktree_path = if !is_remote {
            wt_map.get(&name).and_then(|v| v.first().cloned())
        } else {
            None
        };
        branches.push(GitBranchInfo {
            name,
            is_remote,
            is_current,
            upstream,
            ahead,
            behind,
            worktree_path,
        });
    }
    Ok(branches)
}

pub(crate) fn git_checkout_branch(
    repo: &Path,
    branch: &str,
    stash_first: bool,
) -> Result<(), String> {
    validate_branch(branch)?;
    if stash_first {
        let _ = git(repo, &["stash", "push", "-u", "-m", "bentobox: auto-stash before branch switch"]);
    }
    let res = git_exec(repo, &["checkout", branch])?;
    if !res.status.success() {
        return Err(format!("Checkout failed: {}", res.stderr.trim()));
    }
    Ok(())
}

pub(crate) fn git_create_branch(
    repo: &Path,
    branch: &str,
    start_point: Option<&str>,
) -> Result<(), String> {
    validate_branch(branch)?;
    if let Some(sp) = start_point {
        validate_branch(sp)?;
        git(repo, &["checkout", "-b", branch, sp])?;
    } else {
        git(repo, &["checkout", "-b", branch])?;
    }
    Ok(())
}

pub(crate) fn git_fetch(repo: &Path) -> Result<String, String> {
    git(repo, &["fetch", "--prune"])
}

pub(crate) fn git_pull(repo: &Path, rebase: bool) -> Result<String, String> {
    if rebase {
        git(repo, &["pull", "--rebase"])
    } else {
        git(repo, &["pull"])
    }
}

pub(crate) fn git_push(repo: &Path, force_with_lease: bool) -> Result<String, String> {
    let has_upstream = git_exec(repo, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])
        .map(|r| r.status.success())
        .unwrap_or(false);
    if has_upstream {
        if force_with_lease {
            git(repo, &["push", "--force-with-lease"])
        } else {
            git(repo, &["push"])
        }
    } else {
        let branch = git(repo, &["rev-parse", "--abbrev-ref", "HEAD"])?.trim().to_string();
        validate_branch(&branch)?;
        if force_with_lease {
            git(repo, &["push", "--force-with-lease", "-u", "origin", &branch])
        } else {
            git(repo, &["push", "-u", "origin", &branch])
        }
    }
}

fn resolve_both_markers(content: &str) -> String {
    let mut out = String::with_capacity(content.len());
    let mut state = 0u8; // 0 = normal, 1 = ours, 2 = theirs
    for line in content.split_inclusive('\n') {
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.starts_with("<<<<<<<") {
            state = 1;
        } else if trimmed.starts_with("=======") && state == 1 {
            state = 2;
        } else if trimmed.starts_with(">>>>>>>") && state != 0 {
            state = 0;
        } else {
            out.push_str(line);
        }
    }
    out
}

pub(crate) fn git_resolve_conflict(
    repo: &Path,
    file_path: &str,
    strategy: &str,
) -> Result<(), String> {
    validate_rel_path(file_path)?;
    match strategy {
        "ours" => {
            git(repo, &["checkout", "--ours", "--", file_path])?;
            git(repo, &["add", "--", file_path])?;
        }
        "theirs" => {
            git(repo, &["checkout", "--theirs", "--", file_path])?;
            git(repo, &["add", "--", file_path])?;
        }
        "both" => {
            let full = repo.join(file_path);
            let content =
                std::fs::read_to_string(&full).map_err(|e| format!("Cannot read conflict file: {e}"))?;
            let resolved = resolve_both_markers(&content);
            std::fs::write(&full, resolved)
                .map_err(|e| format!("Cannot write resolved file: {e}"))?;
            git(repo, &["add", "--", file_path])?;
        }
        _ => return Err(format!("Unknown conflict resolution strategy: {strategy}")),
    }
    Ok(())
}

pub(crate) fn git_abort_operation(repo: &Path) -> Result<(), String> {
    match detect_in_progress(repo).as_deref() {
        Some("merge") => {
            git(repo, &["merge", "--abort"])?;
        }
        Some("rebase") => {
            git(repo, &["rebase", "--abort"])?;
        }
        Some("cherry-pick") => {
            git(repo, &["cherry-pick", "--abort"])?;
        }
        Some("revert") => {
            git(repo, &["revert", "--abort"])?;
        }
        _ => return Err("No merge, rebase, cherry-pick, or revert in progress".into()),
    }
    Ok(())
}

pub(crate) fn git_continue_operation(repo: &Path) -> Result<(), String> {
    match detect_in_progress(repo).as_deref() {
        Some("merge") => {
            git(repo, &["commit", "--no-edit"])?;
        }
        Some("rebase") => {
            git(repo, &["rebase", "--continue"])?;
        }
        Some("cherry-pick") => {
            git(repo, &["cherry-pick", "--continue"])?;
        }
        Some("revert") => {
            git(repo, &["revert", "--continue"])?;
        }
        _ => return Err("No merge, rebase, cherry-pick, or revert in progress".into()),
    }
    Ok(())
}

pub(crate) fn git_log_graph(
    repo: &Path,
    all_branches: bool,
    limit: usize,
) -> Result<Vec<GitGraphCommit>, String> {
    let wt_map = worktree_branch_map(repo);
    let max_count = limit.clamp(1, 200).to_string();
    let mut args = vec![
        "log",
        "--graph",
        "--topo-order",
        "--decorate=short",
        "--max-count",
        &max_count,
        "--format=\x1e%H\x1f%h\x1f%s\x1f%an\x1f%ar\x1f%D",
    ];
    if all_branches {
        args.push("--branches");
        args.push("--tags");
    }
    let out = match git_exec(repo, &args) {
        Ok(res) if res.status.success() => res.stdout,
        Ok(res) if res.stderr.contains("does not have any commits yet") => return Ok(Vec::new()),
        Ok(res) => return Err(format!("Git log failed: {}", res.stderr.trim())),
        Err(e) => return Err(e),
    };

    let mut commits = Vec::new();
    for line in out.lines() {
        if let Some((graph, data)) = line.split_once('\x1e') {
            let fields: Vec<&str> = data.split('\x1f').collect();
            if fields.len() >= 6 {
                let refs: Vec<String> = fields[5]
                    .split(',')
                    .map(|r| r.trim())
                    .filter(|r| !r.is_empty())
                    .map(|r| r.to_string())
                    .collect();
                let mut worktrees = Vec::new();
                for r in &refs {
                    let bname = r.strip_prefix("HEAD -> ").unwrap_or(r);
                    if let Some(paths) = wt_map.get(bname) {
                        for p in paths {
                            if let Some(name) = Path::new(p).file_name().and_then(|n| n.to_str()) {
                                worktrees.push(name.to_string());
                            }
                        }
                    }
                }
                commits.push(GitGraphCommit {
                    graph: graph.to_string(),
                    hash: fields[0].to_string(),
                    short_hash: fields[1].to_string(),
                    subject: fields[2].to_string(),
                    author: fields[3].to_string(),
                    relative_time: fields[4].to_string(),
                    refs,
                    worktrees,
                });
            }
        } else if !line.trim().is_empty() {
            commits.push(GitGraphCommit {
                graph: line.to_string(),
                hash: String::new(),
                short_hash: String::new(),
                subject: String::new(),
                author: String::new(),
                relative_time: String::new(),
                refs: Vec::new(),
                worktrees: Vec::new(),
            });
        }
    }
    Ok(commits)
}

pub(crate) fn git_commit_detail(repo: &Path, hash: &str) -> Result<GitCommitDetail, String> {
    validate_commit_hash(hash)?;
    let meta = git(
        repo,
        &["show", "-s", "--format=%H\x1f%h\x1f%s\x1f%b\x1f%an\x1f%ar", hash],
    )?;
    let fields: Vec<&str> = meta.trim_end_matches('\n').split('\x1f').collect();
    if fields.len() < 6 {
        return Err("Invalid commit metadata".into());
    }
    let files_out = git(
        repo,
        &["-c", "core.quotepath=false", "diff-tree", "--no-commit-id", "--name-status", "-r", hash],
    )?;
    let mut files = Vec::new();
    for line in files_out.lines() {
        if let Some((status, path)) = line.split_once('\t') {
            files.push(GitCommitFile {
                status: status.trim().to_string(),
                path: path.trim().to_string(),
            });
        }
    }
    Ok(GitCommitDetail {
        hash: fields[0].to_string(),
        short_hash: fields[1].to_string(),
        subject: fields[2].to_string(),
        body: fields[3].trim().to_string(),
        author: fields[4].to_string(),
        relative_time: fields[5].to_string(),
        files,
    })
}

pub(crate) fn git_commit_file_diff(
    repo: &Path,
    hash: &str,
    file_path: &str,
) -> Result<String, String> {
    validate_commit_hash(hash)?;
    validate_rel_path(file_path)?;
    git(
        repo,
        &["-c", "core.quotepath=false", "show", "--no-color", "--format=", hash, "--", file_path],
    )
}

// --- Tauri Commands ---

#[tauri::command]
pub async fn git_status_command(repo_path: String) -> Result<GitStatusResult, String> {
    tokio::task::spawn_blocking(move || git_status(Path::new(&repo_path)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_file_diff_command(
    repo_path: String,
    file_path: String,
    staged: bool,
    untracked: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git_file_diff(Path::new(&repo_path), &file_path, staged, untracked)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_stage_file_command(repo_path: String, file_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || git_stage_file(Path::new(&repo_path), &file_path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_unstage_file_command(repo_path: String, file_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || git_unstage_file(Path::new(&repo_path), &file_path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_stage_all_command(repo_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || git_stage_all(Path::new(&repo_path)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_unstage_all_command(repo_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || git_unstage_all(Path::new(&repo_path)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_apply_hunk_command(
    repo_path: String,
    patch: String,
    cached: bool,
    reverse: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git_apply_hunk(Path::new(&repo_path), &patch, cached, reverse)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_discard_file_command(
    repo_path: String,
    file_path: String,
    untracked: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || git_discard_file(Path::new(&repo_path), &file_path, untracked))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_discard_all_command(repo_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || git_discard_all(Path::new(&repo_path)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_commit_command(
    repo_path: String,
    summary: String,
    description: String,
    amend: bool,
    no_verify: bool,
    signoff: bool,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git_commit(
            Path::new(&repo_path),
            &summary,
            &description,
            amend,
            no_verify,
            signoff,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_undo_last_commit_command(repo_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || git_undo_last_commit(Path::new(&repo_path)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_list_branches_command(repo_path: String) -> Result<Vec<GitBranchInfo>, String> {
    tokio::task::spawn_blocking(move || git_list_branches(Path::new(&repo_path)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_checkout_branch_command(
    repo_path: String,
    branch: String,
    stash_first: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git_checkout_branch(Path::new(&repo_path), &branch, stash_first)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_create_branch_command(
    repo_path: String,
    branch: String,
    start_point: Option<String>,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git_create_branch(Path::new(&repo_path), &branch, start_point.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_fetch_command(repo_path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git_fetch(Path::new(&repo_path)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_pull_command(repo_path: String, rebase: bool) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git_pull(Path::new(&repo_path), rebase))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_push_command(repo_path: String, force_with_lease: bool) -> Result<String, String> {
    tokio::task::spawn_blocking(move || git_push(Path::new(&repo_path), force_with_lease))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_resolve_conflict_command(
    repo_path: String,
    file_path: String,
    strategy: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        git_resolve_conflict(Path::new(&repo_path), &file_path, &strategy)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_abort_operation_command(repo_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || git_abort_operation(Path::new(&repo_path)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_continue_operation_command(repo_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || git_continue_operation(Path::new(&repo_path)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_log_graph_command(
    repo_path: String,
    all_branches: bool,
    limit: usize,
) -> Result<Vec<GitGraphCommit>, String> {
    tokio::task::spawn_blocking(move || git_log_graph(Path::new(&repo_path), all_branches, limit))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_commit_detail_command(
    repo_path: String,
    hash: String,
) -> Result<GitCommitDetail, String> {
    tokio::task::spawn_blocking(move || git_commit_detail(Path::new(&repo_path), &hash))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_commit_file_diff_command(
    repo_path: String,
    hash: String,
    file_path: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        git_commit_file_diff(Path::new(&repo_path), &hash, &file_path)
    })
    .await
    .map_err(|e| e.to_string())?
}
