// @adr ADR-0060.D1
// @adr ADR-0060.D3
// @adr ADR-0067.D3
use serde::Serialize;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const ENTRY_LIMIT: usize = 5_000;
const PREVIEW_LIMIT: u64 = 256 * 1024;

/// @adr ADR-0060.D1
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DirEntryInfo {
    pub name: String,
    /// "dir", "file" or "link". Links are listed and never followed.
    pub kind: String,
    pub size: u64,
    pub ignored: bool,
}

/// @adr ADR-0060.D1
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DirListing {
    pub entries: Vec<DirEntryInfo>,
    /// Entries beyond the per-directory cap that were not returned.
    pub hidden_count: usize,
}

/// @adr ADR-0060.D1
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FilePreview {
    pub size: u64,
    /// True when the file is not text; `content` is then empty.
    pub binary: bool,
    pub truncated: bool,
    pub content: String,
}

/// Resolve `rel` under `root`, rejecting absolute paths, `..`, and anything whose
/// canonical form leaves the canonical root (including through symlinks).
/// @adr ADR-0060.D3
pub(super) fn resolve_inside(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let root = root.canonicalize().map_err(|e| format!("cannot canonicalize root: {e}"))?;
    let rel_path = Path::new(rel);
    if rel.contains('\0') { return Err("invalid path".into()); }
    for part in rel_path.components() {
        match part {
            Component::Normal(_) | Component::CurDir => {}
            _ => return Err("path must be relative and stay inside the project".into()),
        }
    }
    let joined = root.join(rel_path);
    let canonical = joined.canonicalize().map_err(|e| format!("cannot open path: {e}"))?;
    if !canonical.starts_with(&root) { return Err("path escapes the project root".into()); }
    Ok(canonical)
}

// Names under `dir` that git ignores. Not a repository, or git unavailable: nothing is ignored.
fn ignored_names(dir: &Path, names: &[String]) -> std::collections::HashSet<String> {
    let mut ignored = std::collections::HashSet::new();
    if names.is_empty() { return ignored; }
    let Ok(mut child) = Command::new("git").current_dir(dir)
        .args(["check-ignore", "-z", "--stdin"])
        .env("GIT_OPTIONAL_LOCKS", "0").env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn() else { return ignored };
    let Some(mut stdin) = child.stdin.take() else { let _ = child.kill(); return ignored };
    let Some(mut stdout) = child.stdout.take() else { let _ = child.kill(); return ignored };
    let input: Vec<u8> = names.iter().flat_map(|n| n.bytes().chain(std::iter::once(0))).collect();
    let writer = std::thread::spawn(move || { let _ = stdin.write_all(&input); });
    let reader = std::thread::spawn(move || { let mut out = Vec::new(); let _ = stdout.read_to_end(&mut out); out });
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(5)),
            _ => { let _ = child.kill(); let _ = child.wait(); break; }
        }
    }
    let _ = writer.join();
    if let Ok(out) = reader.join() {
        for item in out.split(|b| *b == 0).filter(|s| !s.is_empty()) {
            ignored.insert(String::from_utf8_lossy(item).into_owned());
        }
    }
    ignored
}

/// One directory level, folders first, `.git` hidden, ignored entries marked.
/// @adr ADR-0060.D1
pub(super) fn list_dir_at(root: &Path, rel: &str, show_ignored: bool) -> Result<DirListing, String> {
    let dir = resolve_inside(root, rel)?;
    if !dir.is_dir() { return Err("not a directory".into()); }
    let mut entries = Vec::new();
    for item in std::fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let item = item.map_err(|e| e.to_string())?;
        let name = item.file_name().to_string_lossy().into_owned();
        if name == ".git" { continue; }
        let meta = std::fs::symlink_metadata(item.path()).map_err(|e| e.to_string())?;
        let kind = if meta.file_type().is_symlink() { "link" } else if meta.is_dir() { "dir" } else { "file" };
        entries.push(DirEntryInfo { name, kind: kind.into(), size: if kind == "file" { meta.len() } else { 0 }, ignored: false });
    }
    let names: Vec<String> = entries.iter().map(|e| e.name.clone()).collect();
    let ignored = ignored_names(&dir, &names);
    for entry in &mut entries { entry.ignored = ignored.contains(&entry.name); }
    if !show_ignored { entries.retain(|e| !e.ignored); }
    entries.sort_by(|a, b| (a.kind != "dir").cmp(&(b.kind != "dir")).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())).then_with(|| a.name.cmp(&b.name)));
    let hidden_count = entries.len().saturating_sub(ENTRY_LIMIT);
    entries.truncate(ENTRY_LIMIT);
    Ok(DirListing { entries, hidden_count })
}

