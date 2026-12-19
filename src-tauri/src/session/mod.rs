// @adr ADR-0010.D1
// @adr ADR-0026.D1
// @adr ADR-0021.D2
// @adr ADR-0011.D1
// @adr ADR-0022.D1
// @adr ADR-0037.D5
// @adr ADR-0037.D6
// @adr ADR-0047.D2
mod store;
pub mod fork;
// @adr ADR-0049.D1
pub(crate) mod transcript;
use crate::db::Store;
use serde::{Deserialize, Serialize};
use tauri::State;

/// @adr ADR-0010.D1
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct PlanTask {
    pub id: String,
    pub title: String,
    pub team: String,
    pub harness: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    pub worktree: bool,
    #[serde(default)]
    pub files: Vec<String>,
    pub dependencies: Vec<String>,
    pub estimated_tokens: Option<u64>,
    #[serde(default)]
    pub pinned: bool,
    /// Exact prompt for the task's first turn, set by a dispatched handoff envelope.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    /// Branch the task worktree starts from instead of HEAD, set by a dispatched handoff.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_branch: Option<String>,
    /// Backend-recorded commit at the task's first start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_commit: Option<String>,
    pub status: String,
}

/// @adr ADR-0010.D1
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct Plan {
    pub session_id: i64,
    pub revision: u64,
    pub phase: String,
    pub approved: bool,
    #[serde(default)]
    pub estimated_tokens: Option<u64>,
    #[serde(default)]
    pub tasks_started: bool,
    pub tasks: Vec<PlanTask>,
    /// The goal the orchestrator planned for; absent for direct runs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub goal: Option<String>,
}

/// @adr ADR-0010.D1
/// @adr ADR-0020.D2
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub id: i64,
    pub title: String,
    pub workspace_path: String,
    pub opt_in_worktree: bool,
    pub concise_replies: bool,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub team: Option<String>,
    pub harness: Option<String>,
    pub created_at: String,
}

/// @adr ADR-0010.D1
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tool { ReadFile, ListFiles, SearchFiles, ReadGitStatus, WriteFile, EditFile, MutatingShell, GitCommit }

impl Tool {
    pub fn mutates(self) -> bool {
        matches!(self, Self::WriteFile | Self::EditFile | Self::MutatingShell | Self::GitCommit)
    }
}

/// @adr ADR-0010.D1
pub enum Actor<'a> { Orchestrator, SubAgent { plan: &'a Plan, task_id: &'a str } }

/// @adr ADR-0010.D1
#[derive(Debug, PartialEq, Eq)]
pub enum PolicyError { Denied }

/// @adr ADR-0010.D1
pub struct ToolPolicy;

impl ToolPolicy {
    pub fn authorize(actor: Actor<'_>, tool: Tool) -> Result<(), PolicyError> {
        match actor {
            Actor::Orchestrator if !tool.mutates() => Ok(()),
            Actor::SubAgent { plan, task_id } if plan.approved && plan.phase == "Build" && plan.tasks.iter().any(|task| task.id == task_id && task.status == "running") => Ok(()),
            _ => Err(PolicyError::Denied),
        }
    }
}

fn parse_plan(raw: Option<String>) -> Result<Plan, String> {
    serde_json::from_str(&raw.ok_or_else(|| "plan does not exist".to_string())?).map_err(|e| e.to_string())
}

fn mutate_plan(store: &Store, session_id: i64, mutate: impl FnOnce(&mut Plan) -> Result<(), String>) -> Result<Plan, String> {
    store.mutate_plan(session_id, |raw| {
        let mut plan = parse_plan(raw)?;
        mutate(&mut plan)?;
        Ok((serde_json::to_string(&plan).map_err(|e| e.to_string())?, plan))
    })
}

/// How a new plan revision may replace the stored plan.
/// @adr ADR-0010.D1
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProposeGuard {
    /// Replace any plan whose tasks have not started, or a finished plan.
    Any,
    /// Only create a plan when none is active (none, Rejected, Cancelled or Closed).
    Fresh,
    /// Only replace this exact unapproved revision still in the Plan phase.
    Revision(u64),
}

fn finished_phase(phase: &str) -> bool { matches!(phase, "Rejected" | "Cancelled" | "Closed") }

