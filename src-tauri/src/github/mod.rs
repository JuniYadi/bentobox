// @adr ADR-0008.D1
// @adr ADR-0026.D1
// @adr ADR-0036.D1
// @adr ADR-0036.D2
// @adr ADR-0036.D3
// @adr ADR-0036.D4
// @adr ADR-0027.D4
// @adr ADR-0041.D2
// @adr ADR-0043.D1
// @adr ADR-0043.D2
use crate::db::Store;
use tauri::State;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

fn read_bounded(mut reader: impl Read) -> Result<Vec<u8>, String> {
    const LIMIT: usize = 8 * 1024 * 1024;
    let mut data = Vec::new();
    let mut buffer = [0_u8; 8192];
    let mut oversized = false;
    loop {
        let count = reader.read(&mut buffer).map_err(|e| e.to_string())?;
        if count == 0 { break; }
        let remaining = LIMIT.saturating_sub(data.len());
        data.extend_from_slice(&buffer[..count.min(remaining)]);
        oversized |= count > remaining;
    }
    if oversized { Err("GitHub CLI output exceeded the 8 MiB limit".into()) } else { Ok(data) }
}

fn run_bounded(command: &mut Command, timeout: Duration) -> Result<Output, String> {
    let mut child = command.env("GH_PROMPT_DISABLED", "1").stdin(Stdio::null())
        .stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    let stdout = child.stdout.take().ok_or("missing stdout")?;
    let stderr = child.stderr.take().ok_or("missing stderr")?;
    let (sender, receiver) = std::sync::mpsc::sync_channel(2);
    let out_sender = sender.clone();
    std::thread::spawn(move || { let _ = out_sender.send((true, read_bounded(stdout))); });
    std::thread::spawn(move || { let _ = sender.send((false, read_bounded(stderr))); });
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut stdout = None;
                let mut stderr = None;
                for _ in 0..2 {
                    let (is_stdout, result) = receiver.recv_timeout(deadline.saturating_duration_since(Instant::now())).map_err(|_| "GitHub CLI timed out")?;
                    let data = result?;
                    if is_stdout { stdout = Some(data); } else { stderr = Some(data); }
                }
                return Ok(Output { status, stdout: stdout.unwrap_or_default(), stderr: stderr.unwrap_or_default() });
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            result => { let _ = child.kill(); let _ = child.wait(); return Err(match result { Err(e) => e.to_string(), _ => "GitHub CLI timed out".into() }); }
        }
    }
}

const GH_TIMEOUT: Duration = Duration::from_secs(5);
/// Reads of GitHub data (lists, details, repository name) cross the network; closed lists routinely take 3-10s.
const GH_READ_TIMEOUT: Duration = Duration::from_secs(20);
const GH_MUTATION_TIMEOUT: Duration = Duration::from_secs(120);