/// Read-only text preview, capped at 256 KiB. Binary files report size only.
/// @adr ADR-0060.D1
pub(super) fn read_preview_at(root: &Path, rel: &str) -> Result<FilePreview, String> {
    let path = resolve_inside(root, rel)?;
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags((rustix::fs::OFlags::NONBLOCK).bits() as i32);
    }
    let file = options.open(&path).map_err(|e| e.to_string())?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() { return Err("not a regular file".into()); }
    let size = meta.len();
    let mut bytes = Vec::new();
    file.take(PREVIEW_LIMIT + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    let truncated = bytes.len() as u64 > PREVIEW_LIMIT;
    bytes.truncate(PREVIEW_LIMIT as usize);
    if bytes.contains(&0) { return Ok(FilePreview { size, binary: true, truncated: false, content: String::new() }); }
    if truncated {
        // Do not split a multi-byte character at the cut.
        while !bytes.is_empty() && std::str::from_utf8(&bytes).is_err() && bytes.len() as u64 + 4 > PREVIEW_LIMIT { bytes.pop(); }
    }
    Ok(FilePreview { size, binary: false, truncated, content: String::from_utf8_lossy(&bytes).into_owned() })
}

const SEARCH_CANDIDATE_LIMIT: usize = 50_000;

// Tracked plus untracked non-ignored files, or None when this is not a repository or git is unavailable.
fn git_listed_files(root: &Path) -> Option<Vec<String>> {
    let mut child = Command::new("git").current_dir(root)
        .args(["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
        .env("GIT_OPTIONAL_LOCKS", "0").env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || { let mut out = Vec::new(); let _ = stdout.read_to_end(&mut out); out });
    let deadline = Instant::now() + Duration::from_secs(5);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(5)),
            _ => { let _ = child.kill(); let _ = child.wait(); let _ = reader.join(); return None; }
        }
    };
    let out = reader.join().ok()?;
    if !status.success() { return None; }
    Some(out.split(|b| *b == 0).filter(|s| !s.is_empty()).take(SEARCH_CANDIDATE_LIMIT).map(|s| String::from_utf8_lossy(s).into_owned()).collect())
}

// Outside a repository: a bounded walk that never follows links and skips the usual heavy folders.
fn walked_files(root: &Path) -> Vec<String> {
    let mut found = Vec::new();
    let mut pending = vec![(root.to_path_buf(), String::new())];
    while let Some((dir, prefix)) = pending.pop() {
        let Ok(read) = std::fs::read_dir(&dir) else { continue };
        for item in read.flatten() {
            if found.len() >= SEARCH_CANDIDATE_LIMIT { return found; }
            let name = item.file_name().to_string_lossy().into_owned();
            let Ok(meta) = std::fs::symlink_metadata(item.path()) else { continue };
            let rel = if prefix.is_empty() { name.clone() } else { format!("{prefix}/{name}") };
            if meta.is_dir() {
                if !matches!(name.as_str(), ".git" | "node_modules" | "target") { pending.push((item.path(), rel)); }
            } else if meta.is_file() { found.push(rel); }
        }
    }
    found
}

/// Files under `root` whose path contains `query` (case-insensitive), best matches first, at most `limit`.
/// Ranking: file-name prefix, then file-name substring, then path substring.
/// @adr ADR-0067.D3
pub(super) fn search_files_at(root: &Path, query: &str, limit: usize) -> Result<Vec<String>, String> {
    let root = resolve_inside(root, "")?;
    let needle = query.trim().to_lowercase();
    let candidates = git_listed_files(&root).unwrap_or_else(|| walked_files(&root));
    let mut ranked: Vec<(u8, String)> = candidates.into_iter().filter_map(|path| {
        let lower = path.to_lowercase();
        let name = lower.rsplit('/').next().unwrap_or(&lower);
        let rank = if needle.is_empty() || name.starts_with(&needle) { 0 } else if name.contains(&needle) { 1 } else if lower.contains(&needle) { 2 } else { return None };
        Some((rank, path))
    }).collect();
    ranked.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.len().cmp(&b.1.len())).then_with(|| a.1.cmp(&b.1)));
    ranked.truncate(limit.min(50));
    Ok(ranked.into_iter().map(|(_, path)| path).collect())
}
