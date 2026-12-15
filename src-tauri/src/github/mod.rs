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
pub(crate) mod account;
pub(crate) mod pr_tracking;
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
    let started = Instant::now();
    let mut child = match command.env("GH_PROMPT_DISABLED", "1").stdin(Stdio::null())
        .stdout(Stdio::piped()).stderr(Stdio::piped()).spawn() {
        Ok(child) => child,
        Err(e) => {
            let msg = e.to_string();
            crate::log_command_outcome(command, started.elapsed(), None, Some(&msg));
            return Err(msg);
        }
    };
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
                    let (is_stdout, result) = receiver.recv_timeout(deadline.saturating_duration_since(Instant::now())).map_err(|_| {
                        crate::log_command_outcome(command, started.elapsed(), status.code(), Some("GitHub CLI timed out"));
                        "GitHub CLI timed out"
                    })?;
                    let data = result?;
                    if is_stdout { stdout = Some(data); } else { stderr = Some(data); }
                }
                let stderr_bytes = stderr.unwrap_or_default();
                let stderr_note = if status.success() {
                    None
                } else {
                    Some(String::from_utf8_lossy(&stderr_bytes).into_owned())
                };
                crate::log_command_outcome(command, started.elapsed(), status.code(), stderr_note.as_deref().filter(|s| !s.trim().is_empty()));
                return Ok(Output { status, stdout: stdout.unwrap_or_default(), stderr: stderr_bytes });
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            result => {
                let _ = child.kill();
                let _ = child.wait();
                let msg = match result { Err(e) => e.to_string(), _ => "GitHub CLI timed out".into() };
                crate::log_command_outcome(command, started.elapsed(), None, Some(&msg));
                return Err(msg);
            }
        }
    }
}