/// @adr ADR-0012.D3
pub(crate) fn is_sub_agent(task: &PlanTask) -> bool { task.id.starts_with("sub-") }

/// A direct one-task run is settled when its primary task ended (completed, failed or cancelled) and no sub-agent is
/// still working. A sub-agent parked in `review` is idle, so it does not keep the plan in progress; the plan then sits in
/// Build or Review, and the next message replaces it.
/// @adr ADR-0010.D1
pub(crate) fn settled_direct_run(plan: &Plan) -> bool {
    if !matches!(plan.phase.as_str(), "Build" | "Review") { return false; }
    let ended = |task: &PlanTask| matches!(task.status.as_str(), "completed" | "failed" | "cancelled");
    let mut primary = plan.tasks.iter().filter(|task| !is_sub_agent(task));
    primary.next().is_some_and(ended) && primary.next().is_none()
        && plan.tasks.iter().filter(|task| is_sub_agent(task)).all(|task| ended(task) || task.status == "review")
}

/// Sub-agents parked in `review` when a settled run is replaced; their idle processes must be stopped.
/// @adr ADR-0010.D1
pub(crate) fn idle_subagents(plan: &Plan) -> Vec<String> {
    plan.tasks.iter().filter(|task| is_sub_agent(task) && task.status == "review").map(|task| task.id.clone()).collect()
}

/// @adr ADR-0012.D3
pub fn spawn_subagent(store: &Store, session_id: i64, mut task: PlanTask) -> Result<Plan, String> {
    mutate_plan(store, session_id, |plan| {
        if !plan.approved { return Err("plan is not approved".into()); }
        if !matches!(plan.phase.as_str(), "Approve" | "Build") && !settled_direct_run(plan) { return Err("plan cannot spawn a sub-agent in its current phase".into()); }
        if !is_sub_agent(&task) { return Err("sub-agent task id must start with sub-".into()); }
        if plan.tasks.iter().any(|existing| existing.id == task.id) { return Err("sub-agent task id already exists".into()); }
        if task.harness.trim().is_empty() { return Err("sub-agent harness is required".into()); }
        if !task.dependencies.is_empty() { return Err("sub-agent cannot have dependencies".into()); }
        task.status = "queued".into();
        plan.tasks.push(task);
        plan.phase = "Build".into();
        plan.tasks_started = true;
        Ok(())
    })
}

/// @adr ADR-0010.D1
pub fn propose(store: &Store, session_id: i64, tasks: Vec<PlanTask>) -> Result<Plan, String> {
    propose_with(store, session_id, tasks, ProposeGuard::Any, None)
}

/// Validates the task graph, then writes a new revision only if `guard` still holds inside the
/// plan transaction. A `Revision` guard keeps the previous goal when `goal` is `None`.
/// @adr ADR-0010.D1
pub fn propose_with(store: &Store, session_id: i64, tasks: Vec<PlanTask>, guard: ProposeGuard, goal: Option<String>) -> Result<Plan, String> {
    validate_tasks(&tasks)?;
    store.mutate_plan(session_id, |raw| {
        let previous = raw.map(|raw| serde_json::from_str::<Plan>(&raw).map_err(|e| e.to_string())).transpose()?;
        match (guard, previous.as_ref()) {
            (ProposeGuard::Revision(_), None) => return Err("plan does not exist".into()),
            (ProposeGuard::Revision(expected), Some(plan)) => {
                if plan.revision != expected { return Err("plan revision mismatch: the plan changed while this revision was prepared".into()); }
                if plan.approved || plan.phase != "Plan" { return Err("plan can only be revised before approval".into()); }
            }
            (ProposeGuard::Fresh, Some(plan)) if !finished_phase(&plan.phase) && !settled_direct_run(plan) => return Err("session already has a plan in progress".into()),
            (ProposeGuard::Any, Some(plan)) if (plan.tasks_started || plan.tasks.iter().any(|task| task.status != "queued")) && !finished_phase(&plan.phase) && !settled_direct_run(plan) => {
                return Err("cannot revise a plan after a task has started; cancel the plan first".into());
            }
            _ => {}
        }
        let goal = match guard { ProposeGuard::Revision(_) => goal.or_else(|| previous.as_ref().and_then(|plan| plan.goal.clone())), _ => goal };
        let revision = previous.map(|plan| plan.revision.checked_add(1).ok_or_else(|| "plan revision overflow".to_string())).transpose()?.unwrap_or(1);
        let estimated_tokens = tasks.iter().try_fold(0u64, |sum, task| sum.checked_add(task.estimated_tokens?)).filter(|total| *total > 0);
        let plan = Plan { session_id, revision, phase: "Plan".into(), approved: false, estimated_tokens, tasks_started: false, tasks: tasks.into_iter().map(|mut task| { task.status = "queued".into(); task.start_commit = None; task }).collect(), goal };
        Ok((serde_json::to_string(&plan).map_err(|e| e.to_string())?, plan))
    })
}
/// Record the first baseline only for the running task in the expected plan revision.
/// @adr ADR-0010.D1
pub(crate) fn record_start_commit(store: &Store, session_id: i64, task_id: &str, revision: u64, commit: &str) -> Result<Plan, String> {
    mutate_plan(store, session_id, |plan| {
        if plan.revision != revision { return Err("plan revision mismatch".into()); }
        let task = plan.tasks.iter_mut().find(|task| task.id == task_id).ok_or("unknown task")?;
        if !matches!(task.status.as_str(), "running" | "queued") { return Err("task is not active".into()); }
        if task.start_commit.is_none() { task.start_commit = Some(commit.to_owned()); }
        Ok(())
    })
}

