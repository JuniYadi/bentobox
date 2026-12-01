// @adr ADR-0038.D5
// @adr ADR-0007.D1
//! Backend-resolved handoff preview and dispatch: the source directory, envelope and target plan never come from the client.
use super::Handoff;
use crate::{db::Store, session::{self, Plan, PlanTask, ProposeGuard}, workspace};
use rusqlite::OptionalExtension;
use serde::Serialize;
use std::path::PathBuf;
use tauri::State;

#[cfg(test)]
#[path = "dispatch_test.rs"]
mod tests;

/// Where a handoff reads from: the source task's directory and the branch a receiving task starts from.
#[derive(Debug)]
pub(crate) struct Source { pub dir: PathBuf, pub base_branch: Option<String>, pub session: session::SessionSummary, start_commit: Option<String>, tip: Option<String>, _worktree_lock: Option<workspace::RepoLock> }

fn load_plan(store: &Store, session_id: i64) -> Result<Plan, String> {
    serde_json::from_str(&store.load_plan(session_id)?.ok_or("source session has no plan")?).map_err(|e| e.to_string())
}

/// Resolves the managed worktree of a completed or review task, or the session workspace, and refuses uncommitted work.
/// @adr ADR-0038.D5
pub(crate) fn resolve_source(store: &Store, session_id: i64, task_id: &str) -> Result<Source, String> {
    let session = store.list_sessions()?.into_iter().find(|item| item.id == session_id).ok_or("unknown source session")?;
    let task = load_plan(store, session_id)?.tasks.into_iter().find(|task| task.id == task_id).ok_or("unknown source task")?;
    if !matches!(task.status.as_str(), "completed" | "review") { return Err("only a completed or review task can be handed off".into()); }
    let root = PathBuf::from(&session.workspace_path).canonicalize().map_err(|e| format!("source workspace cannot be resolved: {e}"))?;
    let git = crate::project::is_git_repo(&root);
    let worktree_lock = if git && task.worktree { Some(workspace::lock_repository(&root)?) } else { None };
    let (dir, worktree) = if task.worktree && git {
        let dir = workspace::session_worktree(store, session_id, &root, task_id)?.ok_or("the source task's worktree no longer exists")?;
        (dir.canonicalize().map_err(|e| e.to_string())?, true)
    } else { (root, false) };
    if git && workspace::uncommitted(&dir)? { return Err("The source task has uncommitted changes; commit source changes first".into()); }
    let tip = if git { Some(workspace::resolve_commit(&dir, "HEAD")?) } else { None };
    let base_branch = if worktree { tip.clone() } else { None };
    Ok(Source { dir, base_branch, session, start_commit: task.start_commit, tip, _worktree_lock: worktree_lock })
}

fn changed_files(source: &Source, _task_id: &str) -> Result<Vec<String>, String> {
    let Some(tip) = source.tip.as_deref() else { return Ok(Vec::new()); };
    let start = source.start_commit.as_deref().ok_or("this task has no recorded starting commit; changed files cannot be determined safely, including for reused worktree branches")?;
    workspace::changed_since(&source.dir, start, tip)
}

/// Renders only files that the backend resolved as changed by the source task.
/// @adr ADR-0038.D5
pub(crate) fn render_for(store: &Store, session_id: i64, task_id: &str, mut handoff: Handoff) -> Result<(String, Source), String> {
    let mut source = resolve_source(store, session_id, task_id)?;
    let changed = changed_files(&source, task_id)?;
    if handoff.files.is_empty() {
        handoff.files = changed.into_iter().map(|path| super::FileReference { path, lines: None }).collect();
    } else if let Some(file) = handoff.files.iter().find(|file| !changed.contains(&file.path)) {
        return Err(format!("handoff file is not a changed source file: {}", file.path));
    }
    handoff.worktree_path = ".".into();
    let rendered = handoff.render(&source.dir)?;
    drop(source._worktree_lock.take());
    Ok((rendered, source))
}

fn rollback_plan(store: &Store, session_id: i64, revision: u64) -> Result<(), String> {
    store.mutate_plan(session_id, |raw| {
        let mut plan: Plan = serde_json::from_str(&raw.ok_or("plan does not exist")?).map_err(|e| e.to_string())?;
        if plan.revision != revision { return Err("handoff plan changed before rollback".into()); }
        match plan.phase.as_str() {
            "Plan" if !plan.approved => plan.phase = "Rejected".into(),
            "Approve" | "Build" | "Review" if plan.approved => {
                for task in &mut plan.tasks {
                    if !matches!(task.status.as_str(), "completed" | "failed" | "cancelled") { task.status = "cancelled".into(); }
                }
                plan.approved = false;
                plan.phase = "Cancelled".into();
            }
            _ => return Err("handoff plan changed before rollback".into()),
        }
        Ok((serde_json::to_string(&plan).map_err(|e| e.to_string())?, ()))
    })
}

