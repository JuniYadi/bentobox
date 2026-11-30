// @adr ADR-0008.D1
// @adr ADR-0026.D1
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

fn run_bounded(command: &mut Command, timeout: Duration) -> Result<Output, String> {
    let mut child = command.env("GH_PROMPT_DISABLED", "1").stdin(Stdio::null())
        .stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    let stdout = child.stdout.take().ok_or("missing stdout")?;
    let stderr = child.stderr.take().ok_or("missing stderr")?;
    let (sender, receiver) = std::sync::mpsc::sync_channel(2);
    let out_sender = sender.clone();
    std::thread::spawn(move || { let mut data = Vec::new(); let result = stdout.take(8 * 1024 * 1024).read_to_end(&mut data).map(|_| data); let _ = out_sender.send((true, result)); });
    std::thread::spawn(move || { let mut data = Vec::new(); let result = stderr.take(8 * 1024 * 1024).read_to_end(&mut data).map(|_| data); let _ = sender.send((false, result)); });
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut stdout = None;
                let mut stderr = None;
                for _ in 0..2 {
                    let (is_stdout, result) = receiver.recv_timeout(deadline.saturating_duration_since(Instant::now())).map_err(|_| "GitHub CLI timed out")?;
                    let data = result.map_err(|e| e.to_string())?;
                    if is_stdout { stdout = Some(data); } else { stderr = Some(data); }
                }
                return Ok(Output { status, stdout: stdout.unwrap_or_default(), stderr: stderr.unwrap_or_default() });
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            result => { let _ = child.kill(); let _ = child.wait(); return Err(match result { Err(e) => e.to_string(), _ => "GitHub CLI timed out".into() }); }
        }
    }
}

const GH_TIMEOUT: Duration = Duration::from_secs(10);

#[tauri::command]
pub async fn gh_check_status() -> Result<GhStatus, String> {
    tauri::async_runtime::spawn_blocking(check_status).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn gh_list_issues() -> Result<Vec<GhIssue>, String> {
    tauri::async_runtime::spawn_blocking(list_issues).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn gh_list_prs() -> Result<Vec<GhPullRequest>, String> {
    tauri::async_runtime::spawn_blocking(list_prs).await.map_err(|e| e.to_string())?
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
        Err(_) => {
            return Ok(GhStatus {
                installed: false,
                authenticated: false,
                username: None,
                message: "GitHub CLI (`gh`) is not installed or not in PATH.".into(),
            });
        }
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

fn list_issues() -> Result<Vec<GhIssue>, String> {
    let output = run_bounded(Command::new("gh")
        .args([
            "issue",
            "list",
            "--limit",
            "30",
            "--json",
            "number,title,state,url",
        ]), GH_TIMEOUT)
        .map_err(|e| format!("Failed to execute gh issue list: {}", e))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Failed to parse gh issue list output: {}", e))
}

fn list_prs() -> Result<Vec<GhPullRequest>, String> {
    let output = run_bounded(Command::new("gh")
        .args([
            "pr",
            "list",
            "--limit",
            "30",
            "--json",
            "number,title,state,url,headRefName",
        ]), GH_TIMEOUT)
        .map_err(|e| format!("Failed to execute gh pr list: {}", e))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Failed to parse gh pr list output: {}", e))
}

#[cfg(test)]
#[path = "github_test.rs"]
mod tests;