fn validate_tasks(tasks: &[PlanTask]) -> Result<(), String> {
    if tasks.is_empty() { return Err("plan must contain at least one task".into()); }
    if tasks.iter().any(|task| task.id.is_empty() || task.title.is_empty() || task.harness.is_empty()) {
        return Err("task id, title, and harness are required".into());
    }
    let ids: std::collections::HashSet<_> = tasks.iter().map(|task| task.id.as_str()).collect();
    if ids.len() != tasks.len() || tasks.iter().any(|task| task.dependencies.iter().any(|dependency| !ids.contains(dependency.as_str()) || dependency == &task.id)) {
        return Err("task ids or dependencies are invalid".into());
    }
    let mut graph = std::collections::HashMap::<&str, Vec<&str>>::new();
    for task in tasks { graph.insert(&task.id, task.dependencies.iter().map(String::as_str).collect()); }
    fn visit<'a>(node: &'a str, graph: &std::collections::HashMap<&'a str, Vec<&'a str>>, visiting: &mut std::collections::HashSet<&'a str>, done: &mut std::collections::HashSet<&'a str>) -> bool {
        if done.contains(node) { return true; }
        if !visiting.insert(node) { return false; }
        if graph.get(node).is_some_and(|edges| edges.iter().any(|edge| !visit(edge, graph, visiting, done))) { return false; }
        visiting.remove(node); done.insert(node); true
    }
    let mut done = std::collections::HashSet::new();
    for task in tasks { if !visit(&task.id, &graph, &mut std::collections::HashSet::new(), &mut done) { return Err("dependencies contain a cycle".into()); } }
    Ok(())
}

/// @adr ADR-0010.D1
pub fn approve(store: &Store, session_id: i64, expected_revision: u64) -> Result<Plan, String> {
    mutate_plan(store, session_id, |plan| {
        if plan.revision != expected_revision { return Err("plan revision mismatch".into()); }
        if plan.approved || plan.phase != "Plan" { return Err("plan cannot be approved in its current phase".into()); }
        plan.approved = true;
        plan.phase = "Approve".into();
        Ok(())
    })
}

/// @adr ADR-0010.D1
pub fn reject(store: &Store, session_id: i64) -> Result<Plan, String> {
    mutate_plan(store, session_id, |plan| {
        if plan.approved || plan.phase != "Plan" { return Err("plan cannot be rejected in its current phase".into()); }
        plan.phase = "Rejected".into();
        Ok(())
    })
}

/// @adr ADR-0010.D1
pub fn transition(store: &Store, session_id: i64, task_id: &str, next: &str) -> Result<Plan, String> {
    transition_checked(store, session_id, task_id, next, None)
}

/// @adr ADR-0010.D1
pub(crate) fn transition_at_revision(store: &Store, session_id: i64, task_id: &str, next: &str, expected_revision: u64) -> Result<Plan, String> {
    transition_checked(store, session_id, task_id, next, Some(expected_revision))
}