#[tauri::command]
pub async fn gh_check_status() -> Result<GhStatus, String> {
    tauri::async_runtime::spawn_blocking(check_status).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn gh_list_issues(store: State<'_, Store>, project_path: Option<String>, query: Option<String>, state: Option<String>, assigned: Option<bool>) -> Result<serde_json::Value, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || list_items(&list_defaults(&store)?, "issue", project_path, query, state, assigned)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn gh_list_prs(store: State<'_, Store>, project_path: Option<String>, query: Option<String>, state: Option<String>, assigned: Option<bool>) -> Result<serde_json::Value, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || list_items(&list_defaults(&store)?, "pr", project_path, query, state, assigned)).await.map_err(|e| e.to_string())?
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct GhStatus {
    pub installed: bool,
    pub authenticated: bool,
    pub username: Option<String>,
    pub message: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct GhIssue {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub url: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct GhPullRequest {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub url: String,
    #[serde(rename = "headRefName")]
    pub head_ref_name: Option<String>,
}

fn check_status() -> Result<GhStatus, String> {
    let check_cmd = run_bounded(Command::new("gh").arg("--version"), GH_TIMEOUT);
    let _version_output = match check_cmd {
        Ok(out) if out.status.success() => out,
        Ok(_) => {
            return Ok(GhStatus {
                installed: true,
                authenticated: false,
                username: None,
                message: "GitHub CLI returned non-zero when checking version.".into(),
            });
        }
        Err(e) if e.contains("timed out") => return Err(e),
        Err(e) if e.contains("os error 2") || e.to_lowercase().contains("not found") || e.to_lowercase().contains("no such file") => {
            return Ok(GhStatus {
                installed: false,
                authenticated: false,
                username: None,
                message: "GitHub CLI (`gh`) is not installed or not in PATH.".into(),
            });
        }
        Err(e) => return Err(e),
    };

    let auth_cmd = run_bounded(Command::new("gh").args(["auth", "status", "--hostname", "github.com"]), GH_TIMEOUT);

    match auth_cmd {
        Ok(out) => {
            let combined = format!(
                "{}\n{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
            if out.status.success() || combined.contains("Logged in to github.com") {
                let user = combined
                    .lines()
                    .find(|l| l.contains("account "))
                    .and_then(|l| l.split("account ").nth(1))
                    .and_then(|s| s.split_whitespace().next())
                    .map(|s| s.to_string());

                Ok(GhStatus {
                    installed: true,
                    authenticated: true,
                    username: user,
                    message: "GitHub CLI is authenticated.".into(),
                })
            } else {
                Ok(GhStatus {
                    installed: true,
                    authenticated: false,
                    username: None,
                    message: "GitHub CLI is installed but not authenticated. Run `gh auth login`."
                        .into(),
                })
            }
        }
        Err(e) if e.contains("timed out") => Err(e),
        Err(e) => Ok(GhStatus {
            installed: true,
            authenticated: false,
            username: None,
            message: format!("Failed to check gh auth status: {}", e),
        }),
    }
}

fn execute_gh(path: Option<&str>, args: &[String]) -> Result<Vec<u8>, String> {
    execute_gh_with_timeout(path, args, GH_READ_TIMEOUT)
}

/// Saved GitHub list preferences (Settings, GitHub). The repository applies as `--repo` only when the caller gave no project path; state and assignee apply when the caller sends none.
struct ListDefaults { repository: Option<String>, state: Option<String>, assigned: bool }

fn list_defaults(store: &Store) -> Result<ListDefaults, String> {
    Ok(ListDefaults {
        repository: store.setting_value("github.default_repository")?.and_then(|value| match value { serde_json::Value::String(value) if !value.is_empty() => Some(value), _ => None }),
        state: store.setting_value("github.default_state")?.and_then(|value| match value { serde_json::Value::String(value) => Some(value), _ => None }),
        assigned: store.setting_value("github.assigned_to_me")?.and_then(|value| value.as_bool()).unwrap_or(false),
    })
}

fn execute_gh_with_timeout(path: Option<&str>, args: &[String], timeout: Duration) -> Result<Vec<u8>, String> {
    let mut command = Command::new("gh");
    command.args(args);
    if let Some(path) = path { command.current_dir(path); }
    let output = run_bounded(&mut command, timeout)?;
    if !output.status.success() { return Err(String::from_utf8_lossy(&output.stderr).trim().to_string()); }
    Ok(output.stdout)
}

fn list_args(defaults: &ListDefaults, kind: &str, has_project: bool, query: Option<String>, state: Option<String>, assigned: Option<bool>) -> Vec<String> {
    let fields = if kind == "pr" { "number,title,state,url,author,createdAt,comments,headRefName,isDraft,statusCheckRollup" } else { "number,title,state,url,author,createdAt,comments" };
    let state = state.or_else(|| defaults.state.clone()).unwrap_or_else(|| "open".into());
    let mut args: Vec<String> = [kind, "list", "--limit", "100", "--json", fields, "--jq", "map(.comments |= length)", "--state", state.as_str()].iter().map(|s| s.to_string()).collect();
    // The saved repository is a fallback for lists with no project; a project's own repository is never overridden.
    if let Some(repository) = defaults.repository.as_deref().filter(|_| !has_project) { args.extend(["--repo".into(), repository.into()]); }
    if let Some(q) = query.filter(|q| !q.trim().is_empty()) { args.extend(["--search".into(), q]); }
    if assigned.unwrap_or(defaults.assigned) { args.extend(["--assignee".into(), "@me".into()]); }
    args
}

fn list_items(defaults: &ListDefaults, kind: &str, path: Option<String>, query: Option<String>, state: Option<String>, assigned: Option<bool>) -> Result<serde_json::Value, String> {
    let args = list_args(defaults, kind, path.as_deref().is_some_and(|path| !path.is_empty()), query, state, assigned);
    let output = execute_gh(path.as_deref(), &args)?;
    serde_json::from_slice(&output).map_err(|e| format!("Failed to parse GitHub list: {e}"))
}

#[tauri::command]
pub async fn gh_get_detail(project_path: String, kind: String, number: u64) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if kind != "issue" && kind != "pr" { return Err("Invalid GitHub item type".into()); }
        let fields = if kind == "pr" { "number,title,state,author,body,labels,assignees,milestone,comments,createdAt,url,baseRefName,headRefName,isDraft,mergeable,reviewDecision,statusCheckRollup,files,additions,deletions" } else { "number,title,state,author,body,labels,assignees,milestone,comments,createdAt,url" };
        let args = vec![kind, "view".into(), number.to_string(), "--json".into(), fields.into()];
        serde_json::from_slice(&execute_gh(Some(&project_path), &args)?).map_err(|e| format!("Failed to parse GitHub detail: {e}"))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn gh_item_action(project_path: String, kind: String, number: u64, action: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let args = match (kind.as_str(), action.as_str()) {
            ("pr", "checkout") => vec!["pr", "checkout"],
            ("pr", "ready") => vec!["pr", "ready"],
            ("pr", "reopen") => vec!["pr", "reopen"],
            ("issue", "reopen") => vec!["issue", "reopen"],
            _ => return Err("Unsupported GitHub action".into()),
        };
        let mut args: Vec<String> = args.into_iter().map(String::from).collect();
        args.push(number.to_string());
        execute_gh_with_timeout(Some(&project_path), &args, GH_MUTATION_TIMEOUT).map(|_| ())
    }).await.map_err(|e| e.to_string())?
}

/// `gh pr merge` arguments for one merge method. The set is closed so a bad value never reaches `gh`; no branch deletion, admin bypass or auto-merge.
fn merge_args(number: u64, method: &str) -> Result<Vec<String>, String> {
    let flag = match method { "merge" => "--merge", "squash" => "--squash", "rebase" => "--rebase", _ => return Err("Unsupported merge method".into()) };
    Ok(vec!["pr".into(), "merge".into(), number.to_string(), flag.into()])
}

#[tauri::command]
pub async fn gh_merge_pr(project_path: String, number: u64, method: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let args = merge_args(number, &method)?;
        execute_gh_with_timeout(Some(&project_path), &args, GH_MUTATION_TIMEOUT).map(|_| ())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn gh_repo_merge_methods(project_path: String) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let args: Vec<String> = ["repo", "view", "--json", "mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed"].iter().map(|s| s.to_string()).collect();
        serde_json::from_slice(&execute_gh(Some(&project_path), &args)?).map_err(|e| format!("Failed to parse merge methods: {e}"))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn gh_repo_name(project_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let args: Vec<String> = ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"].iter().map(|s| s.to_string()).collect();
        Ok(String::from_utf8_lossy(&execute_gh(Some(&project_path), &args)?).trim().to_string())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn gh_workspace_status(project_path: String) -> Result<(String, bool), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let run = |args: &[&str]| -> Result<String, String> {
            let mut command = Command::new("git");
            command.current_dir(&project_path).args(args);
            let output = run_bounded(&mut command, GH_TIMEOUT)?;
            if !output.status.success() { return Err(String::from_utf8_lossy(&output.stderr).trim().to_string()); }
            Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
        };
        Ok((run(&["branch", "--show-current"])?, !run(&["status", "--porcelain"])?.is_empty()))
    }).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0072.D2 A single file's diff a note replaces when it is binary or larger than the limit.
const GH_FILE_DIFF_LIMIT: usize = 200_000;

/// @adr ADR-0072.D2
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct GhFileDiff {
    pub path: String,
    pub diff: String,
    pub unavailable: bool,
}

/// @adr ADR-0072.D2
fn finish_file_diff(path: String, lines: &[&str]) -> GhFileDiff {
    let diff = lines.join("\n");
    let binary = diff.starts_with("Binary files ") || diff.contains("\nBinary files ");
    let oversized = diff.len() > GH_FILE_DIFF_LIMIT;
    let unavailable = binary || oversized;
    GhFileDiff { path, diff: if unavailable { String::new() } else { diff }, unavailable }
}

/// @adr ADR-0072.D2 Splits `gh pr diff` output per file. The path comes from the last " b/" on
/// each "diff --git a/... b/..." header, which still works when the path itself contains " b/".
fn split_pr_diff(raw: &str) -> Vec<GhFileDiff> {
    let mut files: Vec<GhFileDiff> = Vec::new();
    let mut lines: Vec<&str> = Vec::new();
    let mut current: Option<String> = None;
    for line in raw.split('\n') {
        if let Some(rest) = line.strip_prefix("diff --git ") {
            if let Some(path) = current.take() {
                files.push(finish_file_diff(path, &lines));
            }
            lines.clear();
            current = rest.rfind(" b/").map(|idx| rest[idx + 3..].to_string());
        }
        lines.push(line);
    }
    if let Some(path) = current {
        files.push(finish_file_diff(path, &lines));
    }
    files
}

/// @adr ADR-0072.D2
#[tauri::command]
pub async fn gh_pr_diff(project_path: String, number: u64) -> Result<Vec<GhFileDiff>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let args: Vec<String> = ["pr", "diff", &number.to_string()].iter().map(|s| s.to_string()).collect();
        let output = execute_gh(Some(&project_path), &args)?;
        Ok(split_pr_diff(&String::from_utf8_lossy(&output)))
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "github_test.rs"]
mod tests;
