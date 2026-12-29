// @adr ADR-0017.D1
// @adr ADR-0026.D1
// @adr ADR-0020.D1
// @adr ADR-0020.D2
// @adr ADR-0021.D1
// @adr ADR-0021.D2
// @adr ADR-0011.D1
// @adr ADR-0022.D1
// @adr ADR-0037.D6
// @adr ADR-0030.D2
// @adr ADR-0012.D7
// @adr ADR-0045.D2
// @adr ADR-0045.D4
// @adr ADR-0018.D5
// @adr ADR-0049.D1
// @adr ADR-0049.D2
// @adr ADR-0049.D3
mod notify;
// @adr ADR-0044.D1
// @adr ADR-0013.D4
// @adr ADR-0022.D3
pub(crate) mod events;
// @adr ADR-0028.D3
mod orchestrator;
// @adr ADR-0012.D9
mod orchestration;
// @adr ADR-0079.D2
pub mod permissions;
use crate::{agent, db::Store, session::{self, Plan, PlanTask}, workspace};
use agent_client_protocol::{AcpAgent, AcpAgentConfig, Agent, Client, LineDirection, schema::ProtocolVersion};
use agent_client_protocol::v1::{
    ConnectionTo,
    schema::{
        CancelNotification, ClientCapabilities, ClientSessionCapabilities, CloseSessionRequest,
        CompactionCapabilities, ContentBlock, Implementation, InitializeRequest,
        McpServer, McpServerHttp, NewSessionRequest, PermissionOptionId, PermissionOptionKind, PromptRequest,
        RequestPermissionOutcome, RequestPermissionRequest, RequestPermissionResponse,
        SelectedPermissionOutcome, SessionConfigId, SessionConfigKind, SessionConfigOption,
        SessionConfigOptionCategory, SessionConfigOptionValue, SessionConfigSelectOption,
        SessionConfigSelectOptions, SessionConfigValueId, SessionId, SessionMode, SessionModeId,
        SessionNotification, SetSessionConfigOptionRequest, SetSessionModeRequest, StopReason,
        TextContent,
    },
};
use events::{Emit, EventWriter, StreamEmit};
use serde::Serialize;
use serde_json::json;
use std::{collections::{HashMap, HashSet, VecDeque}, path::PathBuf, sync::{Arc, Mutex, atomic::{AtomicBool, AtomicU64, Ordering}}, time::Duration};
use tauri::{Emitter, Manager, State};
use tokio::sync::{mpsc, oneshot, watch};
use tauri_plugin_updater::UpdaterExt;

/// Live agents per harness when `harness.<id>.concurrency` is unset, and for custom harnesses (ADR-0083.D1).
const DEFAULT_HARNESS_LIMIT: usize = 3;
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(120);
const STOP_GRACE: Duration = Duration::from_secs(2);
/// How long a sub-agent waits for its handoff brief before falling back (ADR-0049.D2).
const BRIEF_TIMEOUT: Duration = Duration::from_secs(30);

type TaskKey = (i64, String);

#[derive(Default)]
struct PermissionMeta {
    harness: String,
    operation: String,
    raw_command: Option<String>,
    command_prefix: Option<Vec<String>>,
    project_id: Option<i64>,
    is_mcp: bool,
}

struct PendingPermission {
    allow: Option<PermissionOptionId>,
    deny: Option<PermissionOptionId>,
    allow_always: Option<PermissionOptionId>,
    tool_id: String,
    content: Option<serde_json::Value>,
    meta: PermissionMeta,
    answer: oneshot::Sender<RequestPermissionOutcome>,
}

// Call with pending locked before events, matching respond and cleanup.
fn supersede_permissions(pending: &mut HashMap<String, PendingPermission>, events: &mut EventWriter, tool_id: &str, content: Option<&serde_json::Value>, terminal: bool) -> Result<(), String> {
    let ids: Vec<_> = pending.iter().filter(|(_, permission)| permission.tool_id == tool_id && (terminal || content.is_some_and(|content| permission.content.as_ref() != Some(content))))
        .map(|(id, _)| id.clone()).collect();
    let superseded = !ids.is_empty();
    let mut failure = None;
    for id in ids {
        let permission = pending.remove(&id).expect("permission remains pending under lock");
        if let Err(error) = events.append("permission_resolved", json!({"request_id": id, "decision": "cancelled"})) { if failure.is_none() { failure = Some(error); } }
        let _ = permission.answer.send(RequestPermissionOutcome::Cancelled);
    }
    if superseded && !pending.values().any(|permission| permission.tool_id == tool_id) { events.discard_diffs(tool_id); }
    failure.map_or(Ok(()), Err)
}

struct QueuedPermission {
    tool_id: String,
    content: Option<serde_json::Value>,
    superseded: Arc<AtomicBool>,
}

fn supersede_queued(queued: &mut [QueuedPermission], tool_id: &str, content: Option<&serde_json::Value>, terminal: bool) {
    for permission in queued.iter().filter(|permission| permission.tool_id == tool_id && (terminal || content.is_some_and(|value| permission.content.as_ref() != Some(value)))) {
        permission.superseded.store(true, Ordering::Relaxed);
    }
}
struct TitleSessionGuard {
    session_id: Option<SessionId>,
    title_map: Arc<Mutex<HashMap<SessionId, Arc<Mutex<String>>>>>,
    connection: ConnectionTo<Agent>,
    completed: bool,
}

impl Drop for TitleSessionGuard {
    fn drop(&mut self) {
        if let Some(id) = self.session_id.take() {
            self.title_map.lock().unwrap().remove(&id);
            if !self.completed {
                let _ = self.connection.send_notification(CancelNotification::new(id));
            }
        }
    }
}

type SideBuffers = Arc<Mutex<HashMap<SessionId, Arc<Mutex<String>>>>>;

/// Picks the harness's cheap model from a side session's advertised model options, if any.
fn cheap_model_option(configs: &[SessionConfigOption], harness: &str) -> Option<(SessionConfigId, SessionConfigValueId)> {
    let model_cfg = configs.iter().find(|c| c.category == Some(SessionConfigOptionCategory::Model))?;
    let SessionConfigKind::Select(select) = &model_cfg.kind else { return None };
    let opts: Vec<&SessionConfigSelectOption> = match &select.options {
        SessionConfigSelectOptions::Ungrouped(o) => o.iter().collect(),
        SessionConfigSelectOptions::Grouped(g) => g.iter().flat_map(|grp| grp.options.iter()).collect(),
        _ => Vec::new(),
    };
    let h = harness.to_lowercase();
    opts.into_iter().find(|opt| {
        let text = format!("{} {}", opt.value.0, opt.name).to_lowercase();
        let desc = opt.description.as_deref().unwrap_or("").to_lowercase();
        if h.contains("claude") { text.contains("haiku") } else if h.contains("codex") { text.contains("luna") } else if h.contains("opencode") { text.contains("free") || desc.contains("free") } else { false }
    }).map(|chosen| (model_cfg.id.clone(), chosen.value.clone()))
}

/// Sends one prompt on a throwaway side session that uses the harness's cheap model and returns the
/// streamed reply. The side session's notifications never reach the event log and its permission requests
/// are cancelled; it is closed afterwards when the agent supports `session/close`.
/// @adr ADR-0018.D5
/// @adr ADR-0049.D2
async fn side_prompt(connection: ConnectionTo<Agent>, cwd: PathBuf, harness: String, buffers: SideBuffers, text: String) -> Result<String, String> {
    let mut guard = TitleSessionGuard { session_id: None, title_map: buffers.clone(), connection: connection.clone(), completed: false };
    let side = connection.send_request(NewSessionRequest::new(cwd)).block_task().await.map_err(|e| e.to_string())?;
    let buf = Arc::new(Mutex::new(String::new()));
    buffers.lock().unwrap().insert(side.session_id.clone(), buf.clone());
    guard.session_id = Some(side.session_id.clone());
    if let Some((config_id, value)) = side.config_options.as_deref().and_then(|configs| cheap_model_option(configs, &harness)) {
        let _ = connection.send_request(SetSessionConfigOptionRequest::new(side.session_id.clone(), config_id, SessionConfigOptionValue::from(value))).block_task().await;
    }
    let result = connection.send_request(PromptRequest::new(side.session_id.clone(), vec![ContentBlock::Text(TextContent::new(text))])).block_task().await;
    guard.completed = true;
    drop(guard);
    let reply = buf.lock().unwrap().clone();
    // Closing is best effort and never delays the caller; agents without `session/close` simply reject it.
    let closing = connection.clone();
    let side_id = side.session_id.clone();
    tauri::async_runtime::spawn(async move { let _ = tokio::time::timeout(Duration::from_secs(5), closing.send_request(CloseSessionRequest::new(side_id)).block_task()).await; });
    // Some agents end a side prompt with an error after streaming a usable reply; keep what arrived.
    if reply.trim().is_empty() { result.map_err(|e| e.to_string())?; }
    Ok(reply)
}

struct ActiveSession {
    session_id: SessionId,
    connection: ConnectionTo<Agent>,
    available_modes: Vec<SessionMode>,
    native_modes: bool,
    mode_config_id: Option<SessionConfigId>,
    current_mode: Option<String>,
    mode_revision: u64,
    model_config_id: Option<SessionConfigId>,
    available_models: Vec<crate::agent::ModelOption>,
    current_model: Option<String>,
    model_revision: u64,
    initial_model: Option<String>,
    effort: Option<agent::EffortCatalog>,
    initial_effort: Option<String>,
    effort_applied: bool,
    effort_pending: bool,
}

struct QueuedItem {
    id: String,
    text: String,
    subagent_result: bool,
}

struct SendQueue {
    messages: VecDeque<QueuedItem>,
    closed: bool,
}