fn transition_checked(store: &Store, session_id: i64, task_id: &str, next: &str, expected_revision: Option<u64>) -> Result<Plan, String> {
    mutate_plan(store, session_id, |plan| {
        if expected_revision.is_some_and(|revision| plan.revision != revision) { return Err("plan revision mismatch".into()); }
        let index = plan.tasks.iter().position(|task| task.id == task_id).ok_or_else(|| "unknown task".to_string())?;
        let current = plan.tasks[index].status.as_str();
        // @adr ADR-0018.D2
        let valid = matches!((current, next), ("queued", "running") | ("running", "review") | ("review", "running") | ("review", "completed") | ("running", "failed") | ("review", "failed") | ("failed", "queued") | ("review", "queued") | ("queued", "cancelled") | ("running", "cancelled") | ("review", "cancelled"));
        if !valid || !plan.approved || !matches!(plan.phase.as_str(), "Approve" | "Build" | "Review") { return Err("invalid task transition".into()); }
        if next == "running" {
            if !matches!(plan.phase.as_str(), "Approve" | "Build") && !(current == "review" && plan.phase == "Review") { return Err("plan approval required before a task can run".into()); }
            if plan.tasks[index].dependencies.iter().any(|dependency| !plan.tasks.iter().any(|task| task.id == *dependency && task.status == "completed")) { return Err("task dependencies are not complete".into()); }
            plan.phase = "Build".into();
        }
        if current == "failed" && next == "queued" { plan.phase = "Build".into(); }
        if current == "queued" && next != "queued" { plan.tasks_started = true; }
        plan.tasks[index].status = next.into();
        if plan.tasks.iter().all(|task| matches!(task.status.as_str(), "completed" | "failed" | "cancelled")) { plan.phase = "Review".into(); }
        Ok(())
    })
}

/// @adr ADR-0010.D1
pub fn cancel(store: &Store, session_id: i64) -> Result<Plan, String> {
    mutate_plan(store, session_id, |plan| {
        if !plan.approved || !matches!(plan.phase.as_str(), "Approve" | "Build" | "Review") { return Err("plan cannot be cancelled in its current phase".into()); }
        for task in &mut plan.tasks {
            if !matches!(task.status.as_str(), "completed" | "failed" | "cancelled") { task.status = "cancelled".into(); }
        }
        plan.approved = false;
        plan.phase = "Cancelled".into();
        Ok(())
    })
}

/// @adr ADR-0010.D1
pub fn accept(store: &Store, session_id: i64) -> Result<Plan, String> {
    mutate_plan(store, session_id, |plan| {
        if plan.phase != "Review" { return Err("only a plan in Review can be accepted".into()); }
        plan.phase = "Closed".into();
        Ok(())
    })
}
fn auto_approve_small_plan(store: &Store, plan: Plan) -> Result<Plan, String> {
    if store.setting_value("routing.auto_approve")?.and_then(|value| value.as_bool()) != Some(true) { return Ok(plan); }
    let limit = |key| -> Result<Option<usize>, String> {
        Ok(store.setting_value(key)?.and_then(|value| value.as_str().and_then(|s| s.parse::<usize>().ok())).filter(|n| *n > 0))
    };
    let (Some(max_tasks), Some(max_files)) = (limit("routing.auto_approve_max_tasks")?, limit("routing.auto_approve_max_files")?) else { return Ok(plan); };
    if plan.tasks.len() <= 1 || plan.tasks.len() > max_tasks || plan.tasks.iter().any(|task| task.files.is_empty() || task.files.iter().any(|file| {
        file.trim().is_empty() || file.contains(['*', '?', '[', ']'])
    })) { return Ok(plan); }
    let files: std::collections::HashSet<_> = plan.tasks.iter().flat_map(|task| task.files.iter()).collect();
    if files.len() > max_files { return Ok(plan); }
    approve(store, plan.session_id, plan.revision)
}



