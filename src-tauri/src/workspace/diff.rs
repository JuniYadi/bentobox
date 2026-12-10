// @adr ADR-0038.D2
use super::{validate_branch, WorktreeDiffSummary};
use std::io::Read;
use std::path::Path;
use std::process::Stdio;
use std::time::{Duration, Instant};

const DIFF_OUTPUT_LIMIT: usize = 512 * 1024;
const DIFF_PATH_LIMIT: usize = 256 * 1024;
const UNTRACKED_FILE_LIMIT: u64 = 32 * 1024;
const UNTRACKED_COUNT_LIMIT: usize = 256;

// Drain both pipes after the storage limit so Git cannot block on a full pipe.
fn diff_git(worktree: &Path, args: &[&str], limit: usize) -> Result<(Vec<u8>, bool), String> {
    fn drain(mut pipe: impl Read, limit: usize) -> std::io::Result<(Vec<u8>, bool)> {
        let mut result = Vec::new();
        let mut truncated = false;
        let mut buf = [0; 8192];
        loop {
            let n = pipe.read(&mut buf)?;
            if n == 0 { break; }
            let keep = n.min(limit.saturating_sub(result.len()));
            result.extend_from_slice(&buf[..keep]);
            truncated |= keep < n;
        }
        Ok((result, truncated))
    }
    let mut child = crate::background_command("git").current_dir(worktree)
        .args(["-c", "core.quotepath=false", "-c", "color.ui=false"]).args(args)
        .env("GIT_OPTIONAL_LOCKS", "0").env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn().map_err(|e| format!("Could not start git: {e}"))?;
    let stdout = child.stdout.take().ok_or("Could not capture git output")?;
    let stderr = child.stderr.take().ok_or("Could not capture git errors")?;
    let out = std::thread::spawn(move || drain(stdout, limit));
    let err = std::thread::spawn(move || drain(stderr, 8192));
    let deadline = Instant::now() + Duration::from_secs(5);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            Ok(None) => { let _ = child.kill(); let _ = child.wait(); return Err("Git diff timed out".into()); }
            Err(e) => { let _ = child.kill(); let _ = child.wait(); return Err(format!("Could not wait for git: {e}")); }
        }
    };
    let (output, truncated) = out.join().map_err(|_| "Could not read git output")?.map_err(|e| e.to_string())?;
    let (errors, _) = err.join().map_err(|_| "Could not read git errors")?.map_err(|e| e.to_string())?;
    if !status.success() { return Err(format!("Git command failed: {}", String::from_utf8_lossy(&errors).trim())); }
    Ok((output, truncated))
}

#[cfg(unix)]
fn git_path(bytes: &[u8]) -> Result<&std::ffi::OsStr, String> {
    use std::os::unix::ffi::OsStrExt;
    Ok(std::ffi::OsStr::from_bytes(bytes))
}

#[cfg(not(unix))]
fn git_path(bytes: &[u8]) -> Result<&std::ffi::OsStr, String> {
    std::str::from_utf8(bytes).map(std::ffi::OsStr::new).map_err(|_| "Filename is not UTF-8".into())
}

