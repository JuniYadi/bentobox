// @adr ADR-0047.D2
//! Fork a new session from the branch an agent produced.
//!
//! The client sends only the source session, the task id and the prompt; the backend resolves the branch, its tip
//! commit and the source session itself, so a fork can never be pointed at an arbitrary tree.
use crate::{db::Store, runner::Runner, session::{self, Plan, PlanTask, ProposeGuard}, workspace};
use serde::Serialize;
use std::path::PathBuf;
use tauri::State;

#[cfg(test)]
#[path = "fork_test.rs"]
mod tests;

/// What the UI needs to name the fork it just created.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Forked {
    pub session_id: i64,
    pub task_id: String,
    pub branch: String,
    pub commit: String,
    pub uncommitted: bool,
}

fn load_plan(store: &Store, session_id: i64) -> Result<Plan, String> {
    serde_json::from_str(&store.load_plan(session_id)?.ok_or("source session has no plan")?).map_err(|e| e.to_string())
}

/// Single-line task title: the prompt's first text, at most 60 characters.
fn fork_title(text: &str) -> String {
    let single_line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if single_line.chars().count() <= 60 { single_line } else { single_line.chars().take(60).collect() }
}

/// The branch a task worked on and the directory to inspect for uncommitted work.
fn source_branch(store: &Store, session_id: i64, task: &PlanTask, root: &PathBuf) -> Result<(String, PathBuf), String> {
    if task.worktree {
        let dir = workspace::session_worktree(store, session_id, root, &task.id)?.ok_or("the source task's worktree no longer exists")?;
        Ok((format!("bentobox/{}", task.id), dir))
    } else {
        Ok((workspace::current_branch(root)?, root.clone()))
    }
}

/// Creates the new session, its one-task plan and starts it; removes the session again when any step fails.
fn create(store: &Store, runner: &Runner, source: &super::SessionSummary, task: &PlanTask, envelope: String, title: String, branch: String, commit: String) -> Result<Forked, String> {
    let project_id: Option<i64> = store.connection()?.query_row("SELECT project_id FROM sessions WHERE id = ?1", [source.id], |row| row.get(0)).map_err(|e| e.to_string())?;
    let project_id = project_id.ok_or("the source session belongs to no project")?;
    let created = store.create_named_session(&format!("Fork: {title}"), project_id, &source.workspace_path, true)?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis();
    let fork_task = PlanTask {
        id: format!("fork-{}-{stamp}", task.id),
        title,
        team: task.team.clone(),
        harness: task.harness.clone(),
        model: task.model.clone(),
        effort: task.effort.clone(),
        worktree: true,
        files: Vec::new(),
        dependencies: Vec::new(),
        estimated_tokens: None,
        pinned: true,
        prompt: Some(envelope),
        base_branch: Some(commit.clone()),
        start_commit: None,
        status: "queued".into(),
    };
    let fork_task_id = fork_task.id.clone();
    let result: Result<(), String> = (|| {
        let plan = session::propose_with(store, created.id, vec![fork_task], ProposeGuard::Fresh, None)?;
        let mut origin = serde_json::json!({
            "branch": branch,
            "commit": commit,
            "source": source.id,
            "task": task.id,
        });
        crate::db::redact_value(&mut origin);
        store.append_event(created.id, None, "session_forked", origin)?;
        session::approve(store, created.id, plan.revision)?;
        runner.start(created.id)?;
        Ok(())
    })();
    match result {
        Ok(()) => Ok(Forked { session_id: created.id, task_id: fork_task_id, branch, commit, uncommitted: false }),
        Err(error) => {
            let mut error = error;
            if let Err(rollback) = session::delete(store, created.id) { error.push_str(&format!("; failed to delete the fork session: {rollback}")); }
            Err(error)
        }
    }
}

/// @adr ADR-0047.D2
pub(crate) fn fork(store: &Store, runner: &Runner, source_session_id: i64, task_id: &str, prompt: &str) -> Result<Forked, String> {
    let source = store.list_sessions()?.into_iter().find(|session| session.id == source_session_id).ok_or("unknown source session")?;
    let plan = load_plan(store, source_session_id)?;
    let task = plan.tasks.iter().find(|task| task.id == task_id).ok_or("unknown source task")?.clone();
    let root = PathBuf::from(&source.workspace_path).canonicalize().map_err(|e| format!("source workspace cannot be resolved: {e}"))?;
    if !crate::project::is_git_repo(&root) { return Err("Not a Git repository: a fork needs a branch".into()); }
    let (branch, dir) = source_branch(store, source_session_id, &task, &root)?;
    let commit = workspace::resolve_commit(&root, &branch)?;
    let uncommitted = workspace::uncommitted(&dir)?;
    let body = if prompt.trim().is_empty() { "Continue the work from this branch." } else { prompt.trim() };
    let short = commit.chars().take(7).collect::<String>();
    let envelope = format!("Branch: {branch} @ {short}\n\n{body}");
    let title = fork_title(body);
    create(store, runner, &source, &task, envelope, title, branch, commit).map(|forked| Forked { uncommitted, ..forked })
}

/// @adr ADR-0047.D2
#[tauri::command]
pub async fn session_fork_from_branch(store: State<'_, Store>, runner: State<'_, Runner>, source_session_id: i64, task_id: String, prompt: String) -> Result<Forked, String> {
    let (store, runner) = (store.inner().clone(), runner.inner().clone());
    tauri::async_runtime::spawn_blocking(move || fork(&store, &runner, source_session_id, &task_id, &prompt)).await.map_err(|e| e.to_string())?
}