/// @adr ADR-0010.D1
#[tauri::command]
pub async fn session_propose_plan(store: State<'_, Store>, runner: State<'_, crate::runner::Runner>, session_id: i64, tasks: Vec<PlanTask>) -> Result<Plan, String> {
    let store = store.inner().clone();
    let runner = runner.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let idle = store.load_plan(session_id)?.and_then(|raw| serde_json::from_str::<Plan>(&raw).ok()).filter(settled_direct_run).map(|plan| idle_subagents(&plan)).unwrap_or_default();
        let plan = propose(&store, session_id, tasks)?;
        runner.stop_idle(session_id, &idle);
        auto_approve_small_plan(&store, plan)
    }).await.map_err(|e| e.to_string())?
}
/// @adr ADR-0012.D3
#[tauri::command]
pub async fn session_spawn_subagent(store: State<'_, Store>, runner: State<'_, crate::runner::Runner>, session_id: i64, task: PlanTask) -> Result<Plan, String> {
    let store = store.inner().clone();
    let plan = tauri::async_runtime::spawn_blocking(move || spawn_subagent(&store, session_id, task)).await.map_err(|e| e.to_string())??;
    runner.inner().start(session_id)?;
    Ok(plan)
}
/// Non-empty feedback asks the read-only orchestrator to revise the user's edited tasks; without feedback the
/// edited tasks are saved directly. Both only replace `expected_revision` while it is still unapproved.
/// @adr ADR-0010.D1
/// @adr ADR-0028.D3
#[tauri::command]
pub async fn session_revise_plan(store: State<'_, Store>, runner: State<'_, crate::runner::Runner>, session_id: i64, tasks: Vec<PlanTask>, feedback: Option<String>, expected_revision: i64) -> Result<Plan, String> {
    let expected = u64::try_from(expected_revision).map_err(|_| "plan revision must not be negative".to_string())?;
    if let Some(feedback) = feedback.filter(|text| !text.trim().is_empty()) {
        return runner.inner().clone().revise_plan(session_id, tasks, feedback, expected).await;
    }
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || propose_with(&store, session_id, tasks, ProposeGuard::Revision(expected), None)).await.map_err(|e| e.to_string())?
}
/// Asks the read-only orchestrator for the first plan of `goal` in this session.
/// @adr ADR-0010.D1
/// @adr ADR-0028.D3
#[tauri::command]
pub async fn session_plan_goal(runner: State<'_, crate::runner::Runner>, session_id: i64, goal: String) -> Result<Plan, String> {
    runner.inner().clone().plan_goal(session_id, goal).await
}
/// @adr ADR-0010.D1
#[tauri::command]
pub async fn session_approve_plan(store: State<'_, Store>, session_id: i64, expected_revision: u64) -> Result<Plan, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || approve(&store, session_id, expected_revision)).await.map_err(|e| e.to_string())?
}
/// @adr ADR-0010.D1
#[tauri::command]
pub async fn session_reject_plan(store: State<'_, Store>, session_id: i64) -> Result<Plan, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || reject(&store, session_id)).await.map_err(|e| e.to_string())?
}
/// @adr ADR-0010.D1
pub async fn session_task_transition_with(store: Store, runner: &crate::runner::Runner, session_id: i64, task_id: String, next: String) -> Result<Plan, String> {
    let completed = next == "completed";
    let plan = tauri::async_runtime::spawn_blocking(move || transition(&store, session_id, &task_id, &next)).await.map_err(|e| e.to_string())??;
    if completed {
        if let Err(error) = runner.start(session_id) {
            eprintln!("Failed to auto-start session {session_id} after completion: {error}");
        }
    }
    Ok(plan)
}

/// @adr ADR-0010.D1
#[tauri::command]
pub async fn session_task_transition(store: State<'_, Store>, runner: State<'_, crate::runner::Runner>, session_id: i64, task_id: String, next: String) -> Result<Plan, String> {
    session_task_transition_with(store.inner().clone(), runner.inner(), session_id, task_id, next).await
}