/// @adr ADR-0038.D5
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Dispatched { pub session_id: i64, pub task_id: String }

/// Renders the envelope, then approves and starts a one-task plan carrying it in the target (or a new) session.
/// @adr ADR-0038.D5
pub(crate) fn dispatch(store: &Store, runner: &crate::runner::Runner, source_session_id: i64, task_id: &str, target_session_id: Option<i64>, harness: &str, model: Option<String>, handoff: Handoff) -> Result<Dispatched, String> {
    if harness.trim().is_empty() { return Err("choose a harness for the handoff".into()); }
    if target_session_id == Some(source_session_id) { return Err("hand off to another session".into()); }
    let goal = handoff.goal.clone();
    let (envelope, source) = render_for(store, source_session_id, task_id, handoff)?;
    let target = match target_session_id {
        Some(id) => {
            let target = store.list_sessions()?.into_iter().find(|item| item.id == id).ok_or("unknown target session")?;
            if source.base_branch.is_some() {
                let source_root = workspace::managed_root(&PathBuf::from(&source.session.workspace_path))?;
                let target_root = workspace::managed_root(&PathBuf::from(&target.workspace_path)).map_err(|e| format!("target workspace does not share the source managed root: {e}"))?;
                if source_root != target_root { return Err("target workspace does not share the source managed root".into()); }
            }
            target.id
        }
        None => {
            let project_id: Option<i64> = store.connection()?.query_row("SELECT project_id FROM sessions WHERE id = ?1", [source_session_id], |row| row.get(0)).optional().map_err(|e| e.to_string())?.flatten();
            let project_id = project_id.ok_or("the source session belongs to no project")?;
            store.create_named_session(&format!("Handoff: {task_id}"), project_id, &source.session.workspace_path, source.session.opt_in_worktree)?.id
        }
    };
    let mut revision = None;
    let result: Result<Dispatched, String> = (|| {
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis();
        let task = PlanTask {
            id: format!("handoff-{task_id}-{stamp}"), title: goal, team: String::new(), harness: harness.to_owned(), model, effort: None,
            worktree: source.base_branch.is_some(), files: Vec::new(), dependencies: Vec::new(), estimated_tokens: None, pinned: true,
            prompt: Some(envelope), base_branch: source.base_branch, start_commit: None, status: "queued".into(),
        };
        let task_id = task.id.clone();
        let plan = session::propose_with(store, target, vec![task], ProposeGuard::Fresh, None)?;
        revision = Some(plan.revision);
        session::approve(store, target, plan.revision)?;
        runner.start(target)?;
        Ok(Dispatched { session_id: target, task_id })
    })();
    match result {
        Ok(dispatched) => Ok(dispatched),
        Err(mut error) => {
            if let Some(revision) = revision {
                if let Err(rollback) = rollback_plan(store, target, revision) { error.push_str(&format!("; failed to roll back handoff plan: {rollback}")); }
            }
            if target_session_id.is_none() {
                if let Err(rollback) = session::delete(store, target) { error.push_str(&format!("; failed to delete handoff session: {rollback}")); }
            }
            Err(error)
        }
    }
}

/// Returns the source task's backend-resolved changed files.
/// @adr ADR-0038.D5
#[tauri::command]
pub async fn handoff_changed_files(store: State<'_, Store>, source_session_id: i64, task_id: String) -> Result<Vec<String>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let source = resolve_source(&store, source_session_id, &task_id)?;
        changed_files(&source, &task_id)
    }).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0038.D5
#[tauri::command]
pub async fn handoff_preview(store: State<'_, Store>, source_session_id: i64, task_id: String, handoff: Handoff) -> Result<String, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || render_for(&store, source_session_id, &task_id, handoff).map(|(text, _)| text)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0038.D5
#[tauri::command]
pub async fn handoff_dispatch(store: State<'_, Store>, runner: State<'_, crate::runner::Runner>, source_session_id: i64, task_id: String, target_session_id: Option<i64>, harness: String, model: Option<String>, handoff: Handoff) -> Result<Dispatched, String> {
    let (store, runner) = (store.inner().clone(), runner.inner().clone());
    tauri::async_runtime::spawn_blocking(move || dispatch(&store, &runner, source_session_id, &task_id, target_session_id, &harness, model, handoff)).await.map_err(|e| e.to_string())?
}