pub(super) fn worktree_diff_at(worktree: &Path, base_branch: &str) -> Result<WorktreeDiffSummary, String> {
    validate_branch(base_branch)?;
    let (base, _) = diff_git(worktree, &["merge-base", base_branch, "HEAD"], 256)?;
    let base = std::str::from_utf8(&base).map_err(|_| "Invalid Git merge base")?.trim();
    let (stats, stats_truncated) = diff_git(worktree, &["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--numstat", "-z", base, "--"], DIFF_PATH_LIMIT)?;
    let (patch, patch_truncated) = diff_git(worktree, &["diff", "--no-ext-diff", "--no-textconv", "--no-renames", base, "--"], DIFF_OUTPUT_LIMIT)?;
    let mut files = std::collections::HashSet::<Vec<u8>>::new();
    let mut additions = 0;
    let mut deletions = 0;
    let mut incomplete = stats_truncated || patch_truncated;
    let mut diff = String::from_utf8_lossy(&patch).into_owned();
    if std::str::from_utf8(&patch).is_err() { diff.push_str("\n[Tracked diff contains non-UTF-8 bytes; displayed with replacement characters.]\n"); incomplete = true; }
    if patch_truncated { diff.push_str("\n[Tracked diff truncated at 512 KiB.]\n"); }
    if stats_truncated { diff.push_str("\n[Tracked file totals truncated; counts are partial.]\n"); }
    let stats_end = if stats_truncated { stats.iter().rposition(|b| *b == 0).map_or(0, |n| n + 1) } else { stats.len() };
    for record in stats[..stats_end].split(|b| *b == 0).filter(|record| !record.is_empty()) {
        let mut fields = record.splitn(3, |b| *b == b'\t');
        let added = fields.next().ok_or("Invalid Git numstat output")?;
        let deleted = fields.next().ok_or("Invalid Git numstat output")?;
        let path = fields.next().ok_or("Invalid Git numstat output")?;
        files.insert(path.to_vec());
        if added == b"-" || deleted == b"-" { incomplete = true; }
        if added != b"-" { additions += std::str::from_utf8(added).map_err(|_| "Invalid Git numstat")?.parse::<usize>().map_err(|_| "Invalid Git numstat additions")?; }
        if deleted != b"-" { deletions += std::str::from_utf8(deleted).map_err(|_| "Invalid Git numstat")?.parse::<usize>().map_err(|_| "Invalid Git numstat deletions")?; }
    }
    let (untracked, paths_truncated) = diff_git(worktree, &["ls-files", "--others", "--exclude-standard", "-z"], DIFF_PATH_LIMIT)?;
    if paths_truncated { diff.push_str("\n[Untracked file list truncated; counts are partial.]\n"); incomplete = true; }
    let paths_end = if paths_truncated { untracked.iter().rposition(|b| *b == 0).map_or(0, |n| n + 1) } else { untracked.len() };
    let deadline = Instant::now() + Duration::from_secs(3);
    for (index, path) in untracked[..paths_end].split(|b| *b == 0).filter(|path| !path.is_empty()).enumerate() {
        if index >= UNTRACKED_COUNT_LIMIT || diff.len() >= DIFF_OUTPUT_LIMIT || Instant::now() >= deadline {
            diff.push_str("\n[Additional untracked files omitted; counts are partial.]\n"); incomplete = true; break;
        }
        files.insert(path.to_vec());
        let name = String::from_utf8_lossy(path);
        diff.push_str(&format!("\nUntracked file: {name:?}\n"));
        if std::str::from_utf8(path).is_err() { diff.push_str("[Filename contains non-UTF-8 bytes.]\n"); incomplete = true; }
        let mut read = || -> Result<(), String> {
            let full_path = worktree.join(git_path(path)?);
            let metadata = std::fs::symlink_metadata(&full_path).map_err(|e| e.to_string())?;
            if metadata.file_type().is_symlink() {
                let target = std::fs::read_link(&full_path).map_err(|e| e.to_string())?;
                diff.push_str(&format!("Symlink to {:?}\n", target));
                additions += 1;
                return Ok(());
            }
            if !metadata.is_file() { return Err("not a regular file or symlink".into()); }
            let mut bytes = Vec::new();
            let mut options = std::fs::OpenOptions::new();
            options.read(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.custom_flags((rustix::fs::OFlags::NOFOLLOW | rustix::fs::OFlags::NONBLOCK).bits() as i32);
            }
            let file = options.open(&full_path).map_err(|e| e.to_string())?;
            if !file.metadata().map_err(|e| e.to_string())?.is_file() { return Err("file changed while opening".into()); }
            if metadata.len() > UNTRACKED_FILE_LIMIT {
                file.take(8192).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
                let kind = if bytes.contains(&0) { "Binary file" } else { "File" };
                diff.push_str(&format!("[{kind}: {} bytes; content omitted (32 KiB limit).]\n", metadata.len()));
                incomplete = true;
                return Ok(());
            }
            file.take(UNTRACKED_FILE_LIMIT + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
            if bytes.len() as u64 > UNTRACKED_FILE_LIMIT { diff.push_str("[File grew beyond 32 KiB; content omitted.]\n"); incomplete = true; return Ok(()); }
            if bytes.contains(&0) { diff.push_str(&format!("[Binary file: {} bytes; content omitted.]\n", bytes.len())); incomplete = true; return Ok(()); }
            if std::str::from_utf8(&bytes).is_err() { diff.push_str("[Content contains non-UTF-8 bytes; displayed with replacement characters.]\n"); incomplete = true; }
            additions += bytes.iter().filter(|b| **b == b'\n').count() + usize::from(!bytes.is_empty() && !bytes.ends_with(b"\n"));
            for line in String::from_utf8_lossy(&bytes).split_inclusive('\n') { diff.push('+'); diff.push_str(line); }
            if !bytes.is_empty() && !bytes.ends_with(b"\n") { diff.push_str("\n\\ No newline at end of file\n"); }
            Ok(())
        };
        if let Err(error) = read() { diff.push_str(&format!("[Could not read untracked file: {error}]\n")); incomplete = true; }
    }
    // A staged change can be cancelled by an unstaged one, leaving no net patch.
    if diff.is_empty() {
        let (status, truncated) = diff_git(worktree, &["status", "--porcelain=v1", "-z", "--untracked-files=no"], 1024)?;
        if !status.is_empty() || truncated { diff.push_str("[Staged or unstaged changes have no net difference against the base.]\n"); }
    }
    Ok(WorktreeDiffSummary { files_changed: files.len(), additions, deletions, diff, incomplete })
}