/// @adr ADR-0010.D1
#[tauri::command]
pub async fn session_get_plan(store: State<'_, Store>, session_id: i64) -> Result<Option<Plan>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.load_plan(session_id)?.map(|raw| serde_json::from_str(&raw).map_err(|e| e.to_string())).transpose()).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0010.D1
#[tauri::command]
pub async fn session_cancel_plan(runner: State<'_, crate::runner::Runner>, session_id: i64) -> Result<Plan, String> {
    let runner = runner.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runner.cancel_session(session_id)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0010.D1
#[tauri::command]
pub async fn session_accept_plan(runner: State<'_, crate::runner::Runner>, session_id: i64) -> Result<Plan, String> {
    let runner = runner.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runner.accept_session(session_id)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0010.D1
/// @adr ADR-0019.D2
#[tauri::command]
pub async fn session_create(store: State<'_, Store>, title: String, project_id: i64, workspace_path: Option<String>, opt_in_worktree: bool) -> Result<SessionSummary, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = store.project_root(project_id)?;
        if opt_in_worktree && !crate::project::is_git_repo(std::path::Path::new(&root)) { return Err("Not a git repository: worktree isolation is unavailable".into()); }
        let workspace_path = workspace_path.unwrap_or(root);
        store.create_named_session(&title, project_id, &workspace_path, opt_in_worktree)
    }).await.map_err(|e| e.to_string())?
}


/// @adr ADR-0010.D1
#[tauri::command]
pub async fn session_list(store: State<'_, Store>) -> Result<Vec<SessionSummary>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.list_sessions()).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0010.D1
/// @adr ADR-0019.D2
#[tauri::command]
pub async fn session_set_worktree(store: State<'_, Store>, id: i64, enabled: bool) -> Result<SessionSummary, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if enabled {
            let root: String = store.connection()?.query_row("SELECT projects.root_path FROM sessions JOIN projects ON projects.id = sessions.project_id WHERE sessions.id = ?1", [id], |row| row.get(0)).map_err(|e| e.to_string())?;
            if !crate::project::is_git_repo(std::path::Path::new(&root)) { return Err("Not a git repository: worktree isolation is unavailable".into()); }
        }
        store.set_session_worktree(id, enabled)
    }).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0020.D2