// @adr ADR-0041.D4 GitHub list and detail reads get a 20 second deadline; status and git probes keep 5 seconds.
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
    tauri::async_runtime::spawn_blocking(move || list_items(&list_defaults(&store)?, &store, "issue", project_path, query, state, assigned)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn gh_list_prs(store: State<'_, Store>, project_path: Option<String>, query: Option<String>, state: Option<String>, assigned: Option<bool>) -> Result<serde_json::Value, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || list_items(&list_defaults(&store)?, &store, "pr", project_path, query, state, assigned)).await.map_err(|e| e.to_string())?
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct GhStatus {
    pub installed: bool,
    pub authenticated: bool,
    pub username: Option<String>,
    #[serde(default)]
    pub accounts: Vec<String>,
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

/// Parses `gh auth status` output listing every logged-in account.
/// Returns (active account, all accounts).
fn parse_gh_accounts(text: &str) -> (Option<String>, Vec<String>) {
    let mut accounts: Vec<String> = Vec::new();
    let mut active: Option<String> = None;
    for line in text.lines() {
        if let Some(rest) = line.split("account ").nth(1).filter(|_| line.contains("Logged in to")) {
            if let Some(name) = rest.split_whitespace().next() {
                accounts.push(name.to_string());
            }
        } else if line.contains("Active account: true") {
            active = accounts.last().cloned();
        }
    }
    let user = active.or_else(|| accounts.first().cloned());
    (user, accounts)
}

fn check_status() -> Result<GhStatus, String> {
    let check_cmd = run_bounded(crate::background_command("gh").arg("--version"), GH_TIMEOUT);
    let _version_output = match check_cmd {
        Ok(out) if out.status.success() => out,
        Ok(_) => {
            return Ok(GhStatus {
                installed: true,
                authenticated: false,
                username: None,
                accounts: vec![],
                message: "GitHub CLI returned non-zero when checking version.".into(),
            });
        }
        Err(e) if e.contains("timed out") => return Err(e),
        Err(e) if e.contains("os error 2") || e.to_lowercase().contains("not found") || e.to_lowercase().contains("no such file") => {
            return Ok(GhStatus {
                installed: false,
                authenticated: false,
                username: None,
                accounts: vec![],
                message: "GitHub CLI (`gh`) is not installed or not in PATH.".into(),
            });
        }
        Err(e) => return Err(e),
    };

    let auth_cmd = run_bounded(crate::background_command("gh").args(["auth", "status", "--hostname", "github.com"]), GH_TIMEOUT);

    match auth_cmd {
        Ok(out) => {
            let combined = format!(
                "{}\n{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
            if out.status.success() || combined.contains("Logged in to github.com") {
                let (user, accounts) = parse_gh_accounts(&combined);

                Ok(GhStatus {
                    installed: true,
                    authenticated: true,
                    username: user,
                    accounts,
                    message: "GitHub CLI is authenticated.".into(),
                })
            } else {
                Ok(GhStatus {
                    installed: true,
                    authenticated: false,
                    username: None,
                    accounts: vec![],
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
            accounts: vec![],
            message: format!("Failed to check gh auth status: {}", e),
        }),
    }
}

fn execute_gh(path: Option<&str>, args: &[String], env: &[(String, String)]) -> Result<Vec<u8>, String> {
    execute_gh_with_timeout(path, args, GH_READ_TIMEOUT, env)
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

fn execute_gh_with_timeout(path: Option<&str>, args: &[String], timeout: Duration, env: &[(String, String)]) -> Result<Vec<u8>, String> {
    let mut command = crate::background_command("gh");
    command.args(args).envs(env.iter().map(|(k, v)| (k, v)));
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

fn list_items(defaults: &ListDefaults, store: &Store, kind: &str, path: Option<String>, query: Option<String>, state: Option<String>, assigned: Option<bool>) -> Result<serde_json::Value, String> {
    let args = list_args(defaults, kind, path.as_deref().is_some_and(|path| !path.is_empty()), query, state, assigned);
    let output = execute_gh(path.as_deref(), &args, &store.gh_env_for_path(path.as_deref()))?;
    serde_json::from_slice(&output).map_err(|e| format!("Failed to parse GitHub list: {e}"))
}

#[tauri::command]
pub async fn gh_get_detail(store: State<'_, Store>, project_path: String, kind: String, number: u64, url: Option<String>) -> Result<serde_json::Value, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let env = store.gh_env_for_path(Some(&project_path));
        if kind != "issue" && kind != "pr" { return Err("Invalid GitHub item type".into()); }
        let fields = if kind == "pr" { "number,title,state,author,body,labels,assignees,milestone,comments,createdAt,url,baseRefName,headRefName,isDraft,mergeable,reviewDecision,statusCheckRollup,files,additions,deletions" } else { "number,title,state,author,body,labels,assignees,milestone,comments,createdAt,url" };
        let target = url.as_deref().map(str::trim).filter(|value| !value.is_empty()).map(str::to_string).unwrap_or_else(|| number.to_string());
        let args = vec![kind, "view".into(), target, "--json".into(), fields.into()];
        serde_json::from_slice(&execute_gh(Some(&project_path), &args, &env)?).map_err(|e| format!("Failed to parse GitHub detail: {e}"))
    }).await.map_err(|e| e.to_string())?
}

fn item_action_args(kind: &str, action: &str) -> Result<Vec<String>, String> {
    let args = match (kind, action) {
        ("pr", "checkout") => vec!["pr", "checkout"],
        ("pr", "ready") => vec!["pr", "ready"],
        ("pr", "reopen") => vec!["pr", "reopen"],
        ("issue", "reopen") => vec!["issue", "reopen"],
        _ => return Err("Unsupported GitHub action".into()),
    };
    Ok(args.into_iter().map(String::from).collect())
}

#[tauri::command]
pub async fn gh_item_action(store: State<'_, Store>, project_path: String, kind: String, number: u64, action: String, url: Option<String>) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let env = store.gh_env_for_path(Some(&project_path));
        let args = item_action_args(&kind, &action)?;
        let mut args = args;
        let target = if action == "checkout" {
            number.to_string()
        } else {
            url.as_deref().map(str::trim).filter(|value| !value.is_empty()).map(str::to_string).unwrap_or_else(|| number.to_string())
        };
        args.push(target);
        execute_gh_with_timeout(Some(&project_path), &args, GH_MUTATION_TIMEOUT, &env).map(|_| ())
    }).await.map_err(|e| e.to_string())?
}

/// `gh pr merge` arguments for one merge method. The set is closed so a bad value never reaches `gh`; no branch deletion, admin bypass or auto-merge.
fn merge_args(target: &str, method: &str) -> Result<Vec<String>, String> {
    let flag = match method { "merge" => "--merge", "squash" => "--squash", "rebase" => "--rebase", _ => return Err("Unsupported merge method".into()) };
    Ok(vec!["pr".into(), "merge".into(), target.to_string(), flag.into()])
}

#[tauri::command]
pub async fn gh_merge_pr(store: State<'_, Store>, project_path: String, number: u64, method: String, url: Option<String>) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let env = store.gh_env_for_path(Some(&project_path));
        let target = url.as_deref().map(str::trim).filter(|value| !value.is_empty()).map(str::to_string).unwrap_or_else(|| number.to_string());
        let args = merge_args(&target, &method)?;
        execute_gh_with_timeout(Some(&project_path), &args, GH_MUTATION_TIMEOUT, &env)?;
        let _ = store.handle_pr_merged(url.as_deref(), Some(number), None);
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn gh_handle_pr_merged(store: State<'_, Store>, url: Option<String>, number: Option<u64>, project_path: Option<String>) -> Result<Vec<i64>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let repo = match (&url, &project_path) {
            (None, Some(path)) if !path.trim().is_empty() => repo_name_sync(&store, path).ok(),
            _ => None,
        };
        store.handle_pr_merged(url.as_deref(), number, repo.as_deref())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn gh_sync_open_session_prs(store: State<'_, Store>) -> Result<Vec<i64>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || sync_open_session_prs(&store)).await.map_err(|e| e.to_string())?
}

fn sync_open_session_prs(store: &Store) -> Result<Vec<i64>, String> {
    static SYNC_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let Ok(_guard) = SYNC_LOCK.try_lock() else {
        return Ok(Vec::new());
    };
    let open_prs: Vec<(String, Option<String>)> = {
        let conn = store.connection()?;
        let mut stmt = conn
            .prepare(
                "SELECT sp.pr_url, MAX(p.root_path)
                 FROM session_prs sp
                 JOIN sessions s ON s.id = sp.session_id
                 LEFT JOIN projects p ON p.id = s.project_id
                 WHERE sp.state = 'OPEN' AND s.archived = 0
                 GROUP BY sp.pr_url
                 LIMIT 20",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?)))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
    };

    let mut archived_sessions = Vec::new();
    for (pr_url, root_path) in open_prs {
        let env = store.gh_env_for_path(root_path.as_deref());
        let args = vec!["pr".into(), "view".into(), pr_url.clone(), "--json".into(), "state".into()];
        let Ok(output) = execute_gh(root_path.as_deref(), &args, &env) else {
            continue;
        };
        let Ok(value) = serde_json::from_slice::<serde_json::Value>(&output) else {
            continue;
        };
        let Some(state) = value.get("state").and_then(|v| v.as_str()) else {
            continue;
        };
        if state.eq_ignore_ascii_case("MERGED") {
            if let Ok(ids) = store.handle_pr_merged(Some(&pr_url), None, None) {
                for id in ids {
                    if !archived_sessions.contains(&id) {
                        archived_sessions.push(id);
                    }
                }
            }
        } else if state.eq_ignore_ascii_case("CLOSED") {
            if let Ok(conn) = store.connection() {
                let _ = conn.execute("UPDATE session_prs SET state = 'CLOSED' WHERE pr_url = ?1", [&pr_url]);
            }
        }
    }
    Ok(archived_sessions)
}

#[tauri::command]
pub async fn gh_repo_merge_methods(store: State<'_, Store>, project_path: String, repo: Option<String>) -> Result<serde_json::Value, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let env = store.gh_env_for_path(Some(&project_path));
        let mut args: Vec<String> = vec!["repo".into(), "view".into()];
        if let Some(target_repo) = repo.as_deref().map(str::trim).filter(|value| !value.is_empty()) {
            args.push(target_repo.to_string());
        }
        args.extend(["--json".into(), "mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed".into()]);
        serde_json::from_slice(&execute_gh(Some(&project_path), &args, &env)?).map_err(|e| format!("Failed to parse merge methods: {e}"))
    }).await.map_err(|e| e.to_string())?
}

fn repo_name_sync(store: &Store, project_path: &str) -> Result<String, String> {
    let env = store.gh_env_for_path(Some(project_path));
    let args: Vec<String> = ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"].iter().map(|s| s.to_string()).collect();
    Ok(String::from_utf8_lossy(&execute_gh(Some(project_path), &args, &env)?).trim().to_string())
}

#[tauri::command]
pub async fn gh_repo_name(store: State<'_, Store>, project_path: String) -> Result<String, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || repo_name_sync(&store, &project_path)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn gh_workspace_status(project_path: String) -> Result<(String, bool), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let run = |args: &[&str]| -> Result<String, String> {
            let mut command = crate::background_command("git");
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
pub async fn gh_pr_diff(store: State<'_, Store>, project_path: String, number: u64, url: Option<String>) -> Result<Vec<GhFileDiff>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let env = store.gh_env_for_path(Some(&project_path));
        let target = url.as_deref().map(str::trim).filter(|value| !value.is_empty()).map(str::to_string).unwrap_or_else(|| number.to_string());
        let args: Vec<String> = vec!["pr".into(), "diff".into(), target];
        let output = execute_gh(Some(&project_path), &args, &env)?;
        Ok(split_pr_diff(&String::from_utf8_lossy(&output)))
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "github_test.rs"]
mod tests;

#[cfg(test)]
mod gh_accounts_tests {
    use super::parse_gh_accounts;

    #[test]
    fn parses_multiple_accounts_and_active() {
        let t = "github.com\n  ✓ Logged in to github.com account alice (keyring)\n  - Active account: false\n  ✓ Logged in to github.com account bob (keyring)\n  - Active account: true\n";
        let (u, a) = parse_gh_accounts(t);
        assert_eq!(u.as_deref(), Some("bob"));
        assert_eq!(a, vec!["alice", "bob"]);
    }
}
