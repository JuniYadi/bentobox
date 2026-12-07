// @adr ADR-0065.D1
// @adr ADR-0065.D2
use super::{git, git_output, resolve_commit, validate_branch};
use serde::Serialize;
use std::path::Path;

/// The base a new task worktree branches from, and what the main checkout leaves out.
/// @adr ADR-0065.D1
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SourceBase {
    pub reference: String,
    pub commit: String,
    pub fetched: bool,
    pub dirty_files: usize,
    pub warning: Option<String>,
}

/// Count tracked and untracked paths with uncommitted changes in the checkout.
/// @adr ADR-0065.D2
pub(crate) fn dirty_count(repo: &Path) -> Result<usize, String> {
    Ok(git(repo, &["status", "--porcelain", "--untracked-files=normal"])?.lines().filter(|line| !line.trim().is_empty()).count())
}

fn default_remote_head(repo: &Path) -> Option<String> {
    let out = git_output(repo, &["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], true).ok()??;
    let name = out.trim();
    (!name.is_empty()).then(|| name.to_owned())
}

/// Resolve the worktree base: configured source, `origin/main`, the remote default branch, then `HEAD`.
/// A failed fetch falls back to the local ref and is reported as a warning, never an error.
/// @adr ADR-0065.D1
pub(crate) fn resolve_source(repo: &Path, configured: Option<&str>, fetch: bool) -> Result<SourceBase, String> {
    let configured = configured.map(str::trim).filter(|value| !value.is_empty());
    if let Some(value) = configured { validate_branch(value)?; }
    let mut warnings: Vec<String> = Vec::new();
    let mut fetched = false;
    if fetch && git_output(repo, &["remote", "get-url", "origin"], true).ok().flatten().is_some() {
        match git(repo, &["fetch", "--quiet", "origin"]) {
            Ok(_) => fetched = true,
            Err(error) => warnings.push(format!("Could not fetch origin ({error}); using the local copy")),
        }
    }
    let mut candidates: Vec<String> = Vec::new();
    if let Some(value) = configured { candidates.push(value.to_owned()); }
    candidates.push("origin/main".into());
    if let Some(head) = default_remote_head(repo) { candidates.push(head); }
    candidates.push("HEAD".into());
    for candidate in &candidates {
        if let Ok(commit) = resolve_commit(repo, candidate) {
            if let Some(value) = configured { if candidate != value { warnings.insert(0, format!("Source branch {value} was not found; used {candidate}")); } }
            let dirty_files = dirty_count(repo).unwrap_or(0);
            return Ok(SourceBase { reference: candidate.clone(), commit, fetched, dirty_files, warning: (!warnings.is_empty()).then(|| warnings.join(". ")) });
        }
    }
    Err("No usable source branch: the repository has no commits".into())
}

#[cfg(test)]
#[path = "source_test.rs"]
mod tests;