#[tauri::command]
pub async fn session_set_concise(store: State<'_, Store>, session_id: i64, enabled: bool) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.set_session_concise(session_id, enabled)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0021.D2
#[tauri::command]
pub async fn session_set_model(store: State<'_, Store>, session_id: i64, model_id: Option<String>) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.set_session_model(session_id, model_id.as_deref())).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0022.D1
#[tauri::command]
pub async fn session_set_effort(store: State<'_, Store>, session_id: i64, effort: Option<String>) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.set_session_effort(session_id, effort.as_deref())).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0010.D1
#[tauri::command]
pub async fn session_set_harness(store: State<'_, Store>, session_id: i64, harness: Option<String>) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.set_session_harness(session_id, harness.as_deref())).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0011.D1
#[tauri::command]
pub async fn session_set_team(store: State<'_, Store>, session_id: i64, team_id: Option<String>) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.set_session_team(session_id, team_id.as_deref())).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0037.D5
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub kind: String,
    pub session_id: Option<i64>,
    pub project_id: Option<i64>,
    pub text: String,
    pub project_name: Option<String>,
}

fn search(store: &Store, query: &str) -> Result<Vec<SearchResult>, String> {
    let conn = store.connection()?;
    let words = query.split_whitespace().map(|word| format!("\"{}\"*", word.replace('"', "\"\""))).collect::<Vec<_>>().join(" AND ");
    let sql = if words.is_empty() {
        "SELECT 'session', s.id, s.project_id, s.title, p.name FROM sessions s LEFT JOIN projects p ON p.id = s.project_id WHERE s.archived = 0 ORDER BY COALESCE((SELECT e.created_at FROM events e WHERE e.session_id = s.id ORDER BY e.created_at DESC LIMIT 1), s.created_at) DESC, s.id DESC LIMIT 30"
    } else {
        "SELECT i.source, CASE WHEN i.source = 'session' THEN s.id WHEN i.source = 'message' THEN e.session_id ELSE NULL END, COALESCE(s.project_id, es.project_id, p.id), i.content, COALESCE(sp.name, ep.name, p.name)
         FROM search_index i
         LEFT JOIN sessions s ON i.source = 'session' AND s.id = i.source_id
         LEFT JOIN projects sp ON sp.id = s.project_id
         LEFT JOIN events e ON i.source = 'message' AND e.id = i.source_id
         LEFT JOIN sessions es ON es.id = e.session_id
         LEFT JOIN projects ep ON ep.id = es.project_id
         LEFT JOIN projects p ON i.source = 'project' AND p.id = i.source_id
         WHERE search_index MATCH ?1 AND (i.source = 'project' OR s.archived = 0 OR es.archived = 0)
         ORDER BY rank LIMIT 50"
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let map = |row: &rusqlite::Row<'_>| Ok(SearchResult { kind: row.get(0)?, session_id: row.get(1)?, project_id: row.get(2)?, text: row.get(3)?, project_name: row.get(4)? });
    let rows = if words.is_empty() { stmt.query_map([], map) } else { stmt.query_map([words], map) }.map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// @adr ADR-0037.D5
#[tauri::command]
pub async fn session_search(store: State<'_, Store>, query: String) -> Result<Vec<SearchResult>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || search(&store, &query)).await.map_err(|e| e.to_string())?
}

fn rename(store: &Store, id: i64, title: &str) -> Result<(), String> {
    let title = title.trim();
    if title.is_empty() { return Err("Session name cannot be empty".into()); }
    let mut conn = store.connection()?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    if tx.execute("UPDATE sessions SET title = ?2 WHERE id = ?1", rusqlite::params![id, title]).map_err(|e| e.to_string())? == 0 { return Err("unknown session".into()); }
    tx.execute("INSERT INTO session_title_state (session_id, custom) VALUES (?1, 1) ON CONFLICT(session_id) DO UPDATE SET custom = 1", [id]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

fn archive(store: &Store, id: i64, archived: bool) -> Result<(), String> {
    let conn = store.connection()?;
    let sql = if archived {
        "UPDATE sessions SET archived_previous_state = CASE WHEN archived = 0 THEN state ELSE archived_previous_state END, state = 'closed', archived = 1 WHERE id = ?1"
    } else {
        "UPDATE sessions SET state = CASE WHEN archived = 1 THEN COALESCE(archived_previous_state, state) ELSE state END, archived_previous_state = NULL, archived = 0 WHERE id = ?1"
    };
    if conn.execute(sql, [id]).map_err(|e| e.to_string())? == 0 { return Err("unknown session".into()); }
    Ok(())
}

pub(crate) fn set_sticky(store: &Store, id: i64, sticky: bool) -> Result<(), String> {
    let conn = store.connection()?;
    if conn.execute("UPDATE sessions SET sticky = ?2 WHERE id = ?1", rusqlite::params![id, sticky as i64]).map_err(|e| e.to_string())? == 0 {
        return Err("unknown session".into());
    }
    Ok(())
}

pub(crate) fn delete(store: &Store, id: i64) -> Result<(), String> {
    use rusqlite::OptionalExtension;
    let mut conn = store.connection()?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let state: Option<String> = tx.query_row("SELECT state FROM sessions WHERE id = ?1", [id], |row| row.get(0)).optional().map_err(|e| e.to_string())?;
    if state.is_none() { return Err("unknown session".into()); }
    let active: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM tasks WHERE session_id = ?1 AND state IN ('running', 'review')) OR EXISTS(SELECT 1 FROM session_plans, json_each(session_plans.plan, '$.tasks') WHERE session_id = ?1 AND json_extract(json_each.value, '$.status') IN ('running', 'review'))", [id], |row| row.get(0)).map_err(|e| e.to_string())?;
    if active { return Err("Cannot delete a session with active tasks".into()); }
    for table in ["task_dependencies", "events", "tasks", "session_plans", "session_title_state", "worktree_claims", "session_prs"] {
        tx.execute(&format!("DELETE FROM {table} WHERE session_id = ?1"), [id]).map_err(|e| e.to_string())?;
    }
    tx.execute("DELETE FROM sessions WHERE id = ?1", [id]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

/// @adr ADR-0037.D6
#[tauri::command]
pub async fn session_rename(store: State<'_, Store>, session_id: i64, title: String) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || rename(&store, session_id, &title)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0037.D6
#[tauri::command]
pub async fn session_archive(store: State<'_, Store>, session_id: i64, archived: bool) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || archive(&store, session_id, archived)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0081.D1
#[tauri::command]
pub async fn session_set_sticky(store: State<'_, Store>, session_id: i64, sticky: bool) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || set_sticky(&store, session_id, sticky)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0037.D6
#[tauri::command]
pub async fn session_delete(store: State<'_, Store>, session_id: i64) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || delete(&store, session_id)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "session_test.rs"]
mod tests;

#[cfg(test)]
#[path = "approval_policy_test.rs"]
mod approval_policy_tests;