struct TaskControl {
    events: Arc<Mutex<EventWriter>>,
    pending: Mutex<HashMap<String, PendingPermission>>,
    active_session: Mutex<Option<ActiveSession>>,
    send_queue: Mutex<SendQueue>,
    turn_started: Mutex<Option<std::time::Instant>>,
    #[cfg(test)]
    dequeue_hook: Mutex<Option<(std::sync::mpsc::Sender<()>, std::sync::mpsc::Receiver<()>)>>,
    prompt_notify: Arc<tokio::sync::Notify>,
    abort: Mutex<Option<tokio::task::AbortHandle>>,
    preserve_worktree: AtomicBool,
    /// Set only by a user Stop: the task's worktree and branch stay on disk until the session is cancelled or closed.
    keep_worktree: AtomicBool,
    revision: u64,
    stop: watch::Sender<bool>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TeamStepStatus {
    step_index: usize,
    step: crate::teams::TeamStep,
    reason: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningTeamStatus {
    session_id: i64,
    task_id: String,
    team_id: String,
    team_name: String,
    active: Option<TeamStepStatus>,
    skipped: Vec<TeamStepStatus>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamRuntimeSnapshot {
    tasks: Vec<RunningTeamStatus>,
    orchestrating: bool,
    unattributed_tasks: bool,
}

struct Registry {
    running: HashMap<TaskKey, Arc<TaskControl>>,
    team_status: HashMap<TaskKey, RunningTeamStatus>,
    sessions: HashSet<i64>,
    /// Sessions with an orchestrator call in flight; at most one per session.
    orchestrating: HashMap<i64, Arc<tokio::sync::Notify>>,
    /// Idle agents stopped to free a harness slot for waiting work; they stay in `review` and resume on the next message (ADR-0083.D1).
    evicted: HashSet<TaskKey>,
    shutting_down: bool,
}

/// Live agents per harness, and which task holds each slot so a full harness can evict its own idle agent (ADR-0083.D1).
#[derive(Default)]
struct HarnessSlots { active: Mutex<HashMap<String, usize>>, holders: Mutex<HashMap<TaskKey, String>>, changed: tokio::sync::Notify }

struct HarnessPermit { slots: Arc<HarnessSlots>, id: String, holder: Option<TaskKey> }
impl Drop for HarnessPermit {
    fn drop(&mut self) {
        if let Ok(mut active) = self.slots.active.lock() {
            if let Some(count) = active.get_mut(&self.id) { *count -= 1; }
        }
        if let Some(holder) = &self.holder {
            if let Ok(mut holders) = self.slots.holders.lock() { holders.remove(holder); }
        }
        self.slots.changed.notify_waiters();
    }
}

/// The task waiting for a harness slot, so the wait is recorded in its event log (ADR-0083.D2).
struct SlotWaiter<'a> { key: TaskKey, control: &'a Arc<TaskControl>, text: &'a str }

enum Incoming {
    Update(SessionNotification),
    Permission(RequestPermissionRequest, Box<dyn FnOnce(RequestPermissionOutcome) + Send>, Arc<AtomicBool>),
    Stderr(String),
    Flush(oneshot::Sender<()>),
}

/// @adr ADR-0017.D1
#[derive(Clone)]
pub struct Runner {
    store: Store,
    emit: Emit,
    stream_emit: StreamEmit,
    title_emit: Arc<dyn Fn(i64, &str) + Send + Sync>,
    registry: Arc<Mutex<Registry>>,
    worktree_gate: Arc<Mutex<()>>,
    result_gate: Arc<Mutex<()>>,
    app: Option<tauri::AppHandle>,
    harness_slots: Arc<HarnessSlots>,
    launch: Arc<dyn Fn(&str) -> Option<agent::LaunchSpec> + Send + Sync>,
    handshake_timeout: Duration,
    orchestrate_timeout: Duration,
    /// Tools the main agent uses to start and watch sub-agents (ADR-0012.D9).
    orchestration: Arc<orchestration::Orchestration>,
    data_dir: Option<std::path::PathBuf>,
    audit: Option<crate::mcp::audit::AuditStore>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct EventNotice { session_id: i64, event_id: i64 }

impl Runner {
    fn cleanup_worktree(&self, session_id: i64, workspace_path: &str, task: &PlanTask) -> Result<(), String> {
        let repo = std::path::Path::new(workspace_path);
        if !task.worktree || !crate::project::is_git_repo(repo) { return Ok(()); }
        if matches!(task.status.as_str(), "review" | "cancelled" | "failed") { return Ok(()); }
        let _lease = workspace::lock_task(repo, &task.id)?;
        let _repository_lock = workspace::lock_repository(repo)?;
        self.with_lock_guard_task(repo, &task.id, || {
            if workspace::task_worktree(repo, &task.id)?.is_none() { return Ok(()); }
            if workspace::session_worktree(&self.store, session_id, repo, &task.id)?.is_none() { return Ok(()); }
            let database: String = self.store.connection()?.query_row("PRAGMA database_list", [], |row| row.get(2)).map_err(|e| e.to_string())?;
            let data_dir = std::path::Path::new(&database).parent().filter(|path| !path.as_os_str().is_empty()).ok_or("Cannot determine app data directory for worktree backup")?;
            workspace::cleanup(repo, &task.id, data_dir, true)
        })
    }
    fn inspect_preserved_worktree(&self, session_id: i64, workspace_path: &str, task: &PlanTask) -> Result<(), String> {
        let repo = std::path::Path::new(workspace_path);
        if !task.worktree || task.status == "review" || !crate::project::is_git_repo(repo) { return Ok(()); }
        let _lease = workspace::lock_task(repo, &task.id)?;
        let _repository_lock = workspace::lock_repository(repo)?;
        self.with_lock_guard_task(repo, &task.id, || {
            if workspace::task_worktree(repo, &task.id)?.is_some() {
                workspace::session_worktree(&self.store, session_id, repo, &task.id)?;
            }
            Ok(())
        })
    }
    fn cleanup_inactive_worktrees(&self, session_id: i64, plan: &Plan, running: &[String], preserve: bool) {
        let workspace_path = self.store.list_sessions().and_then(|sessions| sessions.into_iter().find(|item| item.id == session_id).map(|item| item.workspace_path).ok_or_else(|| "unknown session".into()));
        for task in &plan.tasks {
            if running.contains(&task.id) { continue; }
            let result = workspace_path.as_ref().map_err(Clone::clone).and_then(|path| {
                if preserve { self.inspect_preserved_worktree(session_id, path, task) }
                else { self.cleanup_worktree(session_id, path, task) }
            });
            if let Err(error) = result {
                let events = EventWriter::new(self.store.clone(), session_id, task.id.clone(), self.emit.clone());
                if let Err(emit_error) = events.append("agent_log", json!({"level": "error", "text": format!("Worktree cleanup failed: {error}")})) { eprintln!("Worktree cleanup failed: {error}; unable to record error: {emit_error}"); }
            }
        }
    }


    /// @adr ADR-0017.D1
    pub fn new(store: Store, app: tauri::AppHandle) -> Self {
        let app_title = app.clone();
        let app_events = app.clone();
        let app_stream = app.clone();
        let mut runner = Self::with_emitters(
            store,
            Arc::new(move |session_id, event_id| {
                let _ = app_events.emit("runner:event", EventNotice { session_id, event_id });
            }),
            Arc::new(move |session_id, title| {
                let _ = app_title.emit("session:title", serde_json::json!({ "sessionId": session_id, "title": title }));
            }),
        );
        runner.stream_emit = Arc::new(move |notice| {
            let _ = app_stream.emit("runner:stream", notice);
        });
        runner.app = Some(app);
        runner
    }

    #[cfg(test)]
    pub(crate) fn with_emitter(store: Store, emit: Emit) -> Self {
        Self::with_emitters(store, emit, Arc::new(|_, _| {}))
    }

    pub(crate) fn with_emitters(store: Store, emit: Emit, title_emit: Arc<dyn Fn(i64, &str) + Send + Sync>) -> Self {
        Self {
            store: store.clone(),
            emit,
            stream_emit: Arc::new(|_| {}),
            title_emit,
            app: None,
            registry: Arc::new(Mutex::new(Registry { running: HashMap::new(), team_status: HashMap::new(), sessions: HashSet::new(), orchestrating: HashMap::new(), evicted: HashSet::new(), shutting_down: false })),
            worktree_gate: Arc::new(Mutex::new(())),
            result_gate: Arc::new(Mutex::new(())),
            harness_slots: Arc::new(HarnessSlots::default()),
            launch: {
                let launch_store = store.clone();
                Arc::new(move |id| {
                    if !launch_store.harness_enabled(id).ok()? { return None; }
                    let overrides = launch_store.harness_overrides().ok()?;
                    let path = std::env::var_os("PATH").unwrap_or_default();
                    agent::launch_spec(id, &path, &overrides).or_else(|| agent::custom_launch_for(&launch_store, id, &path).ok().flatten())
                })
            },
            handshake_timeout: HANDSHAKE_TIMEOUT,
            orchestrate_timeout: orchestrator::ORCHESTRATE_TIMEOUT,
            orchestration: Arc::new(orchestration::Orchestration::default()),
            data_dir: None,
            audit: None,
        }
    }

    pub fn set_data_dir(&mut self, dir: std::path::PathBuf) {
        self.data_dir = Some(dir);
    }

    pub fn set_audit(&mut self, audit: crate::mcp::audit::AuditStore) {
        self.audit = Some(audit);
    }

    pub(crate) fn resolved_data_dir(&self) -> Result<std::path::PathBuf, String> {
        if let Some(dir) = &self.data_dir {
            return Ok(dir.clone());
        }
        let conn = self.store.connection()?;
        let database: String = conn
            .query_row("PRAGMA database_list", [], |row| row.get(2))
            .map_err(|e| e.to_string())?;
        let parent = std::path::Path::new(&database)
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .ok_or_else(|| "cannot determine app data directory".to_string())?;
        Ok(parent.to_path_buf())
    }

    /// @adr ADR-0017.D1
    // After a hard kill or crash, old agent process groups may survive; recovery only fixes task state.
    pub fn recover(&self) -> Result<(), String> {
        for summary in self.store.list_sessions()? {
            let plan = match self.plan(summary.id) {
                Ok(plan) => plan,
                Err(error) => { eprintln!("Failed to recover session {}: {error}", summary.id); continue; }
            };
            if let Some(plan) = plan {
                for task in plan.tasks.iter().filter(|task| matches!(task.status.as_str(), "running" | "review")) {
                    let result = session::transition_at_revision(&self.store, summary.id, &task.id, "failed", plan.revision)
                        .and_then(|_| EventWriter::new(self.store.clone(), summary.id, task.id.clone(), self.emit.clone())
                            .append("task_state", json!({"status": "failed", "reason": "interrupted"})).map(|_| ()));
                    if let Err(error) = result { eprintln!("Failed to recover session {} task {}: {error}", summary.id, task.id); }
                }
            }
        }
        Ok(())
    }

    #[cfg(test)]
    async fn reserve_harness(&self, id: &str, stop: watch::Receiver<bool>) -> Result<Option<HarnessPermit>, String> {
        self.reserve_slot(id, stop, None).await
    }

    fn harness_limit(&self, id: &str) -> Result<usize, String> {
        Ok(if matches!(id, "claude" | "codex" | "omp" | "opencode" | "pi" | "agy") {
            self.store.setting_value(&format!("harness.{id}.concurrency"))?.and_then(|value| value.as_str().and_then(|s| s.parse::<usize>().ok())).filter(|n| *n > 0).unwrap_or(DEFAULT_HARNESS_LIMIT)
        } else { DEFAULT_HARNESS_LIMIT })
    }

    /// Reserves a slot on the harness. A full harness first evicts its own longest-idle agent, one at a time,
    /// and a waiting task records why it waits until the slot is reserved or the wait ends.
    /// @adr ADR-0083.D1 @adr ADR-0083.D2
    async fn reserve_slot(&self, id: &str, mut stop: watch::Receiver<bool>, waiter: Option<SlotWaiter<'_>>) -> Result<Option<HarnessPermit>, String> {
        let mut announced = false;
        let mut evicting: Option<TaskKey> = None;
        let finish_wait = |announced: bool| {
            if let (true, Some(waiter)) = (announced, waiter.as_ref()) {
                if let Ok(events) = waiter.control.events.lock() { let _ = events.append("task_waiting", json!({"waiting": false, "harness": id})); }
            }
        };
        loop {
            if *stop.borrow() { finish_wait(announced); return Ok(None); }
            let limit = self.harness_limit(id)?;
            let notified = self.harness_slots.changed.notified();
            let running = {
                let mut active = self.harness_slots.active.lock().map_err(|_| "harness concurrency state unavailable")?;
                let count = active.entry(id.to_owned()).or_insert(0);
                if *count < limit {
                    *count += 1;
                    let holder = waiter.as_ref().map(|waiter| waiter.key.clone());
                    if let Some(key) = &holder {
                        self.harness_slots.holders.lock().map_err(|_| "harness concurrency state unavailable")?.insert(key.clone(), id.to_owned());
                    }
                    drop(active);
                    finish_wait(announced);
                    return Ok(Some(HarnessPermit { slots: self.harness_slots.clone(), id: id.to_owned(), holder }));
                }
                *count
            };
            if let Some(waiter) = waiter.as_ref() {
                if !announced {
                    announced = true;
                    let events = waiter.control.events.lock().map_err(|_| "event lock poisoned")?;
                    events.append("task_waiting", json!({"waiting": true, "harness": id, "running": running, "limit": limit, "text": waiter.text}))?;
                }
                let pending = evicting.as_ref().is_some_and(|key| self.registry.lock().map(|registry| registry.running.contains_key(key)).unwrap_or(false));
                if !pending { evicting = self.evict_idle(id, &waiter.key); }
            }
            tokio::select! { _ = notified => {}, _ = stop.changed() => {}, _ = tokio::time::sleep(Duration::from_secs(1)) => {} }
        }
    }

    fn plan(&self, id: i64) -> Result<Option<Plan>, String> {
        self.store.load_plan(id)?.map(|raw| serde_json::from_str(&raw).map_err(|e| e.to_string())).transpose()
    }
    fn protected_worktrees(&self, mut protected: HashSet<String>) -> Result<HashSet<String>, String> {
        for session in self.store.list_sessions()? {
            if let Some(plan) = self.plan(session.id)? {
                protected.extend(plan.tasks.into_iter().filter(|task| matches!(task.status.as_str(), "queued" | "running" | "review" | "failed")).map(|task| task.id));
            }
        }
        Ok(protected)
    }

    fn prune_candidates(&self, repo_path: &str) -> Result<Vec<workspace::Worktree>, String> {
        let _repository_lock = workspace::lock_repository(std::path::Path::new(repo_path))?;
        let running = self.registry.lock().map_err(|_| "runner lock poisoned")?.running.keys().map(|(_, id)| id.clone()).collect();
        let protected = self.protected_worktrees(running)?;
        workspace::prune_candidates(std::path::Path::new(repo_path), &protected)
    }

    fn prune_worktrees(&self, repo_path: &str, confirmed: &[workspace::ConfirmedWorktree]) -> Result<workspace::PruneResult, String> {
        let database: String = self.store.connection()?.query_row("PRAGMA database_list", [], |row| row.get(2)).map_err(|e| e.to_string())?;
        let data_dir = std::path::Path::new(&database).parent().filter(|path| !path.as_os_str().is_empty()).ok_or("Cannot determine app data directory for worktree backup")?;
        workspace::prune(self, std::path::Path::new(repo_path), confirmed, data_dir)
    }


    /// @adr ADR-0017.D1
    pub(crate) fn start(&self, session_id: i64) -> Result<Vec<String>, String> {
        {
            let mut registry = self.registry.lock().map_err(|_| "runner lock poisoned")?;
            if registry.shutting_down { return Err("runner is shutting down".into()); }
            let plan = self.plan(session_id)?.ok_or("plan does not exist")?;
            if !plan.approved { return Err("plan is not approved".into()); }
            registry.sessions.insert(session_id);
        }
        self.schedule(session_id)
    }

    fn schedule(&self, session_id: i64) -> Result<Vec<String>, String> {
        let _worktree_gate = self.worktree_gate.lock().map_err(|_| "worktree scheduling lock poisoned")?;
        let mut registry = self.registry.lock().map_err(|_| "runner lock poisoned")?;
        if registry.shutting_down || !registry.sessions.contains(&session_id) { return Ok(Vec::new()); }
        let plan = self.plan(session_id)?.ok_or("plan does not exist")?;
        if !plan.approved { return Ok(Vec::new()); }
        let workspace_path = self.store.list_sessions()?.into_iter().find(|s| s.id == session_id).ok_or("unknown session")?.workspace_path;
        let mut registered_notices = Vec::new();
        let result = (|| -> Result<Vec<String>, String> {
        let mut started = Vec::new();
        // ADR-0083.D1: no app-wide cap; each started task reserves a slot on its harness before it launches.
        for task in plan.tasks.iter().filter(|task| task.status == "queued") {
            if registry.running.keys().any(|(id, running_task)| *id == session_id && *running_task == task.id) { continue; }
            if task.dependencies.iter().any(|id| !plan.tasks.iter().any(|item| item.id == *id && item.status == "completed")) { continue; }
            session::transition_at_revision(&self.store, session_id, &task.id, "running", plan.revision)?;
            let events = Arc::new(Mutex::new(EventWriter::new(self.store.clone(), session_id, task.id.clone(), self.emit.clone()).with_stream_emit(self.stream_emit.clone())));
            let event_id = self.store.append_event(session_id, None, "task_state", json!({"plan_task_id": task.id, "status": "running"}))?;
            let (stop, receiver) = watch::channel(false);
            let control = Arc::new(TaskControl {
                events,
                pending: Mutex::new(HashMap::new()),
                #[cfg(test)]
                dequeue_hook: Mutex::new(None),
                active_session: Mutex::new(None),
                send_queue: Mutex::new(SendQueue { messages: VecDeque::new(), closed: false }),
                turn_started: Mutex::new(Some(std::time::Instant::now())),
                prompt_notify: Arc::new(tokio::sync::Notify::new()),
                abort: Mutex::new(None),
                preserve_worktree: AtomicBool::new(false),
                keep_worktree: AtomicBool::new(false),
                revision: plan.revision,
                stop,
            });
            registry.running.insert((session_id, task.id.clone()), control.clone());
            registered_notices.push(event_id);
            started.push(task.id.clone());
            let runner = self.clone();
            let task = task.clone();
            let workspace_path = workspace_path.clone();
            let task_control = control.clone();
            let handle = tauri::async_runtime::spawn(async move { runner.run_task(session_id, task, workspace_path, task_control, receiver).await; });
            *control.abort.lock().map_err(|_| "runner task lock poisoned")? = Some(handle.inner().abort_handle());
        }
        Ok(started)
        })();
        drop(registry);
        drop(_worktree_gate);
        for event_id in registered_notices { (self.emit)(session_id, event_id); }
        result
    }

    /// Stops the longest-idle agent of `harness` parked in `review`, sub-agents before main agents, so a waiting task
    /// can take its slot. Its task stays in `review` and resumes from the session transcript on the next message.
    /// Returns the evicted task, if any.
    /// @adr ADR-0083.D1
    fn evict_idle(&self, harness: &str, waiting: &TaskKey) -> Option<TaskKey> {
        let holders: HashSet<TaskKey> = self.harness_slots.holders.lock().ok()?.iter().filter(|(key, id)| id.as_str() == harness && *key != waiting).map(|(key, _)| key.clone()).collect();
        let mut registry = self.registry.lock().ok()?;
        let mut idle: Vec<(bool, std::time::Instant, TaskKey, Arc<TaskControl>)> = Vec::new();
        for (key, control) in registry.running.iter() {
            if !holders.contains(key) || registry.evicted.contains(key) || *control.stop.borrow() { continue; }
            let Some(task) = self.plan(key.0).ok().flatten().and_then(|plan| plan.tasks.into_iter().find(|task| task.id == key.1)) else { continue; };
            if task.status != "review" { continue; }
            let since = control.turn_started.lock().ok().and_then(|turn| *turn).unwrap_or_else(std::time::Instant::now);
            idle.push((!session::is_sub_agent(&task), since, key.clone(), control.clone()));
        }
        idle.sort_by_key(|(is_main, since, _, _)| (*is_main, *since));
        let (_, _, key, control) = idle.into_iter().next()?;
        registry.evicted.insert(key.clone());
        drop(registry);
        control.preserve_worktree.store(true, Ordering::Relaxed);
        control.keep_worktree.store(true, Ordering::Relaxed);
        if let Ok(events) = control.events.lock() { let _ = events.append("task_state", json!({"status": "review", "reason": "evicted_idle"})); }
        let _ = Self::stop_control(&control);
        Some(key)
    }

    fn control(&self, session_id: i64, task_id: &str) -> Result<Arc<TaskControl>, String> {
        self.registry.lock().map_err(|_| "runner lock poisoned")?.running.get(&(session_id, task_id.to_owned())).cloned().ok_or_else(|| "task is not running".into())
    }
    /// Serializes worktree operations against task scheduling without holding the runner registry during Git work.
    pub fn with_lock_guard_task<F, R>(&self, repo: &std::path::Path, task_id: &str, f: F) -> Result<R, String>
    where
        F: FnOnce() -> Result<R, String>,
    {
        self.with_lock_guard_task_status(repo, task_id, false, f)
    }

    pub(crate) fn with_lock_guard_prune<F, R>(&self, repo: &std::path::Path, task_id: &str, f: F) -> Result<R, String>
    where F: FnOnce() -> Result<R, String> {
        self.with_lock_guard_task_status(repo, task_id, true, f)
    }

    fn with_lock_guard_task_status<F, R>(&self, repo: &std::path::Path, task_id: &str, protect_failed: bool, f: F) -> Result<R, String>
    where F: FnOnce() -> Result<R, String> {
        let _worktree_gate = self.worktree_gate.lock().map_err(|_| "worktree scheduling lock poisoned")?;
        let running: Vec<_> = self.registry.lock().map_err(|_| "runner lock poisoned")?.running.keys().cloned().collect();
        let target_root = workspace::managed_root(repo)?;
        let sessions = self.store.list_sessions()?;
        for (session_id, running_task) in &running {
            if running_task != task_id { continue; }
            let session = sessions.iter().find(|session| session.id == *session_id).ok_or("Cannot determine active task repository")?;
            if workspace::managed_root(std::path::Path::new(&session.workspace_path))? == target_root {
                return Err(format!("Cannot modify worktree for active task '{task_id}'"));
            }
        }
        for session in sessions {
            if let Some(plan) = self.plan(session.id)? {
                if protect_failed && plan.tasks.iter().any(|task| task.id == task_id && matches!(task.status.as_str(), "queued" | "failed"))
                    && workspace::managed_root(std::path::Path::new(&session.workspace_path))? == target_root {
                    return Err(format!("Cannot prune worktree for queued or retryable failed task '{task_id}'"));
                }
                if plan.tasks.iter().any(|task| task.id == task_id && matches!(task.status.as_str(), "running" | "review"))
                    && workspace::managed_root(std::path::Path::new(&session.workspace_path))? == target_root {
                    return Err(format!("Cannot modify worktree for active task '{task_id}'"));
                }
            }
        }
        f()
    }


    /// @adr ADR-0056.D1
    fn stop(&self, session_id: i64, task_id: &str) -> Result<(), String> {
        let control = match self.control(session_id, task_id) {
            Ok(control) => control,
            // A task still waiting in `queued` has no process; stopping it cancels it so it cannot stay stuck.
            Err(error) => {
                let queued = self.plan(session_id)?.is_some_and(|plan| plan.tasks.iter().any(|task| task.id == task_id && task.status == "queued"));
                if !queued { return Err(error); }
                session::transition(&self.store, session_id, task_id, "cancelled")?;
                let event_id = self.store.append_event(session_id, None, "task_state", json!({"plan_task_id": task_id, "status": "cancelled"}))?;
                (self.emit)(session_id, event_id);
                return Ok(());
            }
        };
        // A task-level Stop preserves the worktree for later inspection (ADR-0035.D4).
        control.preserve_worktree.store(true, Ordering::Relaxed);
        control.keep_worktree.store(true, Ordering::Relaxed);
        Self::stop_control(&control)
    }

    /// Stops sub-agents left idle in review by a plan that a new run just replaced.
    /// @adr ADR-0042.D1
    pub(crate) fn stop_idle(&self, session_id: i64, task_ids: &[String]) {
        for task_id in task_ids { let _ = self.stop(session_id, task_id); }
    }

    fn stop_control(control: &TaskControl) -> Result<(), String> {
        {
            let mut queue = control.send_queue.lock().map_err(|_| "send queue lock poisoned")?;
            queue.closed = true;
            control.stop.send_replace(true);
        }
        let pending = std::mem::take(&mut *control.pending.lock().map_err(|_| "permission lock poisoned")?);
        let mut failure = None;
        for (request_id, permission) in pending {
            let result = control.events.lock().map_err(|_| "event lock poisoned".to_string()).and_then(|mut events| { events.discard_diffs(&permission.tool_id); events.append("permission_resolved", json!({"request_id": request_id, "decision": "cancelled"})).map(|_| ()) });
            if let Err(error) = result { if failure.is_none() { failure = Some(error); } }
            let _ = permission.answer.send(RequestPermissionOutcome::Cancelled);
        }
        failure.map_or(Ok(()), Err)
    }

    /// @adr ADR-0017.D2
    pub(crate) fn cancel_session(&self, session_id: i64) -> Result<Plan, String> {
        let plan_before = match self.plan(session_id) {
            Ok(Some(plan)) => Some(plan),
            Ok(None) => return Err("plan does not exist".into()),
            Err(e) => {
                let running = {
                    let mut registry = self.registry.lock().map_err(|_| "runner lock poisoned")?;
                    registry.sessions.remove(&session_id);
                    registry.running.iter().filter(|((id, _), _)| *id == session_id).map(|((_, task_id), control)| (task_id.clone(), control.clone())).collect::<Vec<_>>()
                };
                for (_, control) in &running {
                    control.preserve_worktree.store(true, Ordering::Relaxed);
                    let _ = Self::stop_control(control);
                }
                return Err(e);
            }
        };

        let cancelled = session::cancel(&self.store, session_id)?;

        let running = {
            let mut registry = self.registry.lock().map_err(|_| "runner lock poisoned")?;
            registry.sessions.remove(&session_id);
            registry.running.iter().filter(|((id, _), _)| *id == session_id).map(|((_, task_id), control)| (task_id.clone(), control.clone())).collect::<Vec<_>>()
        };
        let mut failure = None;
        for (_, control) in &running {
            control.keep_worktree.store(false, Ordering::Relaxed);
            // Cancellation, like Stop, must leave the worktree available even if child processes outlive the agent.
            control.preserve_worktree.store(true, Ordering::Relaxed);
            if let Err(error) = Self::stop_control(control) { if failure.is_none() { failure = Some(error); } }
        }
        for (task_id, control) in &running {
            if let Some(plan) = &plan_before {
                if control.revision != plan.revision { continue; }
            }
            if let Some(task) = cancelled.tasks.iter().find(|task| task.id == *task_id) {
                if task.status == "cancelled" {
                    let result = control.events.lock().map_err(|_| "event lock poisoned".to_string()).and_then(|events| events.append("task_state", json!({"status": "cancelled"})).map(|_| ()));
                    if let Err(error) = result { if failure.is_none() { failure = Some(error); } }
                }
            }
        }
        let running_ids: Vec<_> = running.into_iter().map(|(id, _)| id).collect();
        let cleanup_plan = plan_before.as_ref().unwrap_or(&cancelled);
        self.cleanup_inactive_worktrees(session_id, cleanup_plan, &running_ids, true);
        match failure { Some(error) => Err(error), None => Ok(cancelled) }
    }

    pub(crate) fn accept_session(&self, session_id: i64) -> Result<Plan, String> {
        let plan_before = match self.plan(session_id) {
            Ok(Some(plan)) => Some(plan),
            Ok(None) => return Err("plan does not exist".into()),
            Err(e) => {
                let running = {
                    let mut registry = self.registry.lock().map_err(|_| "runner lock poisoned")?;
                    registry.sessions.remove(&session_id);
                    registry.running.iter().filter(|((id, _), _)| *id == session_id).map(|((_, task_id), control)| (task_id.clone(), control.clone())).collect::<Vec<_>>()
                };
                for (_, control) in &running {
                    control.preserve_worktree.store(true, Ordering::Relaxed);
                    let _ = Self::stop_control(control);
                }
                return Err(e);
            }
        };

        let accepted = session::accept(&self.store, session_id)?;

        let running = {
            let mut registry = self.registry.lock().map_err(|_| "runner lock poisoned")?;
            registry.sessions.remove(&session_id);
            registry.running.iter().filter(|((id, _), _)| *id == session_id).map(|((_, task_id), control)| (task_id.clone(), control.clone())).collect::<Vec<_>>()
        };
        let mut failure = None;
        for (task_id, control) in &running {
            control.keep_worktree.store(false, Ordering::Relaxed);
            let should_preserve = plan_before.as_ref().map_or(true, |plan| {
                !plan.tasks.iter().any(|task| task.id == *task_id && matches!(task.status.as_str(), "running" | "queued"))
            });
            if should_preserve {
                control.preserve_worktree.store(true, Ordering::Relaxed);
            }
            if let Err(error) = Self::stop_control(control) { if failure.is_none() { failure = Some(error); } }
        }
        let running_ids: Vec<_> = running.into_iter().map(|(id, _)| id).collect();
        let cleanup_plan = plan_before.as_ref().unwrap_or(&accepted);
        self.cleanup_inactive_worktrees(session_id, cleanup_plan, &running_ids, false);
        match failure { Some(error) => Err(error), None => Ok(accepted) }
    }

    fn respond(&self, session_id: i64, task_id: &str, request_id: &str, decision: &str) -> Result<(), String> {
        let control = self.control(session_id, task_id)?;
        let mut pending = control.pending.lock().map_err(|_| "permission lock poisoned")?;
        let permission = pending.get(request_id).ok_or("permission request is not pending")?;
        let option = match decision {
            "allow" | "allow_always_project" | "allow_always_user" => permission.allow.clone(),
            "deny" => permission.deny.clone(),
            "allow_always" => permission.allow_always.clone(),
            _ => return Err("decision must be allow, deny, allow_always, allow_always_project, or allow_always_user".into()),
        }.ok_or("decision was not offered")?;

        let (saved_rule, scope_label, resolved_decision) = match decision {
            "allow_always_project" => {
                let project_id = permission.meta.project_id.ok_or("session has no project for project-scoped rule")?;
                let prefix = permission.meta.command_prefix.as_deref().ok_or("command cannot be saved as a permission rule")?;
                let rule = self.store.add_permission_rule_with_kind("project", Some(project_id), "allow", prefix, permission.meta.is_mcp)?;
                (Some(rule.id), Some("project"), "allow_always")
            }
            "allow_always_user" => {
                let prefix = permission.meta.command_prefix.as_deref().ok_or("command cannot be saved as a permission rule")?;
                let rule = self.store.add_permission_rule_with_kind("user", None, "allow", prefix, permission.meta.is_mcp)?;
                (Some(rule.id), Some("user"), "allow_always")
            }
            "allow" => (None, None, "allow"),
            "deny" => (None, None, "deny"),
            "allow_always" => (None, None, "allow_always"),
            _ => unreachable!(),
        };

        let _ = self.store.record_permission_history(permissions::NewPermissionHistory {
            session_id: Some(session_id),
            project_id: permission.meta.project_id,
            task_id,
            harness: &permission.meta.harness,
            command: permission.meta.raw_command.as_deref(),
            operation: &permission.meta.operation,
            decision: resolved_decision,
            source: "manual",
            scope: scope_label,
            rule_id: saved_rule,
        });

        {
            let mut events = control.events.lock().map_err(|_| "event lock poisoned")?;
            events.append("permission_resolved", json!({"request_id": request_id, "decision": resolved_decision}))?;
            if resolved_decision == "deny" && !pending.iter().any(|(id, other)| id != request_id && other.tool_id == permission.tool_id) {
                events.discard_diffs(&permission.tool_id);
            }
        }
        let permission = pending.remove(request_id).expect("permission remains pending under lock");
        if permission.answer.send(RequestPermissionOutcome::Selected(SelectedPermissionOutcome::new(option))).is_err() {
            if !pending.values().any(|other| other.tool_id == permission.tool_id) {
                if let Ok(mut events) = control.events.lock() { events.discard_diffs(&permission.tool_id); }
            }
            return Err("agent no longer awaits permission".into());
        }
        Ok(())
    }

    fn send(&self, session_id: i64, task_id: &str, text: String) -> Result<(), String> {
        self.send_message(session_id, task_id, text, false)
    }

    /// @adr ADR-0012.D7
    fn send_message(&self, session_id: i64, task_id: &str, text: String, subagent_result: bool) -> Result<(), String> {
        let control = match self.control(session_id, task_id) {
            Ok(control) => control,
            Err(error) => {
                // An agent evicted while idle keeps status `review` with no process; the message resumes it (ADR-0083.D1).
                let idle = self.plan(session_id)?.is_some_and(|plan| plan.tasks.iter().any(|task| task.id == task_id && task.status == "review"));
                if !idle { return Err(error); }
                return self.resume_evicted(session_id, task_id, text, subagent_result);
            }
        };
        if *control.stop.borrow() { return Err("task is stopping".into()); }
        let plan = self.plan(session_id)?.ok_or("plan does not exist")?;
        let task = plan.tasks.iter().find(|t| t.id == task_id).ok_or("unknown task")?;
        match task.status.as_str() {
            "running" => {
                let mut queue = control.send_queue.lock().map_err(|_| "send queue lock poisoned")?;
                if queue.closed || *control.stop.borrow() { return Err("task is stopping".into()); }
                if subagent_result {
                    if let Some(item) = queue.messages.iter_mut().find(|item| item.subagent_result) {
                        let suffix = format!("\n\n{SUBAGENT_INSTRUCTION}");
                        if let Some(body) = item.text.strip_suffix(&suffix) {
                            item.text = format!("{body}\n\n{text}");
                            return Ok(());
                        }
                    }
                }
                let message_id = uuid::Uuid::new_v4().to_string();
                control.events.lock().map_err(|_| "event lock poisoned")?.append("queued_message", json!({"text": text, "message_id": message_id, "synthetic": subagent_result}))?;
                queue.messages.push_back(QueuedItem { id: message_id, text, subagent_result });
                control.prompt_notify.notify_one();
                Ok(())
            }
            "review" => {
                let mut queue = control.send_queue.lock().map_err(|_| "send queue lock poisoned")?;
                if queue.closed || *control.stop.borrow() { return Err("task is stopping".into()); }
                let events = control.events.lock().map_err(|_| "event lock poisoned")?;
                session::transition_at_revision(&self.store, session_id, task_id, "running", control.revision)?;
                if let Err(e) = events.append("task_state", json!({"status": "running"})) {
                    let _ = events.append("agent_log", json!({"level": "error", "text": format!("Failed to record task_state running in review send: {e}")}));
                }
                let message_id = uuid::Uuid::new_v4().to_string();
                if let Err(e) = events.append("queued_message", json!({"text": text, "message_id": message_id, "synthetic": subagent_result})) {
                    let rollback = session::transition_at_revision(&self.store, session_id, task_id, "review", control.revision);
                    let rollback_event = events.append("task_state", json!({"status": "review"}));
                    if let Err(re) = rollback {
                        let _ = events.append("agent_log", json!({"level": "error", "text": format!("Failed to rollback task state to review: {re}")}));
                        return Err(format!("{e}; rollback failed: {re}"));
                    }
                    if let Err(re) = rollback_event {
                        let _ = events.append("agent_log", json!({"level": "error", "text": format!("Failed to append review task state on rollback: {re}")}));
                    }
                    return Err(e);
                }
                queue.messages.push_back(QueuedItem { id: message_id, text, subagent_result });
                control.prompt_notify.notify_one();
                Ok(())
            }
            status => Err(format!("task is in state {status}, expected running or review")),
        }
    }
    /// Queues an idle task whose process was evicted; the new process continues from the session transcript.
    /// @adr ADR-0083.D1
    fn resume_evicted(&self, session_id: i64, task_id: &str, text: String, subagent_result: bool) -> Result<(), String> {
        if self.registry.lock().map_err(|_| "runner lock poisoned")?.evicted.contains(&(session_id, task_id.to_owned())) { return Err("task is stopping".into()); }
        session::transition(&self.store, session_id, task_id, "queued")?;
        let state = self.store.append_event(session_id, None, "task_state", json!({"plan_task_id": task_id, "status": "queued", "reason": "resumed"}))?;
        let message = self.store.append_event(session_id, None, "user_message", json!({"plan_task_id": task_id, "text": text, "synthetic": subagent_result}))?;
        let retry = self.store.append_event(session_id, None, "retry", json!({"plan_task_id": task_id, "text": text, "user_message_event_id": message, "resume": true}))?;
        for id in [state, message, retry] { (self.emit)(session_id, id); }
        self.start(session_id)?;
        Ok(())
    }

    fn notify_session_status(&self, session_id: i64, task: &PlanTask, status: &str, reason: Option<&str>) {
        if session::is_sub_agent(task) { return; }
        if notify::session_status_heading(status).is_none() { return; }
        let Some(app) = self.app.clone() else { return; };
        let title = self.store.list_sessions()
            .ok()
            .and_then(|sessions| sessions.into_iter().find(|item| item.id == session_id).map(|item| item.title))
            .filter(|title| !title.trim().is_empty())
            .unwrap_or_else(|| format!("Session {session_id}"));
        notify::dispatch_session_status(app, session_id, title, status.to_owned(), reason.map(str::to_owned));
    }

    /// @adr ADR-0012.D7
    fn report_subagent_result(&self, session_id: i64, task: &PlanTask, control: &TaskControl, outcome: &str, error: Option<&str>) -> Result<(), String> {
        if !session::is_sub_agent(task) { return Ok(()); }
        let _gate = self.result_gate.lock().map_err(|_| "result lock poisoned")?;
        let mut turn = control.turn_started.lock().map_err(|_| "turn lock poisoned")?;
        let Some(started) = *turn else { return Ok(()); };
        let mut reply = String::new();
        let mut after = 0;
        loop {
            let page = self.store.events(session_id, after, 500)?;
            if page.is_empty() { break; }
            let count = page.len();
            for event in page {
                after = event.id;
                if event.payload.get("plan_task_id").and_then(|v| v.as_str()) != Some(task.id.as_str()) { continue; }
                match event.kind.as_str() {
                    "user_message" => reply.clear(),
                    "agent_message" => if let Some(text) = event.payload.get("text").and_then(|v| v.as_str()) { reply.push_str(text); },
                    _ => {}
                }
            }
            if count < 500 { break; }
        }
        let duration = started.elapsed().as_secs_f64();
        let payload = json!({"plan_task_id": task.id, "label": task.title, "harness": task.harness, "model": task.model, "outcome": outcome, "duration_secs": duration, "reply": reply, "error": error});
        let id = self.store.append_event(session_id, None, "subagent_result", payload)?;
        *turn = None;
        (self.emit)(session_id, id);
        let plan = self.plan(session_id)?;
        let Some(main) = plan.as_ref().and_then(|plan| plan.tasks.iter().find(|item| !session::is_sub_agent(item))) else { return Ok(()); };
        if !matches!(main.status.as_str(), "running" | "review") { return Ok(()); }
        let model = task.model.as_deref().unwrap_or("default");
        let body = if reply.is_empty() { error.unwrap_or("") } else { &reply };
        let message = format!("Sub-agent {} ({}/{}) finished: {} in {:.1}s\n\n{}\n\n{}", task.title, task.harness, model, outcome, duration, body, SUBAGENT_INSTRUCTION);
        // A main task may stop between the state check and send; the recorded result remains valid.
        let _ = self.send_message(session_id, &main.id, message, true);
        Ok(())
    }
    fn retry(&self, session_id: i64, task_id: &str) -> Result<(), String> {
        let event_id = {
            let registry = self.registry.lock().map_err(|_| "runner lock poisoned")?;
            if registry.shutting_down || registry.running.contains_key(&(session_id, task_id.to_owned())) {
                return Err("task is running or stopping".into());
            }
            let mut conn = self.store.connection()?;
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
            let raw: String = tx.query_row("SELECT plan FROM session_plans WHERE session_id = ?1", [session_id], |row| row.get(0)).map_err(|e| e.to_string())?;
            let mut plan: Plan = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
            if !plan.approved || !matches!(plan.phase.as_str(), "Approve" | "Build" | "Review") { return Err("invalid task transition".into()); }
            let task = plan.tasks.iter_mut().find(|task| task.id == task_id).ok_or("unknown task")?;
            if task.status != "failed" { return Err("task is not failed".into()); }
            let (message, replied, failed) = {
                let mut stmt = tx.prepare("SELECT id, kind, payload FROM events WHERE session_id = ?1 ORDER BY id").map_err(|e| e.to_string())?;
                let mut rows = stmt.query([session_id]).map_err(|e| e.to_string())?;
                let mut message = None;
                let mut replied = false;
                let mut failed = false;
                while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                    let id: i64 = row.get(0).map_err(|e| e.to_string())?;
                    let kind: String = row.get(1).map_err(|e| e.to_string())?;
                    let raw: String = row.get(2).map_err(|e| e.to_string())?;
                    let payload: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
                    if payload.get("plan_task_id").and_then(|v| v.as_str()) != Some(task_id) { continue; }
                    match kind.as_str() {
                        "user_message" => { message = payload.get("text").and_then(|v| v.as_str()).map(|text| (id, text.to_owned())); replied = false; failed = false; }
                        "agent_message" if message.is_some() => replied = true,
                        "task_state" if payload.get("status").and_then(|v| v.as_str()) == Some("failed") => failed = true,
                        "retry" => failed = false,
                        _ => {}
                    }
                }
                (message, replied, failed)
            };
            let (message_id, text) = message.filter(|_| failed && !replied).ok_or("no failed response turn to retry")?;
            task.status = "queued".into();
            plan.phase = "Build".into();
            let updated = serde_json::to_string(&plan).map_err(|e| e.to_string())?;
            tx.execute("UPDATE session_plans SET plan = ?1 WHERE session_id = ?2", rusqlite::params![updated, session_id]).map_err(|e| e.to_string())?;
            // Text was read from an already-redacted event; no new unredacted content enters the log.
            let payload = json!({"plan_task_id": task_id, "text": text, "user_message_event_id": message_id, "attempt_id": uuid::Uuid::new_v4().to_string()});
            tx.execute("INSERT INTO events (session_id, task_id, kind, payload) VALUES (?1, NULL, 'retry', ?2)", rusqlite::params![session_id, payload.to_string()]).map_err(|e| e.to_string())?;
            let event_id = tx.last_insert_rowid();
            tx.commit().map_err(|e| e.to_string())?;
            event_id
        };
        (self.emit)(session_id, event_id);
        self.start(session_id)?;
        Ok(())
    }

    async fn set_mode(&self, session_id: i64, task_id: &str, mode_id: &str) -> Result<(), String> {
        let control = self.control(session_id, task_id)?;
        let (connection, acp_session_id, config_id, mode_revision, model_revision) = {
            let active = control.active_session.lock().map_err(|_| "active session lock poisoned")?;
            let active = active.as_ref().ok_or("task has no active session")?;
            if !active.available_modes.iter().any(|m| m.id.0.as_ref() == mode_id) {
                return Err("mode is not in advertised modes".into());
            }
            (active.connection.clone(), active.session_id.clone(), active.mode_config_id.clone(), active.mode_revision, active.model_revision)
        };
        let updated = if let Some(config_id) = config_id {
            let response = connection.send_request(SetSessionConfigOptionRequest::new(acp_session_id, config_id, SessionConfigOptionValue::from(SessionConfigValueId::new(mode_id)))).block_task().await.map_err(|e| e.to_string())?;
            Some(response.config_options)
        } else {
            connection.send_request(SetSessionModeRequest::new(acp_session_id, SessionModeId::new(mode_id))).block_task().await.map_err(|e| e.to_string())?;
            None
        };
        self.invalidate_team_status(session_id, task_id, &control);
        if let Some(configs) = updated.as_ref() {
            if !refresh_config_models(&control, configs, Some(model_revision))? { return Ok(()); }
        }
        let (current, modes_event) = {
            let mut active = control.active_session.lock().map_err(|_| "active session lock poisoned")?;
            if let Some(active) = active.as_mut() {
                if active.mode_revision != mode_revision { return Ok(()); }
                active.mode_revision = active.mode_revision.wrapping_add(1);
                if let Some(configs) = updated.as_ref() {
                    let (id, modes, current) = match find_mode_config(configs) {
                        Some((id, modes, current)) if !modes.is_empty() => (Some(id), modes, Some(current)),
                        _ => (None, Vec::new(), None),
                    };
                    active.mode_config_id = id;
                    active.available_modes = modes;
                    active.current_mode = current;
                    let available: Vec<_> = active.available_modes.iter().map(|mode| json!({ "id": mode.id.0.as_ref(), "name": mode.name })).collect();
                    (active.current_mode.clone(), Some(json!({ "available": available, "current": active.current_mode })))
                } else {
                    active.current_mode = Some(mode_id.to_string());
                    (active.current_mode.clone(), None)
                }
            } else {
                (Some(mode_id.to_string()), None)
            }
        };
        {
            let events = control.events.lock().map_err(|_| "event lock poisoned")?;
            if let Some(payload) = modes_event { events.append("session_modes", payload)?; }
            events.append("session_mode_changed", json!({"current": current}))?;
        }
        if let Some(configs) = updated {
            if let Err(error) = refresh_effort(&control, &self.store, session_id, &configs) {
                if let Ok(events) = control.events.lock() {
                    let _ = events.append("agent_log", json!({"text": format!("Failed to refresh effort after mode change: {error}")}));
                }
            }
        }
        Ok(())
    }

    /// @adr ADR-0021.D2
    async fn set_model(&self, session_id: i64, task_id: &str, model_id: &str) -> Result<(), String> {
        let control = self.control(session_id, task_id)?;
        let (connection, acp_session_id, config_id, model_revision) = {
            let active = control.active_session.lock().map_err(|_| "active session lock poisoned")?;
            let active = active.as_ref().ok_or("task has no active session")?;
            let cfg_id = active.model_config_id.clone().ok_or("session has no advertised model option")?;
            if !active.available_models.iter().any(|m| m.id == model_id) {
                return Err("model is not in advertised models".into());
            }
            (active.connection.clone(), active.session_id.clone(), cfg_id, active.model_revision)
        };
        let resp = connection.send_request(SetSessionConfigOptionRequest::new(
            acp_session_id,
            config_id,
            SessionConfigOptionValue::from(SessionConfigValueId::new(model_id)),
        )).block_task().await.map_err(|e| e.to_string())?;
        self.invalidate_team_status(session_id, task_id, &control);
        let applied = refresh_config_models(&control, &resp.config_options, Some(model_revision))?;
        let actual_model = if applied { find_model_config(&resp.config_options).and_then(|(_, _, current)| current) } else {
            control.active_session.lock().map_err(|_| "active session lock poisoned")?.as_ref().and_then(|active| active.current_model.clone())
        };
        self.store.set_session_model(session_id, actual_model.as_deref())?;
        if applied {
            refresh_config_modes(&control, &resp.config_options)?;
            if let Err(error) = refresh_effort(&control, &self.store, session_id, &resp.config_options) {
                if let Ok(events) = control.events.lock() {
                    let _ = events.append("agent_log", json!({"text": format!("Failed to refresh effort after model change: {error}")}));
                }
            }
        }
        Ok(())
    }
    /// @adr ADR-0032.D2
    async fn reset_model(&self, session_id: i64, task_id: &str) -> Result<(), String> {
        let control = self.control(session_id, task_id)?;
        let initial = {
            let active = control.active_session.lock().map_err(|_| "active session lock poisoned")?;
            let active = active.as_ref().ok_or("task has no active session")?;
            active.initial_model.clone()
        };
        if let Some(initial) = initial {
            self.set_model(session_id, task_id, &initial).await?;
        }
        self.store.set_session_model(session_id, None)?;
        Ok(())
    }


    /// @adr ADR-0022.D1
    async fn set_effort(&self, session_id: i64, task_id: &str, effort_id: Option<&str>) -> Result<(), String> {
        let control = self.control(session_id, task_id)?;
        let mut changed = false;
        let result = apply_effort(&control, &self.store, session_id, effort_id, &mut changed).await;
        if changed { self.invalidate_team_status(session_id, task_id, &control); }
        let actual = result?;
        self.store.set_session_effort(session_id, actual.as_deref())?;
        Ok(())
    }

    /// How many agent tasks are running; the updater refuses to restart the app over them.
    /// @adr ADR-0013.D4
    pub fn running_count(&self) -> Result<usize, String> {
        let (keys, orchestrating) = self.registry.lock().map(|registry| (registry.running.keys().cloned().collect::<Vec<_>>(), registry.orchestrating.len())).map_err(|_| "runner state is unavailable".to_string())?;
        // Agents parked idle in `review` have no turn in flight and resume from the transcript, so a restart loses nothing (ADR-0083.D1).
        let active = keys.iter().filter(|(session_id, task_id)| {
            let idle = self.plan(*session_id).ok().flatten().is_some_and(|plan| plan.tasks.iter().any(|task| task.id == *task_id && task.status == "review"));
            !idle
        }).count();
        Ok(active + orchestrating)
    }

    fn invalidate_team_status(&self, session_id: i64, task_id: &str, control: &TaskControl) {
        let removed = self.registry.lock().map(|mut registry| registry.team_status.remove(&(session_id, task_id.to_owned())).is_some()).unwrap_or(false);
        if removed {
            if let Ok(events) = control.events.lock() { let _ = events.append("team_runtime_changed", json!({})); }
        }
    }

    fn team_status_update(&self, key: &TaskKey, update: impl FnOnce(&mut RunningTeamStatus)) -> Result<(), String> {
        let mut registry = self.registry.lock().map_err(|_| "runner state is unavailable")?;
        if let Some(status) = registry.team_status.get_mut(key) { update(status); }
        Ok(())
    }

    /// @adr ADR-0030.D2
    pub fn running_team_status(&self) -> Result<TeamRuntimeSnapshot, String> {
        let registry = self.registry.lock().map_err(|_| "runner state is unavailable")?;
        Ok(TeamRuntimeSnapshot { tasks: registry.team_status.iter().filter(|(key, _)| registry.running.contains_key(*key)).map(|(_, status)| status.clone()).collect(), orchestrating: !registry.orchestrating.is_empty(), unattributed_tasks: registry.running.keys().any(|key| !registry.team_status.contains_key(key)) })
    }

    /// @adr ADR-0017.D1
    pub fn shutdown(&self) {
        let tasks: Vec<_> = match self.registry.lock() {
            Ok(mut registry) => {
                registry.shutting_down = true;
                for cancel in registry.orchestrating.values() { cancel.notify_one(); }
                registry.running.iter().map(|(key, control)| (key.clone(), control.clone())).collect()
            },
            Err(_) => return,
        };
        for ((session, task), _) in &tasks { let _ = self.stop(*session, task); }
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while std::time::Instant::now() < deadline {
            if self.registry.lock().map(|registry| registry.running.is_empty() && registry.orchestrating.is_empty()).unwrap_or(true) { return; }
            std::thread::sleep(Duration::from_millis(10));
        }
        for ((session_id, task_id), control) in &tasks {
            let undelivered: Vec<QueuedItem> = control.send_queue.lock().map(|mut q| {
                q.closed = true;
                q.messages.drain(..).collect()
            }).unwrap_or_default();
            if !undelivered.is_empty() {
                if let Ok(events) = control.events.lock() {
                    for item in undelivered { let _ = events.append("undelivered_message", json!({"level": "error", "text": item.text, "message_id": item.id})); }
                }
            }
            if let Ok(handle) = control.abort.lock() { if let Some(handle) = handle.as_ref() { handle.abort(); } }
            if session::transition_at_revision(&self.store, *session_id, task_id, "cancelled", control.revision).is_ok() {
                if let Ok(events) = control.events.lock() { let _ = events.append("task_state", json!({"status": "cancelled"})); }
            }
        }
        // Aborting schedules cancellation; wait for the futures to drop their process guards.
        let deadline = std::time::Instant::now() + Duration::from_secs(1);
        while std::time::Instant::now() < deadline {
            if tasks.iter().all(|(_, control)| control.abort.lock().map(|handle| handle.as_ref().is_none_or(|handle| handle.is_finished())).unwrap_or(true)) { break; }
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    async fn run_task(&self, session_id: i64, task: PlanTask, workspace_path: String, control: Arc<TaskControl>, stop: watch::Receiver<bool>) {
        let result = self.run_task_attempts(session_id, &task, &workspace_path, control.clone(), stop).await;
        let key = (session_id, task.id.clone());
        if let Ok(mut registry) = self.registry.lock() { registry.team_status.remove(&key); }
        if let Ok(events) = control.events.lock() { let _ = events.append("team_runtime_changed", json!({})); }
        let undelivered: Vec<QueuedItem> = control.send_queue.lock().map(|mut queue| {
            queue.closed = true;
            queue.messages.drain(..).collect()
        }).unwrap_or_default();
        if !undelivered.is_empty() {
            if let Ok(events) = control.events.lock() {
                for item in undelivered { let _ = events.append("undelivered_message", json!({"level": "error", "text": item.text, "message_id": item.id})); }
            }
        }
        if let Ok(mut pending) = control.pending.lock() {
            for (request_id, permission) in std::mem::take(&mut *pending) {
                if let Ok(mut events) = control.events.lock() {
                    events.discard_diffs(&permission.tool_id);
                    let _ = events.append("permission_resolved", json!({"request_id": request_id, "decision": "cancelled"}));
                }
                let _ = permission.answer.send(RequestPermissionOutcome::Cancelled);
            }
        }
        let evicted = self.registry.lock().map(|registry| registry.evicted.contains(&(session_id, task.id.clone()))).unwrap_or(false);
        let (status, reason) = if evicted { ("review", None) } else if *control.stop.borrow() { ("cancelled", None) } else { match result { Ok(pair) => pair, Err(reason) => ("failed", Some(reason)) } };
        if !evicted && session::transition_at_revision(&self.store, session_id, &task.id, status, control.revision).is_ok() {
            if let Ok(mut events) = control.events.lock() {
                let _ = events.flush();
                let mut payload = json!({"status": status});
                if let Some(reason) = &reason { payload["reason"] = json!(reason); }
                let _ = events.append("task_state", payload);
            }
            self.notify_session_status(session_id, &task, status, reason.as_deref());
        }
        if evicted { /* idle, not finished: no result to report */ } else if let Err(error) = self.report_subagent_result(session_id, &task, &control, status, reason.as_deref()) {
            if let Ok(events) = control.events.lock() { let _ = events.append("agent_log", json!({"level": "error", "text": format!("Failed to report sub-agent result: {error}")})); }
        }
        let sessions = if let Ok(mut registry) = self.registry.lock() {
            registry.running.remove(&(session_id, task.id.clone()));
            registry.evicted.remove(&(session_id, task.id.clone()));
            registry.sessions.iter().copied().collect::<Vec<_>>()
        } else { Vec::new() };
        if *control.stop.borrow() && !control.keep_worktree.load(Ordering::Relaxed) {
            let runner = self.clone();
            let mut cleanup_task = task.clone();
            if control.preserve_worktree.load(Ordering::Relaxed) { cleanup_task.status = "review".into(); }
            let cleanup_path = workspace_path.clone();
            let failure = match tauri::async_runtime::spawn_blocking(move || runner.cleanup_worktree(session_id, &cleanup_path, &cleanup_task)).await {
                Ok(result) => result.err(),
                Err(error) => Some(error.to_string()),
            };
            if let Some(error) = failure {
                if let Ok(events) = control.events.lock() { let _ = events.append("agent_log", json!({"level": "error", "text": format!("Worktree cleanup failed: {error}")})); }
            }
        }
        if let Ok(events) = control.events.lock() { let _ = events.append("team_runtime_changed", json!({})); }
        for id in sessions { let _ = self.schedule(id); }
    }

    async fn run_task_attempts(&self, session_id: i64, task: &PlanTask, workspace_path: &str, control: Arc<TaskControl>, stop: watch::Receiver<bool>) -> Result<(&'static str, Option<String>), String> {
        let team = if task.pinned { None } else if task.team.trim().is_empty() { self.store.session_team(session_id)? } else { Some(task.team.clone()) };
        let Some(team) = team.filter(|key| !key.trim().is_empty()) else {
            let generation = agent::catalog_generation(&self.store, &task.harness)?;
            let Some(spec) = (self.launch)(&task.harness) else { return Err("harness is not runnable".into()); };
            let waiter = SlotWaiter { key: (session_id, task.id.clone()), control: &control, text: &task.title };
            let Some(_permit) = self.reserve_slot(&task.harness, stop.clone(), Some(waiter)).await? else { return Ok(("cancelled", None)); };
            return self.execute_attempt(session_id, task, workspace_path, control, stop, spec, self.handshake_timeout, &mut None, false, generation).await;
        };
        let (team_id, team_name, chain) = self.store.team_route_for(&team)?.ok_or_else(|| format!("unknown team: {team}"))?;
        let key = (session_id, task.id.clone());
        {
            let mut registry = self.registry.lock().map_err(|_| "runner state is unavailable")?;
            if registry.running.contains_key(&key) {
                registry.team_status.insert(key.clone(), RunningTeamStatus { session_id, task_id: task.id.clone(), team_id: team_id.clone(), team_name: team_name.clone(), active: None, skipped: Vec::new() });
            }
        }
        let mut workspace = None;
        let mut previous: Option<(&crate::teams::TeamStep, String)> = None;
        for (index, step) in chain.iter().enumerate() {
            if *stop.borrow() { return Ok(("cancelled", None)); }
            if let Some((from, reason)) = previous.take() {
                control.events.lock().map_err(|_| "event lock poisoned")?.append("team_fallback", json!({
                    "from": from.model.as_ref().map_or_else(|| from.harness.clone(), |model| format!("{}/{model}", from.harness)),
                    "to": step.model.as_ref().map_or_else(|| step.harness.clone(), |model| format!("{}/{model}", step.harness)),
                    "reason": reason,
                    "team_id": team_id, "from_index": index - 1, "to_index": index,
                }))?;
            }
            let generation = agent::catalog_generation(&self.store, &step.harness)?;
            let Some(spec) = (self.launch)(&step.harness) else {
                self.team_status_update(&key, |status| { status.active = None; status.skipped.push(TeamStepStatus { step_index: index, step: step.clone(), reason: Some("harness is not runnable".into()) }); })?;
                if let Ok(events) = control.events.lock() { let _ = events.append("team_step", json!({"team_id": team_id, "step_index": index, "step": step, "status": "skipped", "reason": "harness is not runnable"})); }
                previous = Some((step, "harness is not runnable".into()));
                continue;
            };
            let harness_id = step.harness.clone();
            let overrides = self.store.harness_overrides().map_err(|e| format!("failed to read harness overrides: {e}"))?;
            let auth = tauri::async_runtime::spawn_blocking(move || crate::auth::status_with_path(&harness_id, &std::env::var_os("PATH").unwrap_or_default(), &overrides, Duration::from_secs(2)))
                .await.map_err(|e| e.to_string())?;
            if auth.state == crate::auth::AuthState::Unauthenticated {
                self.team_status_update(&key, |status| { status.active = None; status.skipped.push(TeamStepStatus { step_index: index, step: step.clone(), reason: Some("authentication_required".into()) }); })?;
                if let Ok(events) = control.events.lock() { let _ = events.append("team_step", json!({"team_id": team_id, "step_index": index, "step": step, "status": "skipped", "reason": "authentication_required"})); }
                previous = Some((step, "authentication_required".into()));
                continue;
            }
            if *stop.borrow() { return Ok(("cancelled", None)); }
            let waiter = SlotWaiter { key: key.clone(), control: &control, text: &task.title };
            let Some(_permit) = self.reserve_slot(&step.harness, stop.clone(), Some(waiter)).await? else { return Ok(("cancelled", None)); };
            self.team_status_update(&key, |status| status.active = Some(TeamStepStatus { step_index: index, step: step.clone(), reason: None }))?;
            if let Ok(events) = control.events.lock() { let _ = events.append("team_step", json!({"team_id": team_id, "team_name": team_name, "step_index": index, "step": step, "status": "active"})); }
            let before = control.events.lock().map_err(|_| "event lock poisoned")?.output_count();
            let mut attempt = task.clone();
            attempt.harness = step.harness.clone();
            attempt.model = step.model.clone();
            attempt.effort = step.effort.clone();
            let result = self.execute_attempt(session_id, &attempt, workspace_path, control.clone(), stop.clone(), spec, self.handshake_timeout, &mut workspace, true, generation).await;
            let after = control.events.lock().map_err(|_| "event lock poisoned")?.output_count();
            let reason = match &result {
                Err(reason) => Some(reason.as_str()),
                Ok(("failed", Some(reason))) => Some(reason.as_str()),
                _ => None,
            };
            if before == after && reason.is_some_and(|reason| matches!(reason, "harness is not runnable" | "authentication_required" | "handshake_timeout" | "process_exited")) {
                self.team_status_update(&key, |status| { status.active = None; status.skipped.push(TeamStepStatus { step_index: index, step: step.clone(), reason: reason.map(str::to_owned) }); })?;
                if let Ok(events) = control.events.lock() { let _ = events.append("team_step", json!({"team_id": team_id, "step_index": index, "step": step, "status": "skipped", "reason": reason})); }
                previous = Some((step, reason.unwrap().to_owned()));
                if let Ok(mut active) = control.active_session.lock() { *active = None; }
                continue;
            }
            return result;
        }
        Err(previous.map(|(_, reason)| reason).unwrap_or_else(|| format!("team has no steps: {team}")))
    }

    #[cfg(test)]
    async fn execute(&self, session_id: i64, task: &PlanTask, workspace_path: &str, control: Arc<TaskControl>, stop: watch::Receiver<bool>, spec: agent::LaunchSpec, handshake_timeout: Duration) -> Result<(&'static str, Option<String>), String> {
        let generation = agent::catalog_generation(&self.store, &task.harness)?;
        self.execute_attempt(session_id, task, workspace_path, control, stop, spec, handshake_timeout, &mut None, false, generation).await
    }

    async fn execute_attempt(&self, session_id: i64, task: &PlanTask, workspace_path: &str, control: Arc<TaskControl>, mut stop: watch::Receiver<bool>, spec: agent::LaunchSpec, handshake_timeout: Duration, workspace: &mut Option<(PathBuf, Option<String>)>, team_route: bool, catalog_generation: u64) -> Result<(&'static str, Option<String>), String> {
        let root = PathBuf::from(workspace_path).canonicalize().map_err(|e| e.to_string())?;
        if task.files.iter().any(|file| std::path::Path::new(file).components().any(|part| matches!(part, std::path::Component::ParentDir | std::path::Component::RootDir | std::path::Component::Prefix(_)))) {
            return Err("task files must be relative to the worktree".into());
        }
        let first_attempt = workspace.is_none();
        let git = crate::project::is_git_repo(&root);
        let _task_lease = if task.worktree && git { Some(workspace::lock_task(&root, &task.id)?) } else { None };
        let (cwd, branch) = if let Some(existing) = workspace.as_ref() {
            if task.worktree && git {
                let _repository_lock = workspace::lock_repository(&root)?;
                let owned = workspace::session_worktree(&self.store, session_id, &root, &task.id)?.ok_or("worktree no longer exists")?;
                if owned.canonicalize().map_err(|e| e.to_string())? != existing.0 { return Err("worktree changed during retry".into()); }
            }
            existing.clone()
        } else if task.worktree && git {
            // ADR-0065.D1: an explicit task base wins; otherwise the project's Source branch (default origin/main) after a best-effort fetch.
            let base = match task.base_branch.as_deref() {
                Some(explicit) => workspace::resolve_commit(&root, explicit)?,
                None => workspace::source::resolve_source(&root, self.store.session_source_branch(session_id)?.as_deref(), true)?.commit,
            };
            let (base_dir, limit, projects) = self.store.worktree_config()?;
            let claim = self.store.worktree_claim(session_id, control.revision, &task.id, true)?.ok_or("worktree claim unavailable")?;
            let created = workspace::create_claimed(&root, &task.id, &base, base_dir.as_deref(), limit, &projects, &claim)?.ok_or("worktree creation disabled")?;
            if created.created_branch {
                self.store.establish_worktree_claim(session_id, control.revision, &task.id, &claim)?;
            } else if !self.store.worktree_claim_established(session_id, control.revision, &task.id)? {
                return Err("worktree claim was never established by this task; manage it in Settings > Worktrees".into());
            }
            if created.created_branch { session::record_start_commit(&self.store, session_id, &task.id, control.revision, &base)?; }
            (PathBuf::from(created.worktree.path).canonicalize().map_err(|e| e.to_string())?, created.worktree.branch)
        } else {
            if git { let base = workspace::resolve_commit(&root, "HEAD")?; session::record_start_commit(&self.store, session_id, &task.id, control.revision, &base)?; }
            (root, None)
        };
        *workspace = Some((cwd.clone(), branch.clone()));
        let placeholder = clean_title(&task.title);
        if !placeholder.is_empty() {
            let _ = self.store.set_placeholder_title(session_id, &placeholder);
        }
        let mut after = 0;
        let mut first_user_message = None;
        let mut retry: Option<(String, bool)> = None;
        let mut resume = false;
        loop {
            let page = self.store.events(session_id, after, 500)?;
            if page.is_empty() { break; }
            let count = page.len();
            for event in page {
                after = event.id;
                if event.payload.get("plan_task_id").and_then(|v| v.as_str()) != Some(task.id.as_str()) { continue; }
                match event.kind.as_str() {
                    // A retried initial turn keeps the Goal/Files/Worktree prompt; only a retried follow-up replays its own text.
                    "retry" => {
                        let initial = event.payload.get("user_message_event_id").and_then(|v| v.as_i64()).is_some_and(|id| Some(id) == first_user_message);
                        retry = event.payload.get("text").and_then(|v| v.as_str()).map(|text| (text.to_owned(), initial));
                        resume = event.payload.get("resume").and_then(|v| v.as_bool()).unwrap_or(false);
                    }
                    "user_message" => { first_user_message.get_or_insert(event.id); retry = None; resume = false; }
                    _ => {}
                }
            }
            if count < 500 { break; }
        }
        let follow_up_text = retry.as_ref().filter(|(_, initial)| !initial).map(|(text, _)| text.clone());
        // A resumed (evicted) agent has a new process, so it needs the transcript like a fresh turn (ADR-0083.D1).
        let fresh_turn = follow_up_text.is_none() || resume;
        let is_single_task_chat = self.plan(session_id)?.map(|plan| plan.tasks.iter().filter(|task| !session::is_sub_agent(task)).count() == 1 && task.files.is_empty()).unwrap_or(false);
        let mut prompt = if let Some(text) = follow_up_text { text } else if let Some(envelope) = task.prompt.clone() { envelope } else if is_single_task_chat {
            task.title.clone()
        } else {
            let mut wrapped = format!("Goal: {}\n", task.title);
            if !task.files.is_empty() { wrapped.push_str("\nFiles:\n"); for path in &task.files { wrapped.push_str(&format!("- {path}\n")); } }
            wrapped.push_str(&format!("\nWorktree: {}", cwd.display()));
            wrapped
        };
        // ADR-0049.D1: a fresh ACP session knows nothing, so the session's own transcript seeds it. A follow-up
        // replayed on retry keeps its prompt.
        let is_sub = session::is_sub_agent(&task);
        let transcript = if fresh_turn {
            session::transcript::Transcript::load(&self.store, session_id, &task.id).unwrap_or_else(|error| {
                if let Ok(events) = control.events.lock() { let _ = events.append("agent_log", json!({"text": format!("Could not load the session transcript: {error}")})); }
                session::transcript::Transcript::default()
            })
        } else { session::transcript::Transcript::default() };
        // ADR-0018.D5: only the first message of a session names it; sub-agents, later runs and retries never do.
        let generate_title = !is_sub && first_attempt && retry.is_none() && transcript.is_empty();
        // ADR-0049.D2: a sub-agent never receives the transcript, only a brief written from it.
        let brief_job = (is_sub && fresh_turn && !transcript.is_empty()).then(|| (transcript.clone(), prompt.clone()));
        // ADR-0020.D4: a first-turn command goes without the transcript, so keep it for the next ordinary message.
        let history = (!is_sub && fresh_turn && !transcript.is_empty()).then(|| transcript.render());
        // ADR-0020.D4: the text as typed; a sub-agent's first turn is always a brief, never a command.
        let raw_prompt = (!is_sub).then(|| prompt.clone());
        if let Some(history) = &history {
            prompt = session::transcript::continuation_prompt(history, &prompt);
        }
        let concise = self.store.session_concise(session_id).unwrap_or(false);
        let has_skills = self.resolved_data_dir().ok().is_some_and(|dir| !crate::skills::list_skills(&dir, Some(&cwd)).is_empty());
        prompt = apply_instructions_with_skills(&prompt, concise, has_skills);
        let mut handoff = json!({"goal": task.title, "worktree_path": cwd});
        if !task.files.is_empty() { handoff["files"] = json!(task.files.iter().map(|path| json!({"path": path})).collect::<Vec<_>>()); }
        let record_handoff = first_attempt && retry.is_none();
        {
            let mut events = control.events.lock().map_err(|_| "event lock poisoned")?;
            events.set_harness(Some(task.harness.clone()));
            if first_attempt {
                events.set_branch(branch);
                if record_handoff {
                    events.append("user_message", json!({"text": task.title}))?;
                    // A sub-agent's handoff is recorded once its brief exists, so it shows what was sent.
                    if brief_job.is_none() { events.append("handoff", json!({"handoff": handoff}))?; }
                }
            }
        }
        let (incoming, mut receiver) = mpsc::unbounded_channel::<Incoming>();
        let queued_permissions = Arc::new(Mutex::new(Vec::<QueuedPermission>::new()));
        let worker_queued = queued_permissions.clone();
        let worker_control = control.clone();
        let worker_store = self.store.clone();
        let worker_runner = self.clone();
        let worker_task_id = task.id.clone();
        let worker_harness = task.harness.clone();
        let event_worker = tauri::async_runtime::spawn(async move {
            while let Some(message) = receiver.recv().await {
                match message {
                    Incoming::Update(notification) => {
                        if let agent_client_protocol::v1::schema::SessionUpdate::ConfigOptionUpdate(cfg_update) = &notification.update {
                            let changed = worker_control.active_session.lock().ok().and_then(|active| active.as_ref().map(|active| {
                                let model = find_model_config(&cfg_update.config_options).and_then(|(_, _, current)| current);
                                let effort = agent::parse_effort_catalog(Some(&cfg_update.config_options)).and_then(|catalog| catalog.current);
                                let mode = find_mode_config(&cfg_update.config_options).map(|(_, _, current)| current);
                                active.current_model != model
                                    || active.effort.as_ref().and_then(|catalog| catalog.current.as_ref()) != effort.as_ref()
                                    || (!active.native_modes && active.current_mode != mode)
                            })).unwrap_or(true);
                            if changed { worker_runner.invalidate_team_status(session_id, &worker_task_id, &worker_control); }
                            refresh_config_models(&worker_control, &cfg_update.config_options, None)?;
                            if let Err(error) = refresh_effort(&worker_control, &worker_store, session_id, &cfg_update.config_options) {
                                if let Ok(events) = worker_control.events.lock() {
                                    let _ = events.append("agent_log", json!({"text": format!("Failed to refresh effort: {error}")}));
                                }
                            }
                            let mut mode_update = None;
                            if let Ok(mut active_lock) = worker_control.active_session.lock() {
                                if let Some(active) = active_lock.as_mut().filter(|active| !active.native_modes) {
                                    active.mode_revision = active.mode_revision.wrapping_add(1);
                                    let next = find_mode_config(&cfg_update.config_options);
                                    let (id, modes, current) = match next {
                                        Some((id, modes, current)) if !modes.is_empty() => (Some(id), modes, Some(current)),
                                        _ => (None, Vec::new(), None),
                                    };
                                    if active.mode_config_id != id || active.available_modes != modes || active.current_mode != current {
                                        active.mode_config_id = id;
                                        active.available_modes = modes;
                                        active.current_mode = current;
                                        let available: Vec<_> = active.available_modes.iter().map(|mode| json!({ "id": mode.id.0.as_ref(), "name": mode.name })).collect();
                                        mode_update = Some(json!({ "available": available, "current": active.current_mode }));
                                    }
                                }
                            }
                            if let Some(payload) = mode_update {
                                worker_control.events.lock().map_err(|_| "event lock poisoned")?.append("session_modes", payload)?;
                            }
                        }
                        if let agent_client_protocol::v1::schema::SessionUpdate::CurrentModeUpdate(mode_update) = &notification.update {
                            let changed = {
                                let mut active = worker_control.active_session.lock().map_err(|_| "active session lock poisoned")?;
                                match active.as_mut().filter(|active| active.native_modes) {
                                    Some(active) => {
                                        active.mode_revision = active.mode_revision.wrapping_add(1);
                                        let mode_id = mode_update.current_mode_id.0.to_string();
                                        if active.current_mode.as_deref() == Some(mode_id.as_str()) { None } else { active.current_mode = Some(mode_id.clone()); Some(mode_id) }
                                    }
                                    None => None,
                                }
                            };
                            if let Some(current) = changed {
                                worker_runner.invalidate_team_status(session_id, &worker_task_id, &worker_control);
                                worker_control.events.lock().map_err(|_| "event lock poisoned")?.append("session_mode_changed", json!({"current": current}))?;
                            }
                        }
                        let proposal = match &notification.update {
                            agent_client_protocol::v1::schema::SessionUpdate::ToolCall(call) => Some((events::scoped_tool_id(&notification.session_id.0, &call.tool_call_id.0), Some(serde_json::to_value(&call.content).map_err(|e| e.to_string())?), matches!(call.status, agent_client_protocol::v1::schema::ToolCallStatus::Completed | agent_client_protocol::v1::schema::ToolCallStatus::Failed))),
                            agent_client_protocol::v1::schema::SessionUpdate::ToolCallUpdate(call) => Some((events::scoped_tool_id(&notification.session_id.0, &call.tool_call_id.0), call.fields.content.as_ref().map(serde_json::to_value).transpose().map_err(|e| e.to_string())?, matches!(call.fields.status, Some(agent_client_protocol::v1::schema::ToolCallStatus::Completed | agent_client_protocol::v1::schema::ToolCallStatus::Failed)))),
                            _ => None,
                        };
                        if let Some((tool_id, content, terminal)) = proposal {
                            {
                                let mut pending = worker_control.pending.lock().map_err(|_| "permission lock poisoned")?;
                                let mut events = worker_control.events.lock().map_err(|_| "event lock poisoned")?;
                                if terminal || content.is_some() { supersede_permissions(&mut pending, &mut events, &tool_id, content.as_ref(), terminal)?; }
                            }
                            worker_control.events.lock().map_err(|_| "event lock poisoned")?.update_scoped(notification.update, &notification.session_id.0)?;
                        } else {
                            worker_control.events.lock().map_err(|_| "event lock poisoned")?.update_scoped(notification.update, &notification.session_id.0)?;
                        }
                    }
                    Incoming::Stderr(line) => worker_control.events.lock().map_err(|_| "event lock poisoned")?.stderr_line(&line)?,
                    Incoming::Flush(done) => { worker_control.events.lock().map_err(|_| "event lock poisoned")?.flush()?; let _ = done.send(()); },
                    Incoming::Permission(request, reply, superseded) => {
                        // The UI echoes this opaque ID; the responder retains the real wire ID.
                        let request_id = format!("perm-{}", uuid::Uuid::new_v4());
                        let allow = request.options.iter().find(|o| o.kind == PermissionOptionKind::AllowOnce).map(|o| o.option_id.clone());
                        let deny = request.options.iter().find(|o| o.kind == PermissionOptionKind::RejectOnce).map(|o| o.option_id.clone());
                        let allow_always = request.options.iter().find(|o| o.kind == PermissionOptionKind::AllowAlways).map(|o| o.option_id.clone());
                        let allow_always_flag = allow_always.is_some();
                        let operation = request.tool_call.fields.title.clone().unwrap_or_else(|| request.tool_call.tool_call_id.0.to_string());
                        let target = request.tool_call.fields.locations.as_ref().and_then(|locations| locations.first()).map(|location| location.path.clone());
                        let (tx, rx) = oneshot::channel();
                        let mut should_notify = false;
                        let can_allow = allow.is_some();
                        let notice_title: String = operation.chars().flat_map(char::escape_default).collect();
                        let notice_operation = target.as_ref().map(|path| {
                            let safe_path: String = path.to_string_lossy().chars().flat_map(char::escape_default).collect();
                            format!("{notice_title}: {safe_path}")
                        }).unwrap_or(notice_title);
                        let tool_id = events::scoped_tool_id(&request.session_id.0, &request.tool_call.tool_call_id.0);
                        let content = request.tool_call.fields.content.as_ref().map(serde_json::to_value).transpose().map_err(|e| e.to_string())?;
                        let terminal = matches!(request.tool_call.fields.status, Some(agent_client_protocol::v1::schema::ToolCallStatus::Completed | agent_client_protocol::v1::schema::ToolCallStatus::Failed));
                        if terminal || content.is_some() {
                            let mut pending = worker_control.pending.lock().map_err(|_| "permission lock poisoned")?;
                            let mut events = worker_control.events.lock().map_err(|_| "event lock poisoned")?;
                            supersede_permissions(&mut pending, &mut events, &tool_id, content.as_ref(), terminal)?;
                        }
                        let (diffs, truncated) = if let Some(content) = request.tool_call.fields.content.as_deref() {
                            worker_control.events.lock().map_err(|_| "event lock poisoned")?.proposed_diffs(&tool_id, content)
                        } else { (Vec::new(), false) };
                        // @adr ADR-0093.D2
                        let global_allow_shell_operators = worker_runner
                            .store
                            .get_setting("permissions.allow_shell_operators")
                            .ok()
                            .flatten()
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false);
                        let raw_command = permissions::extract_raw_command(request.tool_call.fields.raw_input.as_ref());
                        let strict_tokens = raw_command
                            .as_deref()
                            .and_then(|cmd| permissions::parse_command_tokens(cmd, false));
                        let permissive_tokens = if strict_tokens.is_none() {
                            raw_command
                                .as_deref()
                                .and_then(|cmd| permissions::parse_command_tokens(cmd, true))
                        } else {
                            None
                        };
                        let has_shell_operators = strict_tokens.is_none() && permissive_tokens.is_some();
                        let parsed_tokens = strict_tokens.or(permissive_tokens);
                        let (rule_tokens, is_mcp) = if let Some(tokens) = parsed_tokens {
                            (Some(tokens), false)
                        } else if let Some(mcp_tokens) = permissions::extract_mcp_tool_prefix(&operation, request.tool_call.fields.raw_input.as_ref()) {
                            (Some(mcp_tokens), true)
                        } else {
                            (None, false)
                        };
                        let command_prefix = rule_tokens
                            .as_deref()
                            .filter(|_| is_mcp || !has_shell_operators || global_allow_shell_operators)
                            .map(|tokens| if is_mcp { tokens.to_vec() } else { permissions::derive_command_prefix(tokens) })
                            .filter(|p| !p.is_empty());
                        let project_id = worker_runner.store.session_project_id(session_id).ok().flatten();
                        let matched_rule = if !*worker_control.stop.borrow() && !terminal && !superseded.load(Ordering::Relaxed) {
                            rule_tokens.as_deref().and_then(|tokens| {
                                worker_runner
                                    .store
                                    .match_permission_rule_for_kind(project_id, tokens, is_mcp)
                                    .ok()
                                    .flatten()
                                    .filter(|rule| is_mcp || !has_shell_operators || global_allow_shell_operators || rule.allow_shell_operators)
                            })
                        } else {
                            None
                        };
                        let auto_decision = matched_rule.as_ref().and_then(|rule| {
                            let option = if rule.decision == "allow" { allow.clone() } else { deny.clone() };
                            option.map(|opt| (rule, opt))
                        });
                        {
                            let mut queued = worker_queued.lock().map_err(|_| "queued permission lock poisoned")?;
                            let mut pending = worker_control.pending.lock().map_err(|_| "permission lock poisoned")?;
                            let mut events = worker_control.events.lock().map_err(|_| "event lock poisoned")?;
                            events.flush()?;
                            let mut payload = json!({"request_id": request_id, "operation": operation, "can_allow": allow.is_some(), "can_deny": deny.is_some(), "allow_always": allow_always_flag});
                            if let Some(kind) = request.tool_call.fields.kind.as_ref() { payload["tool_kind"] = json!(kind); }
                            if !diffs.is_empty() { payload["proposed_diffs"] = json!(diffs); }
                            if truncated { payload["proposed_diffs_truncated"] = json!(true); }
                            let expects_diff = matches!(request.tool_call.fields.kind, None | Some(agent_client_protocol::v1::schema::ToolKind::Edit | agent_client_protocol::v1::schema::ToolKind::Delete | agent_client_protocol::v1::schema::ToolKind::Move));
                            if request.tool_call.fields.content.is_none() && expects_diff { payload["proposed_diffs_unavailable"] = json!(true); }
                            if let Some(target) = target { payload["target"] = json!(target); }
                            if let Some(prefix) = &command_prefix { payload["command_prefix"] = json!(prefix); }
                            if is_mcp { payload["is_mcp"] = json!(true); }
                            if let Some(cmd) = &raw_command { payload["command"] = json!(cmd); }
                            if project_id.is_some() { payload["has_project"] = json!(true); }
                            events.append("permission_request", payload)?;
                            if *worker_control.stop.borrow() || terminal || superseded.load(Ordering::Relaxed) {
                                if !pending.values().any(|permission| permission.tool_id == tool_id) { events.discard_diffs(&tool_id); }
                                events.append("permission_resolved", json!({"request_id": request_id, "decision": "cancelled"}))?;
                                let _ = tx.send(RequestPermissionOutcome::Cancelled);
                            } else if let Some((rule, option)) = auto_decision {
                                if rule.decision == "deny" && !pending.values().any(|permission| permission.tool_id == tool_id) {
                                    events.discard_diffs(&tool_id);
                                }
                                events.append("permission_resolved", json!({"request_id": request_id, "decision": rule.decision, "auto": true, "rule_id": rule.id}))?;
                                let _ = worker_runner.store.record_permission_history(permissions::NewPermissionHistory {
                                    session_id: Some(session_id),
                                    project_id,
                                    task_id: &worker_task_id,
                                    harness: &worker_harness,
                                    command: raw_command.as_deref(),
                                    operation: &operation,
                                    decision: &rule.decision,
                                    source: "rule",
                                    scope: Some(&rule.scope),
                                    rule_id: Some(rule.id),
                                });
                                let _ = tx.send(RequestPermissionOutcome::Selected(SelectedPermissionOutcome::new(option)));
                            } else {
                                pending.insert(request_id.clone(), PendingPermission {
                                    allow,
                                    deny,
                                    allow_always,
                                    tool_id,
                                    content,
                                    meta: PermissionMeta {
                                        harness: worker_harness.clone(),
                                        operation,
                                        raw_command,
                                        command_prefix,
                                        project_id,
                                        is_mcp,
                                    },
                                    answer: tx,
                                });
                                should_notify = true;
                            }
                            queued.retain(|entry| !Arc::ptr_eq(&entry.superseded, &superseded));
                        }
                        if should_notify {
                            if let Some(app) = worker_runner.app.clone() { notify::dispatch(app, worker_runner.clone(), session_id, worker_task_id.clone(), request_id, worker_harness.clone(), notice_operation, can_allow); }
                        }
                        tauri::async_runtime::spawn(async move { reply(rx.await.unwrap_or(RequestPermissionOutcome::Cancelled)); });
                    }
                }
            }
            Ok::<(), String>(())
        });
        let stderr = incoming.clone();
        let stderr_count = AtomicU64::new(0);
        let agent = AcpAgent::new(AcpAgentConfig::new(spec.program).args(spec.args).envs(self.store.gh_env_for_session(session_id))).with_debug(move |line, direction| {
            if direction == LineDirection::Stderr && stderr_count.fetch_add(1, Ordering::Relaxed) <= 500 { let _ = stderr.send(Incoming::Stderr(line.to_owned())); }
        });
        let notifications = incoming.clone();
        let permissions = incoming.clone();
        let foreground_events = incoming.clone();
        let foreground = control.clone();
        let result_runner = self.clone();
        let result_task = task.clone();
        let capability_store = self.store.clone();
        // ADR-0012.D9: the main agent gets the orchestration tools; sub-agents never do.
        // ADR-0085.D5: the bentobox MCP server also serves skills to every harness.
        let orchestration_url = self.orchestration.url_for_agent(self, session_id, is_sub, Some(cwd.clone())).await.ok();
        let orchestration_runner = self.clone();
        let orchestration_events = control.events.clone();
        let mcp_store = self.store.clone();
        let mcp_audit = self.audit.clone();
        let mcp_team = task.team.clone();
        let mcp_harness = task.harness.clone();
        let mcp_is_sub = is_sub;
        let mcp_has_skills = has_skills;
        let harness = task.harness.clone();
        let task_id_clone = task.id.clone();
        let task_title_clone = task.title.clone();
        let outcome = Arc::new(Mutex::new(("failed", Some("protocol_error".to_string()))));
        let final_outcome = outcome.clone();
        let (commands_tx, mut commands_rx) = watch::channel(None::<Vec<String>>);
        let title_sessions = Arc::new(Mutex::new(HashMap::<SessionId, Arc<Mutex<String>>>::new()));
        let title_notifs = title_sessions.clone();
        let title_perms = title_sessions.clone();
        let title_emitter = self.title_emit.clone();
        let probe_store = self.store.clone();
        let probe_harness = harness.clone();
        let binary_version = tauri::async_runtime::spawn_blocking(move || {
            let overrides = match probe_store.harness_overrides() {
                Ok(overrides) => overrides,
                Err(error) => return Err(error),
            };
            let Some(path) = std::env::var_os("PATH") else { return Ok(None); };
            Ok(agent::CapabilityRegistry::get(&probe_harness).and_then(|adapter| adapter.detect(&path, &overrides)).and_then(|detected| detected.capabilities.binary_version))
        }).await.map_err(|e| e.to_string())?.unwrap_or_else(|error| {
            if let Ok(events) = control.events.lock() { let _ = events.append("agent_log", json!({"text": format!("failed to read harness overrides: {error}")})); }
            None
        });
        let harness_version = binary_version.clone();
        let notification_control = control.clone();
        let permission_control = control.clone();
        let notification_queued = queued_permissions.clone();
        let permission_queued = queued_permissions.clone();
        let connection = Client.v1()
            .on_receive_notification(async move |notification: SessionNotification, _cx| {
                let title_buf = title_notifs.lock().unwrap().get(&notification.session_id).cloned();
                if let Some(buf) = title_buf {
                    if let agent_client_protocol::v1::schema::SessionUpdate::AgentMessageChunk(chunk) = notification.update {
                        if let ContentBlock::Text(text) = chunk.content {
                            buf.lock().unwrap().push_str(&text.text);
                        }
                    }
                    return Ok(());
                }
                // Invalidate at receipt as well as in the worker: a user response must not
                // overtake a superseding update already queued behind other events.
                let proposal = match &notification.update {
                    agent_client_protocol::v1::schema::SessionUpdate::ToolCall(call) => Some((events::scoped_tool_id(&notification.session_id.0, &call.tool_call_id.0), serde_json::to_value(&call.content).ok(), matches!(call.status, agent_client_protocol::v1::schema::ToolCallStatus::Completed | agent_client_protocol::v1::schema::ToolCallStatus::Failed))),
                    agent_client_protocol::v1::schema::SessionUpdate::ToolCallUpdate(call) => Some((events::scoped_tool_id(&notification.session_id.0, &call.tool_call_id.0), call.fields.content.as_ref().and_then(|content| serde_json::to_value(content).ok()), matches!(call.fields.status, Some(agent_client_protocol::v1::schema::ToolCallStatus::Completed | agent_client_protocol::v1::schema::ToolCallStatus::Failed)))),
                    _ => None,
                };
                if let Some((tool_id, content, terminal)) = proposal {
                    if terminal || content.is_some() {
                        if let Ok(mut queued) = notification_queued.lock() {
                            if let Ok(mut pending) = notification_control.pending.lock() {
                                supersede_queued(&mut queued, &tool_id, content.as_ref(), terminal);
                                if let Ok(mut events) = notification_control.events.lock() {
                                    let _ = supersede_permissions(&mut pending, &mut events, &tool_id, content.as_ref(), terminal);
                                }
                            }
                        }
                    }
                }
                if matches!(&notification.update, agent_client_protocol::v1::schema::SessionUpdate::CurrentModeUpdate(_)) {
                    if let Ok(mut active) = notification_control.active_session.lock() {
                        if let Some(active) = active.as_mut().filter(|active| active.native_modes) {
                            active.mode_revision = active.mode_revision.wrapping_add(1);
                        }
                    }
                }
                if matches!(&notification.update, agent_client_protocol::v1::schema::SessionUpdate::ConfigOptionUpdate(_)) {
                    if let Ok(mut active) = notification_control.active_session.lock() {
                        if let Some(active) = active.as_mut().filter(|active| !active.native_modes) {
                            active.mode_revision = active.mode_revision.wrapping_add(1);
                        }
                    }
                }
                if let agent_client_protocol::v1::schema::SessionUpdate::AvailableCommandsUpdate(update) = &notification.update {
                    commands_tx.send_replace(Some(update.available_commands.iter().map(|command| command.name.trim_start_matches('/').to_owned()).collect()));
                }
                let _ = notifications.send(Incoming::Update(notification));
                Ok(())
            }, agent_client_protocol::on_receive_notification!())
            .on_receive_request(async move |request: RequestPermissionRequest, responder, _cx| {
                if title_perms.lock().unwrap().contains_key(&request.session_id) {
                    let _ = responder.respond(RequestPermissionResponse::new(RequestPermissionOutcome::Cancelled));
                    return Ok(());
                }
                let queued_tool = events::scoped_tool_id(&request.session_id.0, &request.tool_call.tool_call_id.0);
                let queued_content = request.tool_call.fields.content.as_ref().and_then(|content| serde_json::to_value(content).ok());
                let terminal = matches!(request.tool_call.fields.status, Some(agent_client_protocol::v1::schema::ToolCallStatus::Completed | agent_client_protocol::v1::schema::ToolCallStatus::Failed));
                let superseded = Arc::new(AtomicBool::new(false));
                if let Ok(mut queued) = permission_queued.lock() {
                    if let Ok(mut pending) = permission_control.pending.lock() {
                        supersede_queued(&mut queued, &queued_tool, queued_content.as_ref(), terminal);
                        if terminal || queued_content.is_some() {
                            if let Ok(mut events) = permission_control.events.lock() {
                                let _ = supersede_permissions(&mut pending, &mut events, &queued_tool, queued_content.as_ref(), terminal);
                            }
                        }
                        queued.push(QueuedPermission { tool_id: queued_tool, content: queued_content, superseded: superseded.clone() });
                    } else { superseded.store(true, Ordering::Relaxed); }
                } else { superseded.store(true, Ordering::Relaxed); }
                let reply = Box::new(move |answer| { let _ = responder.respond(RequestPermissionResponse::new(answer)); });
                let _ = permissions.send(Incoming::Permission(request, reply, superseded));
                Ok(())
            }, agent_client_protocol::on_receive_request!())
            .connect_with(agent, move |connection: ConnectionTo<Agent>| async move {
                let handshake = async {
                    let init = connection.send_request(InitializeRequest::new(ProtocolVersion::V1).client_info(Implementation::new("bentobox", "0.1.0")).client_capabilities(ClientCapabilities::default().terminal(false).session(ClientSessionCapabilities::default().compaction(CompactionCapabilities::new())))).block_task().await?;
                    let _ = capability_store.set_capability(&format!("acp:{harness}"), &serde_json::to_value(&init.agent_capabilities).unwrap_or_default());
                    let mut new_session = NewSessionRequest::new(cwd.clone());
                    let mcp_url = orchestration_url.clone().filter(|_| init.agent_capabilities.mcp_capabilities.http);
                    let mut all_mcp_servers = Vec::new();
                    if let Some(url) = &mcp_url {
                        all_mcp_servers.push(McpServer::Http(McpServerHttp::new("bentobox", url.clone())));
                    }
                    if !mcp_is_sub && orchestration_url.is_some() {
                        if let Ok(events) = orchestration_events.lock() { let _ = events.append(if mcp_url.is_some() { "orchestration_ready" } else { "orchestration_unavailable" }, json!({})); }
                        let started = orchestration_runner.orchestration.settle_pending(&orchestration_runner, session_id, mcp_url.is_some());
                        if !started.is_empty() { if let Ok(events) = orchestration_events.lock() { let _ = events.append("agent_log", json!({"level": "warn", "text": format!("{harness} cannot take orchestration tools, so BentoBox started {} directly.", started.join(", "))})); } }
                    }
                    if mcp_has_skills && !init.agent_capabilities.mcp_capabilities.http {
                        if let Ok(events) = orchestration_events.lock() {
                            let _ = events.append("skills_unavailable", json!({"harness": mcp_harness, "reason": "harness does not advertise mcpCapabilities.http"}));
                        }
                    }
                    let project_id = mcp_store.connection().ok().and_then(|conn| {
                        conn.query_row("SELECT project_id FROM sessions WHERE id = ?1", [session_id], |row| row.get::<_, Option<i64>>(0)).ok().flatten()
                    });
                    let caps_clone = init.agent_capabilities.mcp_capabilities.clone();
                    let prepared_res = tauri::async_runtime::spawn_blocking(move || {
                        let secrets = crate::mcp::secrets::KeychainSecretStore;
                        let inspector = |server: &crate::mcp::McpServerRecord, env: &HashMap<String, String>, headers: &HashMap<String, String>| {
                            if server.tool_hash.is_empty() {
                                return Ok(server.tools.clone());
                            }
                            if server.transport == "stdio" {
                                crate::mcp::inspect::inspect_stdio_server(&server.command, &server.args, env)
                            } else {
                                tauri::async_runtime::block_on(crate::mcp::inspect::inspect_remote_server(&server.url, headers))
                            }
                        };
                        crate::mcp::prepare_servers_for_session(
                            &mcp_store,
                            mcp_audit.as_ref(),
                            &secrets,
                            session_id,
                            project_id,
                            Some(mcp_team.as_str()).filter(|s| !s.is_empty()),
                            mcp_is_sub,
                            &mcp_harness,
                            &caps_clone,
                            Some(inspector),
                        )
                    }).await.map_err(|e| e.to_string());
                    if let Ok(Ok(prepared)) = prepared_res {
                        if !prepared.attached.is_empty() || !prepared.skipped.is_empty() || !prepared.audit_warnings.is_empty() {
                            if let Ok(events) = orchestration_events.lock() {
                                let _ = events.append("mcp_servers_status", json!({
                                    "attached": prepared.attached,
                                    "skipped": prepared.skipped,
                                    "audit_warnings": prepared.audit_warnings,
                                }));
                            }
                        }
                        all_mcp_servers.extend(prepared.mcp_servers);
                    }
                    if !all_mcp_servers.is_empty() {
                        new_session = new_session.mcp_servers(all_mcp_servers);
                    }
                    let session = connection.send_request(new_session).block_task().await;
                    if session.as_ref().err().is_some_and(|error| error.code == agent_client_protocol::ErrorCode::AUTH_REQUIRED) && !init.auth_methods.is_empty() { *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = ("failed", Some("authentication_required".into())); }
                    session
                };
                let session = tokio::select! {
                    result = tokio::time::timeout(handshake_timeout, handshake) => match result {
                        Ok(result) => result?,
                        Err(_) => { *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = ("failed", Some("handshake_timeout".into())); return Ok(()); }
                    },
                    _ = stop.changed() => { *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = ("cancelled", None); return Ok(()); }
                };
                let mut session_configs = session.config_options;
                let fallback = session_configs.as_deref().and_then(find_mode_config);
                let native_modes = session.modes.filter(|modes| !modes.available_modes.is_empty());
                let has_native_modes = native_modes.is_some();
                let (modes, mut mode_config_id) = match native_modes {
                    Some(modes) => (Some((modes.available_modes, modes.current_mode_id.0.to_string())), None),
                    None => match fallback {
                        Some((id, available, current)) if !available.is_empty() => (Some((available, current)), Some(id)),
                        _ => (None, None),
                    },
                };
                let mut initial_modes_payload = None;
                let (available_modes, initial_mode) = if let Some((mut available, initial)) = modes {
                    let target = if available.iter().any(|m| m.id.0.as_ref() == "auto") {
                        Some("auto")
                    } else if available.iter().any(|m| m.id.0.as_ref() == "acceptEdits") {
                        Some("acceptEdits")
                    } else if available.iter().any(|m| m.id.0.as_ref() == "default") {
                        Some("default")
                    } else if initial != "bypassPermissions" {
                        Some(initial.as_str())
                    } else {
                        available.iter().find(|m| m.id.0.as_ref() != "bypassPermissions").map(|m| m.id.0.as_ref())
                    };
                    let mut current_id = initial.clone();
                    let mut returned_modes = None;
                    if let Some(target_mode) = target {
                        if target_mode != current_id {
                            let applied = if let Some(id) = &mode_config_id {
                                match connection.send_request(SetSessionConfigOptionRequest::new(session.session_id.clone(), id.clone(), SessionConfigOptionValue::from(SessionConfigValueId::new(target_mode)))).block_task().await {
                                    Ok(response) => { returned_modes = Some(find_mode_config(&response.config_options)); session_configs = Some(response.config_options); true },
                                    Err(error) => { if let Ok(events) = foreground.events.lock() { let _ = events.append("agent_log", json!({"level": "error", "text": format!("Could not apply session mode {target_mode}: {error}")})); } false },
                                }
                            } else {
                                match connection.send_request(SetSessionModeRequest::new(session.session_id.clone(), SessionModeId::new(target_mode))).block_task().await {
                                    Ok(_) => true,
                                    Err(error) => { if let Ok(events) = foreground.events.lock() { let _ = events.append("agent_log", json!({"level": "error", "text": format!("Could not apply session mode {target_mode}: {error}")})); } false },
                                }
                            };
                            if applied {
                                current_id = target_mode.to_string();
                            }
                        }
                    }
                    if let Some(returned) = returned_modes {
                        match returned {
                            Some((id, modes, current)) if !modes.is_empty() => { mode_config_id = Some(id); available = modes; current_id = current; }
                            _ => { mode_config_id = None; available.clear(); }
                        }
                    }
                    let current = if available.is_empty() { None } else { Some(current_id) };
                    let mode_list: Vec<_> = available.iter().map(|m| json!({ "id": m.id.0.as_ref(), "name": m.name })).collect();
                    initial_modes_payload = Some(json!({ "available": mode_list, "current": current }));
                    (available, current)
                } else {
                    (Vec::new(), None)
                };
                let mut initial_models_payload = None;
                let (model_config_id, available_models, initial_model) = if let Some(configs) = session_configs.as_deref() {
                    if let Some((cfg_id, models, current)) = find_model_config(configs) {
                        if !models.is_empty() {
                            let catalog = agent::ModelCatalog { cached_at: None,
                                models: models.clone(),
                                current_model: current.clone(),
                                effort: agent::parse_effort_catalog(session_configs.as_deref()),
                                status: "ready".into(),
                                note: None,
                            };
                            let _ = agent::cache_probe_if_current(&capability_store, &harness, harness_version.as_deref(), catalog_generation, &catalog);
                        } else {
                            let catalog = agent::ModelCatalog { cached_at: None,
                                models: Vec::new(),
                                current_model: None,
                                effort: agent::parse_effort_catalog(session_configs.as_deref()),
                                status: "unadvertised".into(),
                                note: None,
                            };
                            let _ = agent::cache_probe_if_current(&capability_store, &harness, harness_version.as_deref(), catalog_generation, &catalog);
                        }

                        let model_list: Vec<_> = models.iter().map(|m| json!({ "id": m.id, "name": m.name })).collect();
                        initial_models_payload = Some(json!({ "available": model_list, "current": current }));

                        (Some(cfg_id), models, current)
                    } else {
                        let catalog = agent::ModelCatalog { cached_at: None,
                            models: Vec::new(),
                            current_model: None,
                            effort: agent::parse_effort_catalog(session_configs.as_deref()),
                            status: "unadvertised".into(),
                            note: None,
                        };
                        let _ = agent::cache_probe_if_current(&capability_store, &harness, harness_version.as_deref(), catalog_generation, &catalog);
                        (None, Vec::new(), None)
                    }
                } else {
                    (None, Vec::new(), None)
                };
                let initial_effort = agent::parse_effort_catalog(session_configs.as_deref());
                let initial_effort_payload = initial_effort.as_ref().map(|effort| json!({"configId": effort.config_id, "kind": effort.kind, "available": effort.options, "current": effort.current}));

                *foreground.active_session.lock().unwrap() = Some(ActiveSession {
                    session_id: session.session_id.clone(),
                    connection: connection.clone(),
                    available_modes,
                    native_modes: has_native_modes,
                    mode_config_id,
                    current_mode: initial_mode,
                    mode_revision: 0,
                    model_config_id: model_config_id.clone(),
                    available_models: available_models.clone(),
                    current_model: initial_model.clone(),
                    model_revision: 0,
                    initial_model: initial_model.clone(),
                    initial_effort: initial_effort.as_ref().and_then(|e| e.current.clone()),
                    effort: initial_effort,
                    effort_applied: false,
                    effort_pending: false,
                });
                if let Ok(events) = foreground.events.lock() {
                    if let Some(payload) = initial_modes_payload {
                        let _ = events.append("session_modes", payload);
                    }
                    if let Some(payload) = initial_models_payload {
                        let _ = events.append("session_models", payload);
                    }
                    if let Some(payload) = initial_effort_payload {
                        let _ = events.append("session_efforts", payload);
                    }
                }

                if let Some(cfg_id) = model_config_id {
                    let desired = if team_route { task.model.clone() } else { task.model.clone().or_else(|| capability_store.session_model(session_id).ok().flatten()) };
                    if let Some(desired_model) = desired {
                        if available_models.iter().any(|m| m.id == desired_model) {
                            let (current_now, model_revision) = {
                                let active = foreground.active_session.lock().unwrap();
                                (active.as_ref().and_then(|a| a.current_model.clone()), active.as_ref().map(|a| a.model_revision).unwrap_or_default())
                            };
                            if current_now.as_deref() != Some(&desired_model) {
                                let set_req = SetSessionConfigOptionRequest::new(
                                    session.session_id.clone(),
                                    cfg_id,
                                    SessionConfigOptionValue::from(SessionConfigValueId::new(desired_model.clone())),
                                );
                                if let Ok(response) = connection.send_request(set_req).block_task().await {
                                    let applied = match refresh_config_models(&foreground, &response.config_options, Some(model_revision)) {
                                        Ok(applied) => applied,
                                        Err(error) => {
                                            if let Ok(events) = foreground.events.lock() { let _ = events.append("agent_log", json!({"text": format!("Failed to refresh models after model change: {error}")})); }
                                            false
                                        }
                                    };
                                    if applied {
                                        if let Err(error) = refresh_config_modes(&foreground, &response.config_options) {
                                            if let Ok(events) = foreground.events.lock() { let _ = events.append("agent_log", json!({"text": format!("Failed to refresh modes after model change: {error}")})); }
                                        }
                                        let _ = refresh_effort(&foreground, &capability_store, session_id, &response.config_options);
                                    }
                                    if task.model.is_none() && !team_route {
                                        let actual = foreground.active_session.lock().unwrap().as_ref().and_then(|active| active.current_model.clone());
                                        if let Err(error) = capability_store.set_session_model(session_id, actual.as_deref()) {
                                            if let Ok(events) = foreground.events.lock() { let _ = events.append("agent_log", json!({"text": format!("Could not save applied model: {error}")})); }
                                        }
                                    }
                                } else if let Ok(events) = foreground.events.lock() {
                                    let _ = events.append("agent_log", json!({ "text": format!("Failed to apply model {desired_model}; using agent default") }));
                                }
                            }
                        } else if let Ok(events) = foreground.events.lock() {
                            let _ = events.append("agent_log", json!({ "text": format!("Desired model {desired_model} is not available in advertised models; using agent default") }));
                        }
                    }
                }
                let desired_effort = if team_route { task.effort.clone() } else { task.effort.clone().or_else(|| capability_store.session_effort(session_id).ok().flatten()) };
                if let Some(desired) = desired_effort {
                    let mut changed = false;
                    match apply_effort(&foreground, &capability_store, session_id, Some(&desired), &mut changed).await {
                        Ok(actual) if task.effort.is_none() => {
                            if let Err(error) = capability_store.set_session_effort(session_id, actual.as_deref()) {
                                if let Ok(events) = foreground.events.lock() { let _ = events.append("agent_log", json!({"text": format!("Could not save applied effort: {error}")})); }
                            }
                        }
                        Ok(_) => {}
                        Err(error) => {
                            if let Ok(events) = foreground.events.lock() {
                                let _ = events.append("agent_log", json!({"text": format!("Could not apply effort {desired}: {error}; using agent default")}));
                            }
                        }
                    }
                }
                let title_conn = connection.clone();
                let title_task_title = task_title_clone.clone();
                let title_harness = harness.clone();
                let title_cwd = cwd.clone();
                let title_store = capability_store.clone();
                let title_map = title_sessions.clone();
                let mut title_stop = stop.clone();
                if *title_stop.borrow() { *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = ("cancelled", None); return Ok(()); }
                let title_handle = tauri::async_runtime::spawn(async move {
                    if !generate_title { return; }
                    let title_gen = async move {
                        let prompt_text = format!("Generate a short plain-text title of at most 4 words and 36 characters for the following user request. Do not include quotes, markdown formatting, or preamble:\n\n{title_task_title}");
                        let raw = side_prompt(title_conn, title_cwd, title_harness, title_map, prompt_text).await?;
                        let cleaned = clean_title(&raw);
                        if !cleaned.is_empty() {
                            if let Ok(true) = title_store.update_generated_title(session_id, &cleaned) {
                                title_emitter(session_id, &cleaned);
                            }
                        }
                        Ok::<(), String>(())
                    };
                    tokio::select! {
                        biased;
                        _ = title_stop.changed() => {},
                        _ = tokio::time::timeout(Duration::from_secs(30), title_gen) => {},
                    }
                });
                let mut prompt = prompt;
                // ADR-0049.D2: write the sub-agent's handoff brief on a cheap side session before its first turn.
                if let Some((brief_transcript, request)) = brief_job {
                    let job = side_prompt(connection.clone(), cwd.clone(), harness.clone(), title_sessions.clone(), session::transcript::brief_request(&brief_transcript.render(), &request));
                    let generated = tokio::select! {
                        biased;
                        _ = stop.changed() => {
                            let _ = title_handle.await;
                            *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = ("cancelled", None);
                            return Ok(());
                        }
                        result = tokio::time::timeout(BRIEF_TIMEOUT, job) => result.ok().and_then(Result::ok).map(|reply| reply.trim().to_owned()).filter(|reply| !reply.is_empty()),
                    };
                    let fallback = generated.is_none();
                    let brief = match generated {
                        Some(reply) => session::transcript::brief_prompt(&reply, &request),
                        None => brief_transcript.fallback_brief(&request),
                    };
                    if let Ok(events) = foreground.events.lock() {
                        if fallback { let _ = events.append("agent_log", json!({"level": "warn", "text": "Could not write a handoff brief; the sub-agent starts from the latest exchange of the main chat instead."})); }
                        if record_handoff {
                            let mut handoff = handoff.clone();
                            handoff["brief"] = json!(brief);
                            handoff["brief_fallback"] = json!(fallback);
                            let _ = events.append("handoff", json!({"handoff": handoff}));
                        }
                    }
                    prompt = apply_instructions(&brief, concise);
                }
                let mut next_prompt = prompt;
                let mut pending_item: Option<QueuedItem> = None;
                let mut is_first_prompt = true;
                let mut deferred_history = None;
                loop {
                    // ADR-0020.D4: an advertised command is sent exactly as typed.
                    let typed = match &pending_item {
                        Some(item) => (!item.subagent_result).then(|| item.text.clone()),
                        None => raw_prompt.clone(),
                    };
                    let mut command = None;
                    let mut not_run = None;
                    if let Some(name) = typed.as_deref().and_then(command_name) {
                        if is_first_prompt && commands_rx.borrow().is_none() {
                            let mut stopped = stop.clone();
                            tokio::select! {
                                _ = tokio::time::timeout(COMMAND_LIST_WAIT, commands_rx.wait_for(Option::is_some)) => {}
                                _ = stopped.changed() => {}
                            }
                        }
                        if commands_rx.borrow().as_ref().is_some_and(|names| names.iter().any(|known| known == name)) {
                            command = typed.clone();
                        } else {
                            not_run = Some(name.to_owned());
                        }
                    }
                    let dispatch = {
                        let mut queue = foreground.send_queue.lock().map_err(|_| agent_client_protocol::Error::internal_error())?;
                        if queue.closed || *stop.borrow() {
                            if let Some(item) = pending_item.take() { queue.messages.push_front(item); }
                            None
                        } else {
                            let first = std::mem::replace(&mut is_first_prompt, false);
                            let outgoing = if let Some(command) = command {
                                if first { deferred_history = history.clone(); }
                                command
                            } else if first {
                                next_prompt.clone()
                            } else {
                                if let Some(history) = deferred_history.take() {
                                    next_prompt = session::transcript::continuation_prompt(&history, &next_prompt);
                                }
                                apply_instructions(&next_prompt, capability_store.session_concise(session_id).unwrap_or(false))
                            };
                            let request = connection.send_request(PromptRequest::new(session.session_id.clone(), vec![ContentBlock::Text(TextContent::new(outgoing))])).block_task();
                            if let Some(item) = pending_item.take() {
                                if let Ok(events) = foreground.events.lock() {
                                    if let Ok(mut turn) = foreground.turn_started.lock() { *turn = Some(std::time::Instant::now()); }
                                    let _ = events.append("user_message", json!({"text": item.text, "message_id": item.id, "synthetic": item.subagent_result}));
                                    let _ = events.append("task_state", json!({"status": "running"}));
                                }
                            }
                            if let Some(name) = not_run {
                                if let Ok(events) = foreground.events.lock() { let _ = events.append("command_not_run", json!({"name": name})); }
                            }
                            Some(request)
                        }
                    };
                    let Some(request) = dispatch else { let _ = title_handle.await; *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = ("cancelled", None); return Ok(()); };
                    tokio::pin!(request);
                    let response = tokio::select! {
                        result = &mut request => result?,
                        _ = stop.changed() => {
                            let _ = connection.send_notification(CancelNotification::new(session.session_id.clone()));
                            let _ = tokio::time::timeout(STOP_GRACE, &mut request).await;
                            let _ = title_handle.await;
                            *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = ("cancelled", None);
                            return Ok(());
                        }
                    };
                    if *stop.borrow() { let _ = title_handle.await; *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = ("cancelled", None); return Ok(()); }
                    let (done, flushed) = oneshot::channel();
                    let _ = foreground_events.send(Incoming::Flush(done));
                    let _ = flushed.await;
                    // @adr ADR-0084.D1: one ledger row per turn that reports usage; a result without it writes nothing.
                    if let Some(turn) = crate::usage::turn_usage(response.usage.as_ref()) {
                        let store = capability_store.clone();
                        let harness = harness.clone();
                        let _ = tauri::async_runtime::spawn_blocking(move || {
                            let model = store.latest_model_hint(session_id).ok().flatten().or_else(|| store.session_model(session_id).ok().flatten());
                            let index = crate::pricing::default_index(&store);
                            if let Err(error) = crate::usage::record_turn(&store, index.as_deref(), session_id, &harness, model, turn) { log::warn!("usage ledger write failed: {error}"); }
                        }).await;
                    }
                    match response.stop_reason {
                        StopReason::EndTurn => {
                            let reviewed = session::transition_at_revision(&capability_store, session_id, &task_id_clone, "review", foreground.revision).is_ok();
                            if let Ok(events) = foreground.events.lock() {
                                let _ = events.append("task_state", json!({"status": "review"}));
                            }
                            if reviewed {
                                result_runner.notify_session_status(session_id, &result_task, "review", None);
                                if let Err(error) = result_runner.report_subagent_result(session_id, &result_task, &foreground, "review", None) {
                                    if let Ok(events) = foreground.events.lock() { let _ = events.append("agent_log", json!({"level": "error", "text": format!("Failed to report sub-agent result: {error}")})); }
                                }
                            }
                            loop {
                                let queued = {
                                    let mut q = foreground.send_queue.lock().ok();
                                    if *stop.borrow() {
                                        None
                                    } else {
                                        q.as_mut().and_then(|queue| queue.messages.pop_front())
                                    }
                                };
                                if let Some(item) = queued {
                                    #[cfg(test)]
                                    if let Some((ready, resume)) = foreground.dequeue_hook.lock().unwrap().take() {
                                        let _ = ready.send(());
                                        let _ = resume.recv();
                                    }
                                    if *stop.borrow() {
                                        if let Ok(mut q) = foreground.send_queue.lock() {
                                            q.messages.push_front(item);
                                        }
                                        let _ = title_handle.await;
                                        *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = ("cancelled", None);
                                        return Ok(());
                                    }
                                    let _ = session::transition_at_revision(&capability_store, session_id, &task_id_clone, "running", foreground.revision);
                                    next_prompt = item.text.clone();
                                    pending_item = Some(item);
                                    break;
                                }
                                tokio::select! {
                                    _ = stop.changed() => {
                                        let _ = title_handle.await;
                                        *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = ("cancelled", None);
                                        return Ok(());
                                    }
                                    _ = foreground.prompt_notify.notified() => {}
                                }
                            }
                            continue;
                        },
                        StopReason::Cancelled => *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = ("cancelled", None),
                        StopReason::MaxTokens => *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = ("failed", Some("max_tokens".into())),
                        StopReason::MaxTurnRequests => *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = ("failed", Some("max_turn_requests".into())),
                        StopReason::Refusal => *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = ("failed", Some("refusal".into())),
                        _ => *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = ("failed", Some("protocol_error".into())),
                    }
                    return Ok(());
                }
            });
        if let Err(error) = connection.await {
            let mut result = outcome.lock().map_err(|_| "outcome lock poisoned")?;
            if result.1.as_deref() == Some("protocol_error") && (agent_client_protocol::is_connection_terminated(&error) || agent_client_protocol::is_incoming_transport_closed(&error) || error.data.as_ref().and_then(|data| data.as_str()).is_some_and(|data| data.starts_with("Process exited with"))) {
                result.1 = Some("process_exited".into());
            }
            if let Ok(events) = control.events.lock() { let _ = events.append("agent_log", json!({"text": error.to_string()})); }
        }
        drop(incoming);
        event_worker.await.map_err(|error| error.to_string())??;
        control.events.lock().map_err(|_| "event lock poisoned")?.flush()?;
        let result = outcome.lock().map_err(|_| "outcome lock poisoned")?.clone();
        Ok(result)
    }
}

/// @adr ADR-0017.D1
#[tauri::command]
pub fn runner_start(runner: State<'_, Runner>, session_id: i64) -> Result<Vec<String>, String> { runner.start(session_id) }
/// @adr ADR-0017.D2
#[tauri::command]
pub fn runner_stop(runner: State<'_, Runner>, session_id: i64, task_id: String) -> Result<(), String> { runner.stop(session_id, &task_id) }
/// @adr ADR-0013.D4
#[tauri::command]
pub fn runner_running_count(runner: State<'_, Runner>) -> Result<usize, String> { runner.running_count() }

#[tauri::command]
pub fn notify_runnable_command(
    app: tauri::AppHandle,
    session_id: i64,
    title: String,
    command: String,
    only_when_unfocused: bool,
) {
    notify::dispatch_runnable_command(app, session_id, title, command, only_when_unfocused);
}
/// @adr ADR-0030.D2
#[tauri::command]
pub fn runner_running_team_status(runner: State<'_, Runner>) -> Result<TeamRuntimeSnapshot, String> { runner.running_team_status() }
/// @adr ADR-0026.D1
#[tauri::command]
pub async fn workspace_prune_worktrees(runner: State<'_, Runner>, repo_path: String, confirmed: Vec<workspace::ConfirmedWorktree>) -> Result<workspace::PruneResult, String> {
    let runner = runner.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runner.prune_worktrees(&repo_path, &confirmed)).await.map_err(|error| error.to_string())?
}

/// @adr ADR-0026.D1
#[tauri::command]
pub async fn workspace_prune_candidates(runner: State<'_, Runner>, repo_path: String) -> Result<Vec<workspace::Worktree>, String> {
    let runner = runner.inner().clone();
    tauri::async_runtime::spawn_blocking(move || runner.prune_candidates(&repo_path)).await.map_err(|error| error.to_string())?
}

/// @adr ADR-0013.D4
#[tauri::command]
pub async fn updater_check_beta(webview: tauri::Webview) -> Result<Option<serde_json::Value>, String> {
    let url = "https://github.com/JuniYadi/bentobox/releases/download/beta/latest.json".parse().map_err(|_| "Invalid beta update endpoint")?;
    let updater = webview.updater_builder().endpoints(vec![url]).map_err(|e| e.to_string())?.build().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else { return Ok(None); };
    let mut metadata = json!({ "currentVersion": &update.current_version, "version": &update.version, "rawJson": &update.raw_json });
    if let Some(body) = &update.body { metadata["body"] = json!(body); }
    metadata["rid"] = json!(webview.resources_table().add(update));
    Ok(Some(metadata))
}

#[cfg(target_os = "macos")]
const MACOS_RELAUNCH_SCRIPT: &str = r#"
pid="$1"
bundle="$2"
shift 2
while kill -0 "$pid" 2>/dev/null; do
  sleep 0.1
done
if [ "$#" -gt 0 ]; then
  exec /usr/bin/open "$bundle" --args "$@"
else
  exec /usr/bin/open "$bundle"
fi
"#;

/// Returns the `.app` bundle root when `current_binary` resides at `<bundle>.app/Contents/MacOS/<exe>`.
#[cfg(any(target_os = "macos", test))]
fn macos_bundle_root(current_binary: &std::path::Path) -> Option<PathBuf> {
    let macos_dir = current_binary.parent()?;
    if macos_dir.file_name() != Some(std::ffi::OsStr::new("MacOS")) {
        return None;
    }
    let contents_dir = macos_dir.parent()?;
    if contents_dir.file_name() != Some(std::ffi::OsStr::new("Contents")) {
        return None;
    }
    contents_dir.parent().map(std::path::Path::to_path_buf)
}

/// Restarts the app after an update. On macOS, `tauri::process::restart` calls
/// `/usr/bin/open -n -g` while the current process is still alive, which makes the Dock
/// create a second unpinned icon; wait for this PID to exit first before calling `open`
/// without `-n`.
/// @adr ADR-0013.D4
#[tauri::command]
pub fn updater_relaunch(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::process::CommandExt;
        let current_exe = tauri::process::current_binary(&app.env()).map_err(|e| e.to_string())?;
        if let Some(bundle_root) = macos_bundle_root(&current_exe) {
            let pid = std::process::id().to_string();
            let args: Vec<std::ffi::OsString> = app.env().args_os.iter().skip(1).cloned().collect();
            std::process::Command::new("/bin/sh")
                .arg("-c")
                .arg(MACOS_RELAUNCH_SCRIPT)
                .arg("--")
                .arg(pid)
                .arg(bundle_root)
                .args(args)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .process_group(0)
                .spawn()
                .map_err(|e| e.to_string())?;
            app.exit(0);
            return Ok(());
        }
    }
    app.restart();
}
/// @adr ADR-0017.D2
/// @adr ADR-0018.D3
#[tauri::command]
pub fn runner_respond_permission(runner: State<'_, Runner>, session_id: i64, task_id: String, request_id: String, decision: String) -> Result<(), String> { runner.respond(session_id, &task_id, &request_id, &decision) }
/// Records the targets the user named in a routed message so the main agent may start them (ADR-0012.D9).
/// @adr ADR-0012.D9
#[tauri::command]
pub fn runner_allow_subagent_targets(runner: State<'_, Runner>, session_id: i64, targets: Vec<String>, request: Option<String>) -> Result<(), String> { runner.orchestration.allow_targets(session_id, &targets, request) }
/// @adr ADR-0018.D2
#[tauri::command]
pub fn runner_send(runner: State<'_, Runner>, session_id: i64, task_id: String, text: String) -> Result<(), String> { runner.send(session_id, &task_id, text) }
/// @adr ADR-0018.D3
#[tauri::command]
pub async fn runner_set_mode(runner: State<'_, Runner>, session_id: i64, task_id: String, mode_id: String) -> Result<(), String> { runner.set_mode(session_id, &task_id, &mode_id).await }

/// @adr ADR-0021.D2
#[tauri::command]
pub async fn runner_set_model(runner: State<'_, Runner>, session_id: i64, task_id: String, model_id: String) -> Result<(), String> {
    runner.set_model(session_id, &task_id, &model_id).await
}

/// @adr ADR-0032.D2
#[tauri::command]
pub async fn runner_reset_model(runner: State<'_, Runner>, session_id: i64, task_id: String) -> Result<(), String> {
    runner.reset_model(session_id, &task_id).await
}

/// @adr ADR-0022.D1
#[tauri::command]
pub async fn runner_set_effort(runner: State<'_, Runner>, session_id: i64, task_id: String, effort_id: Option<String>) -> Result<(), String> {
    runner.set_effort(session_id, &task_id, effort_id.as_deref()).await
}

/// @adr ADR-0027.D3
#[tauri::command]
pub fn runner_retry(runner: State<'_, Runner>, session_id: i64, task_id: String) -> Result<(), String> {
    runner.retry(session_id, &task_id)
}
/// @adr ADR-0018.D5

fn clean_title(raw: &str) -> String {
    let trimmed = raw.trim().trim_matches(|c| matches!(c, '"' | '\'' | '`' | '“' | '”' | '«' | '»'));
    let single_line = trimmed.replace(['\r', '\n', '\t'], " ");
    let text = single_line.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.chars().count() <= 36 { return text; }
    let end = text.char_indices().nth(36).map(|(i, _)| i).unwrap_or(text.len());
    let prefix = &text[..end];
    prefix.rsplit_once(' ').map(|(words, _)| words).filter(|words| !words.is_empty()).unwrap_or(prefix).to_string()
}

/// @adr ADR-0012.D7
const SUBAGENT_INSTRUCTION: &str = "Summarize the sub-agent's inspection or work for the user: what it found or changed. If several sub-agents ran, compare their results.";

/// @adr ADR-0020.D2
const CONCISE_INSTRUCTION: &str = "Keep replies short and direct. Do not describe the repository or your tools unless asked.";

/// Some harness models default to another language (for example Chinese) when nothing says otherwise.
/// @adr ADR-0020.D3
const LANGUAGE_INSTRUCTION: &str = "Reply in the same language as the user's latest message unless asked otherwise.";
/// How long a first turn waits for the agent's command list (ADR-0020.D4).
const COMMAND_LIST_WAIT: Duration = Duration::from_secs(2);
const SKILLS_INSTRUCTION: &str = "Skills are available via list_skills and read_skill on the bentobox MCP server.";

/// The language line always comes first; the concise line follows it when the session asks for short replies.
/// @adr ADR-0020.D3
fn apply_instructions(prompt: &str, concise: bool) -> String {
    if concise { format!("{LANGUAGE_INSTRUCTION}\n{CONCISE_INSTRUCTION}\n\n{prompt}") } else { format!("{LANGUAGE_INSTRUCTION}\n\n{prompt}") }
}

/// Adds the one-line skills note when skills exist for the session (ADR-0085.D5).
fn apply_instructions_with_skills(prompt: &str, concise: bool, has_skills: bool) -> String {
    let mut lines = vec![LANGUAGE_INSTRUCTION];
    if concise {
        lines.push(CONCISE_INSTRUCTION);
    }
    if has_skills {
        lines.push(SKILLS_INSTRUCTION);
    }
    format!("{}\n\n{prompt}", lines.join("\n"))
}

/// The command name of a message such as `/goal ship it`; a path such as `/Users/x` is not one.
/// @adr ADR-0020.D4
fn command_name(text: &str) -> Option<&str> {
    let name = text.strip_prefix('/')?.split(char::is_whitespace).next()?;
    (!name.is_empty() && !name.contains('/')).then_some(name)
}

fn find_mode_config(configs: &[SessionConfigOption]) -> Option<(SessionConfigId, Vec<SessionMode>, String)> {
    let (config, select) = configs.iter().find_map(|config| {
        if config.category != Some(SessionConfigOptionCategory::Mode) { return None; }
        match &config.kind {
            SessionConfigKind::Select(select) if match &select.options {
                SessionConfigSelectOptions::Ungrouped(options) => !options.is_empty(),
                SessionConfigSelectOptions::Grouped(groups) => groups.iter().any(|group| !group.options.is_empty()),
                _ => false,
            } => Some((config, select)),
            _ => None,
        }
    })?;
    let convert = |option: &SessionConfigSelectOption| SessionMode::new(SessionModeId::new(option.value.0.to_string()), option.name.clone()).description(option.description.clone());
    let modes = match &select.options {
        SessionConfigSelectOptions::Ungrouped(options) => options.iter().map(convert).collect(),
        SessionConfigSelectOptions::Grouped(groups) => groups.iter().flat_map(|group| group.options.iter()).map(convert).collect(),
        _ => return None,
    };
    Some((config.id.clone(), modes, select.current_value.0.to_string()))
}

fn refresh_config_modes(control: &TaskControl, configs: &[SessionConfigOption]) -> Result<(), String> {
    let payload = {
        let mut active = control.active_session.lock().map_err(|_| "active session lock poisoned")?;
        let Some(active) = active.as_mut().filter(|active| !active.native_modes) else { return Ok(()); };
        active.mode_revision = active.mode_revision.wrapping_add(1);
        let (id, modes, current) = match find_mode_config(configs) {
            Some((id, modes, current)) if !modes.is_empty() => (Some(id), modes, Some(current)),
            _ => (None, Vec::new(), None),
        };
        if active.mode_config_id == id && active.available_modes == modes && active.current_mode == current { return Ok(()); }
        active.mode_config_id = id;
        active.available_modes = modes;
        active.current_mode = current;
        let available: Vec<_> = active.available_modes.iter().map(|mode| json!({ "id": mode.id.0.as_ref(), "name": mode.name })).collect();
        json!({ "available": available, "current": active.current_mode })
    };
    control.events.lock().map_err(|_| "event lock poisoned")?.append("session_modes", payload)?;
    Ok(())
}

fn find_model_config(configs: &[SessionConfigOption]) -> Option<(SessionConfigId, Vec<crate::agent::ModelOption>, Option<String>)> {
    let model_cfg = configs.iter().find(|cfg| cfg.category == Some(SessionConfigOptionCategory::Model))?;
    let (models, current) = crate::agent::parse_model_catalog(Some(std::slice::from_ref(model_cfg)))?;
    Some((model_cfg.id.clone(), models, current))
}

fn refresh_config_models(control: &TaskControl, configs: &[SessionConfigOption], expected_revision: Option<u64>) -> Result<bool, String> {
    let update = {
        let mut active = control.active_session.lock().map_err(|_| "active session lock poisoned")?;
        let Some(active) = active.as_mut() else { return Ok(false); };
        if expected_revision.is_some_and(|revision| revision != active.model_revision) { return Ok(false); }
        active.model_revision = active.model_revision.wrapping_add(1);
        let (id, models, current) = match find_model_config(configs) {
            Some((id, models, current)) => (Some(id), models, current),
            None => (None, Vec::new(), None),
        };
        let changed = active.current_model != current;
        if active.model_config_id == id && active.available_models == models && !changed { return Ok(true); }
        active.model_config_id = id;
        active.available_models = models;
        active.current_model = current;
        let available: Vec<_> = active.available_models.iter().map(|model| json!({"id": model.id, "name": model.name})).collect();
        (json!({"available": available, "current": active.current_model}), changed, active.current_model.clone())
    };
    let events = control.events.lock().map_err(|_| "event lock poisoned")?;
    events.append("session_models", update.0)?;
    if update.1 { events.append("session_model_changed", json!({"current": update.2}))?; }
    Ok(true)
}

fn effort_advertises(catalog: &agent::EffortCatalog, value: &str) -> bool {
    if catalog.kind == "boolean" { matches!(value, "true" | "false") } else { catalog.options.iter().any(|option| option.id == value) }
}

fn refresh_effort(control: &TaskControl, store: &Store, session_id: i64, configs: &[SessionConfigOption]) -> Result<(), String> {
    let catalog = agent::parse_effort_catalog(Some(configs));
    let (changed, publish, pending) = {
        let mut active = control.active_session.lock().map_err(|_| "active session lock poisoned")?;
        let Some(active) = active.as_mut() else { return Ok(()); };
        let changed = active.effort.as_ref().and_then(|e| e.current.as_ref()) != catalog.as_ref().and_then(|e| e.current.as_ref());
        let publish = active.effort != catalog;
        if !active.effort_applied && !active.effort_pending {
            active.initial_effort = catalog.as_ref().and_then(|effort| effort.current.clone());
        }
        active.effort = catalog.clone();
        (changed, publish, active.effort_pending)
    };
    let saved = store.session_effort(session_id)?;
    let reset = !pending && saved.as_deref().is_some_and(|value| !catalog.as_ref().is_some_and(|e| effort_advertises(e, value)));
    if reset { store.set_session_effort(session_id, None)?; }
    let events = control.events.lock().map_err(|_| "event lock poisoned")?;
    if publish {
        match &catalog {
            Some(e) => { events.append("session_efforts", json!({"configId": e.config_id, "kind": e.kind, "available": e.options, "current": e.current}))?; }
            None => { events.append("session_efforts", json!({"configId": null, "kind": null, "available": [], "current": null}))?; }
        }
    }
    if reset { events.append("session_effort_changed", json!({"current": null}))?; }
    else if changed && !pending { events.append("session_effort_changed", json!({"current": catalog.and_then(|e| e.current)}))?; }
    Ok(())
}

async fn apply_effort(control: &TaskControl, store: &Store, session_id: i64, requested: Option<&str>, applied: &mut bool) -> Result<Option<String>, String> {
    let (connection, session, catalog, value) = {
        let mut active = control.active_session.lock().map_err(|_| "active session lock poisoned")?;
        let active = active.as_mut().ok_or("task has no active session")?;
        if requested.is_none() && !active.effort_applied { return Ok(None); }
        let catalog = active.effort.clone().ok_or("session has no advertised effort option")?;
        let value = requested.map(str::to_owned).or_else(|| active.initial_effort.clone()).ok_or("agent initial effort is unavailable")?;
        if !effort_advertises(&catalog, &value) { return Err("effort is not in advertised options".into()); }
        if active.effort_pending { return Err("effort change already in progress".into()); }
        active.effort_pending = true;
        (active.connection.clone(), active.session_id.clone(), catalog, value)
    };
    let changed = catalog.current.as_deref() != Some(&value);
    if changed {
        let option_value = if catalog.kind == "boolean" { SessionConfigOptionValue::from(value == "true") } else { SessionConfigOptionValue::from(SessionConfigValueId::new(value.clone())) };
        let result = match connection.send_request(SetSessionConfigOptionRequest::new(session, SessionConfigId::new(catalog.config_id), option_value)).block_task().await {
            Ok(response) => {
                *applied = true;
                refresh_config_modes(control, &response.config_options)
                    .and_then(|_| refresh_config_models(control, &response.config_options, None))
                    .and_then(|_| refresh_effort(control, store, session_id, &response.config_options))
            },
            Err(error) => Err(error.to_string()),
        };
        if let Err(error) = result {
            if let Ok(mut active) = control.active_session.lock() { if let Some(active) = active.as_mut() { active.effort_pending = false; } }
            return Err(error);
        }
    }
    let actual = {
        let mut active = control.active_session.lock().map_err(|_| "active session lock poisoned")?;
        let active = active.as_mut().ok_or("task has no active session")?;
        active.effort_pending = false;
        active.effort_applied = requested.is_some() && active.effort.is_some();
        if requested.is_some() { active.effort.as_ref().and_then(|catalog| catalog.current.clone()) } else { None }
    };
    if changed { control.events.lock().map_err(|_| "event lock poisoned")?.append("session_effort_changed", json!({"current": actual}))?; }
    Ok(actual)
}

#[cfg(test)]
#[path = "runner_test.rs"]
pub(crate) mod tests;

#[cfg(test)]
#[path = "prune_test.rs"]
mod prune_tests;

#[cfg(test)]
#[path = "harness_concurrency_test.rs"]
mod harness_concurrency_tests;
