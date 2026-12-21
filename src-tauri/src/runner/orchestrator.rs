// @adr ADR-0028.D3
// @adr ADR-0018.D3
// @adr ADR-0017.D1
// @adr ADR-0030.D2
//! One read-only ACP call that plans or revises a session's tasks (ADR-0010.D1 orchestrator boundary).
//!
//! Read-only rests on three checks: an advertised read-only mode, denial of every mutating permission request,
//! and a git snapshot (HEAD, `git status` and the content of changed or untracked regular files) taken before
//! and after the call. The snapshot cannot see ignored files, paths outside the repository, or `.git` itself
//! (hooks, config, refs other than HEAD), so a harness that writes there without asking is not detected.
use super::*;
use crate::session::{Actor, ProposeGuard, Tool, ToolPolicy};
use agent_client_protocol::v1::schema::{SessionUpdate, ToolKind};
use serde::Deserialize;
use std::path::Path;

/// Hard limit for one orchestrator call, handshake included.
pub(crate) const ORCHESTRATE_TIMEOUT: Duration = Duration::from_secs(300);
/// Reserved `plan_task_id` for orchestrator activity in the event log.
pub(crate) const ORCHESTRATOR_TASK: &str = "orchestrator";
/// Advertised mode ids that are read-only. `auto`, `acceptEdits`, `default` and `bypassPermissions` never qualify.
const READ_ONLY_MODES: &[&str] = &["plan", "read-only", "readonly", "read_only"];
/// Longest orchestrator reply kept; a longer reply fails the call.
const MAX_REPLY_BYTES: usize = 1 << 20;
/// Most tasks one orchestrator plan may contain.
const MAX_TASKS: usize = 50;
/// Longest task id the orchestrator may choose.
const MAX_TASK_ID: usize = 64;
/// Limit for each workspace snapshot; a snapshot that takes longer fails the call.
const SNAPSHOT_TIMEOUT: Duration = Duration::from_secs(30);
/// What the snapshot check covers, for error messages.
const SNAPSHOT_SCOPE: &str = "the check covers HEAD, git status and changed or untracked files; it cannot see ignored files, paths outside the repository or .git hooks and config";

struct Flight { registry: Arc<Mutex<Registry>>, session_id: i64, events: Arc<Mutex<EventWriter>> }
impl Drop for Flight {
    fn drop(&mut self) {
        self.registry.lock().unwrap_or_else(std::sync::PoisonError::into_inner).orchestrating.remove(&self.session_id);
        if let Ok(events) = self.events.lock() { let _ = events.append("team_runtime_changed", json!({})); }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Candidate { harness: String, model: Option<String> }

/// Why one candidate harness did not produce a plan.
enum Attempt {
    /// Nothing was prompted; the next candidate may run.
    Refused(String),
    /// The harness ran and failed; the call ends.
    Failed(String),
}

/// Maps an ACP tool kind to the orchestrator policy. Unknown kinds are treated as mutating.
fn tool_for(kind: Option<ToolKind>) -> Tool {
    match kind {
        Some(ToolKind::Read | ToolKind::Think) => Tool::ReadFile,
        Some(ToolKind::Search) => Tool::SearchFiles,
        Some(ToolKind::Edit) => Tool::EditFile,
        Some(ToolKind::Delete | ToolKind::Move) => Tool::WriteFile,
        _ => Tool::MutatingShell,
    }
}

fn read_only_mode(modes: &[SessionMode]) -> Option<String> {
    READ_ONLY_MODES.iter().find(|id| modes.iter().any(|mode| mode.id.0.as_ref() == **id)).map(|id| (*id).to_owned())
}

fn no_read_only_mode(modes: &[SessionMode]) -> String {
    let ids: Vec<_> = modes.iter().map(|mode| mode.id.0.to_string()).collect();
    format!("harness advertises no read-only mode (advertised: {})", if ids.is_empty() { "none".into() } else { ids.join(", ") })
}

#[derive(Deserialize)]
struct ProposedTask {
    id: String,
    title: String,
    harness: String,
    #[serde(default)]
    team: String,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    effort: Option<String>,
    #[serde(default)]
    worktree: Option<bool>,
    #[serde(default)]
    files: Vec<String>,
    #[serde(default)]
    dependencies: Vec<String>,
    #[serde(default)]
    estimated_tokens: Option<u64>,
}

fn fenced_json_blocks(reply: &str) -> Vec<&str> {
    let mut blocks = Vec::new();
    let mut rest = reply;
    while let Some(start) = rest.find("```") {
        let after = &rest[start + 3..];
        let Some(newline) = after.find('\n') else { break };
        let body = &after[newline + 1..];
        let Some(end) = body.find("```") else { break };
        if after[..newline].trim().eq_ignore_ascii_case("json") { blocks.push(body[..end].trim()); }
        rest = &body[end + 3..];
    }
    blocks
}

/// The orchestrator prompt: goal, current (possibly edited) tasks, feedback, detected harnesses and the output schema.
pub(crate) fn plan_prompt(goal: &str, tasks: &[PlanTask], feedback: Option<&str>, harnesses: &[String]) -> String {
    let current: Vec<_> = tasks.iter().map(|task| json!({
        "id": task.id, "title": task.title, "harness": task.harness, "model": task.model, "effort": task.effort, "team": task.team,
        "pinned": task.pinned, "worktree": task.worktree, "files": task.files, "dependencies": task.dependencies, "estimated_tokens": task.estimated_tokens,
    })).collect();
    let mut prompt = String::from("You are the BentoBox orchestrator. You are read-only: do not edit, create, delete or move files, run commands, commit, or change modes. Read the repository only as needed, then plan.\n\n");
    prompt.push_str(&format!("Goal:\n{goal}\n\n"));
    if !tasks.is_empty() { prompt.push_str(&format!("Current plan (including the user's edits):\n{}\n\n", serde_json::to_string_pretty(&current).unwrap_or_default())); }
    if let Some(feedback) = feedback { prompt.push_str(&format!("Requested changes:\n{feedback}\n\n")); }
    prompt.push_str(&format!("Available harnesses: {}\n\n", harnesses.join(", ")));
    prompt.push_str("Reply with exactly one fenced ```json block containing an array of tasks and nothing else in a fence. Each task is an object with: \"id\" (letters, digits, '-' or '_'), \"title\", \"harness\" (one of the available harnesses), optional \"model\", \"effort\", \"team\", \"worktree\" (boolean), \"files\" (relative paths), \"dependencies\" (ids of earlier tasks) and \"estimated_tokens\". Keep the id of a task you keep; tasks marked pinned keep their assignment.");
    prompt
}

/// Parses the single fenced JSON block of an orchestrator reply into queued plan tasks.
pub(crate) fn parse_plan_reply(reply: &str, previous: &[PlanTask], harnesses: &[String], default_worktree: bool) -> Result<Vec<PlanTask>, String> {
    let blocks = fenced_json_blocks(reply);
    if blocks.len() != 1 { return Err(format!("orchestrator reply must contain exactly one fenced JSON block, found {}", blocks.len())); }
    let proposed: Vec<ProposedTask> = serde_json::from_str(blocks[0]).map_err(|error| format!("orchestrator JSON is not a task list: {error}"))?;
    if proposed.len() > MAX_TASKS { return Err(format!("orchestrator proposed {} tasks; at most {MAX_TASKS} are allowed", proposed.len())); }
    if let Some(missing) = previous.iter().find(|task| task.pinned && !proposed.iter().any(|item| item.id == task.id)) {
        return Err(format!("orchestrator dropped pinned task {}; unpin it to let the orchestrator remove it", missing.id));
    }
    proposed.into_iter().map(|item| {
        if item.id.is_empty() || item.id.len() > MAX_TASK_ID || item.id.starts_with('-') || item.id == ORCHESTRATOR_TASK || !item.id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
            return Err(format!("orchestrator proposed an invalid task id '{}'", item.id));
        }
        let prior = previous.iter().find(|task| task.id == item.id);
        let (prompt, base_branch) = (prior.and_then(|task| task.prompt.clone()), prior.and_then(|task| task.base_branch.clone()));
        Ok(match prior.filter(|task| task.pinned) {
            Some(pinned) => PlanTask {
                id: item.id, title: item.title, team: pinned.team.clone(), harness: pinned.harness.clone(), model: pinned.model.clone(), effort: pinned.effort.clone(),
                worktree: item.worktree.unwrap_or(pinned.worktree), files: item.files, dependencies: item.dependencies, estimated_tokens: item.estimated_tokens,
                pinned: true, prompt, base_branch, start_commit: None, status: "queued".into(),
            },
            None => {
                if !harnesses.contains(&item.harness) { return Err(format!("orchestrator assigned unknown harness '{}' to task {}", item.harness, item.id)); }
                // A team replaces the harness at run time, so the orchestrator may only keep a team the user already chose.
                let team = item.team.trim().to_owned();
                if !team.is_empty() && prior.is_none_or(|task| task.team != team) {
                    return Err(format!("orchestrator assigned team '{team}' to task {}; only the user can assign teams", item.id));
                }
                PlanTask {
                    worktree: item.worktree.or(prior.map(|task| task.worktree)).unwrap_or(default_worktree),
                    id: item.id, title: item.title, team, harness: item.harness, model: item.model, effort: item.effort,
                    files: item.files, dependencies: item.dependencies, estimated_tokens: item.estimated_tokens, pinned: false, prompt, base_branch, start_commit: None, status: "queued".into(),
                }
            }
        })
    }).collect()
}

/// Takes a workspace snapshot off the async runtime; a snapshot that fails or times out fails the call.
async fn snapshot(root: &Path) -> Result<String, String> {
    let root = root.to_path_buf();
    match tokio::time::timeout(SNAPSHOT_TIMEOUT, tauri::async_runtime::spawn_blocking(move || workspace::snapshot(&root))).await {
        Ok(Ok(Ok(snapshot))) => Ok(snapshot),
        Ok(Ok(Err(error))) => Err(format!("Cannot snapshot the workspace to verify the orchestrator stayed read-only: {error}")),
        Ok(Err(error)) => Err(format!("Cannot snapshot the workspace to verify the orchestrator stayed read-only: {error}")),
        Err(_) => Err(format!("Workspace snapshot timed out after {}s; the orchestrator call was not trusted", SNAPSHOT_TIMEOUT.as_secs())),
    }
}

impl Runner {
    /// Detected harness ids that this runner can launch.
    pub(crate) fn runnable_harnesses(&self) -> Result<Vec<String>, String> {
        let mut ids: Vec<String> = agent::CapabilityRegistry::all().iter().map(|adapter| adapter.capabilities().harness_id).collect();
        ids.extend(self.store.verified_custom_harnesses()?.into_iter().map(|item| item.id));
        ids.retain(|id| (self.launch)(id).is_some());
        ids.sort();
        ids.dedup();
        Ok(ids)
    }

    /// The default orchestrator team chain, then the session team chain, then the composer harness.
    fn orchestrator_candidates(&self, session: &session::SessionSummary) -> Result<Vec<Candidate>, String> {
        let mut candidates = Vec::new();
        if let Some(team) = self.store.teams_list()?.into_iter().find(|team| team.role == "orchestrator" && team.is_default) {
            candidates.extend(team.steps.into_iter().map(|step| Candidate { harness: step.harness, model: step.model }));
        }
        if let Some(team) = session.team.as_deref().filter(|key| !key.trim().is_empty()) {
            if let Some(chain) = self.store.team_chain_for(team)? { candidates.extend(chain.into_iter().map(|step| Candidate { harness: step.harness, model: step.model })); }
        }
        if let Some(harness) = session.harness.clone().filter(|id| !id.trim().is_empty()) { candidates.push(Candidate { harness, model: session.model.clone() }); }
        let mut unique: Vec<Candidate> = Vec::new();
        for candidate in candidates { if !unique.contains(&candidate) { unique.push(candidate); } }
        if unique.is_empty() { return Err("No orchestrator harness: set a default orchestrator team, a session team or a composer harness".into()); }
        Ok(unique)
    }

    /// Runs one read-only orchestrator prompt and returns its reply text. At most one call runs per session.
    /// @adr ADR-0028.D3
    pub(crate) async fn orchestrate(&self, session_id: i64, prompt: String) -> Result<String, String> {
        let events = Arc::new(Mutex::new(EventWriter::new(self.store.clone(), session_id, ORCHESTRATOR_TASK.into(), self.emit.clone()).with_stream_emit(self.stream_emit.clone())));
        let _flight = {
            let mut registry = self.registry.lock().map_err(|_| "runner lock poisoned")?;
            if registry.shutting_down { return Err("runner is shutting down".into()); }
            if registry.orchestrating.contains_key(&session_id) { return Err("an orchestrator revision is already running for this session".into()); }
            let cancel = Arc::new(tokio::sync::Notify::new());
            registry.orchestrating.insert(session_id, cancel.clone());
            (Flight { registry: self.registry.clone(), session_id, events: events.clone() }, cancel)
        };
        let (_flight, cancel) = _flight;
        if let Ok(events) = events.lock() { let _ = events.append("team_runtime_changed", json!({})); }
        let session = self.store.list_sessions()?.into_iter().find(|item| item.id == session_id).ok_or("unknown session")?;
        let root = PathBuf::from(&session.workspace_path).canonicalize().map_err(|error| error.to_string())?;
        if !crate::project::is_git_repo(&root) {
            return Err("The orchestrator needs a git workspace so BentoBox can verify it changed nothing; planning is unavailable here".into());
        }
        let candidates = self.orchestrator_candidates(&session)?;
        let log = |level: &str, text: String| { if let Ok(events) = events.lock() { let _ = events.append("agent_log", json!({"level": level, "text": text})); } };
        let mut refused = Vec::new();
        for candidate in candidates {
            let Some(spec) = (self.launch)(&candidate.harness) else { refused.push(format!("{}: harness is not runnable", candidate.harness)); continue; };
            let before = snapshot(&root).await.inspect_err(|message| log("error", message.clone()))?;
            let call = tokio::time::timeout(self.orchestrate_timeout, self.orchestrate_call(&root, &candidate, spec, events.clone(), &prompt));
            let result = tokio::select! {
                result = call => match result {
                    Ok(result) => result,
                    Err(_) => Err(Attempt::Failed(format!("timed out after {}s", self.orchestrate_timeout.as_secs()))),
                },
                _ = cancel.notified() => Err(Attempt::Failed("runner is shutting down".into())),
            };
            let after = snapshot(&root).await.inspect_err(|message| log("error", message.clone()))?;
            if before != after {
                let message = format!("The orchestrator ({}) changed the workspace (git status or HEAD differs); its plan was discarded and the previous plan kept ({SNAPSHOT_SCOPE})", candidate.harness);
                log("error", message.clone());
                return Err(message);
            }
            match result {
                Ok(text) => return Ok(text),
                Err(Attempt::Refused(reason)) => refused.push(format!("{}: {reason}", candidate.harness)),
                Err(Attempt::Failed(reason)) => {
                    let message = format!("Orchestrator ({}) failed: {reason}", candidate.harness);
                    log("error", message.clone());
                    return Err(message);
                }
            }
        }
        let message = format!("No harness can run the orchestrator read-only ({})", refused.join("; "));
        log("error", message.clone());
        Err(message)
    }

    async fn orchestrate_call(&self, root: &Path, candidate: &Candidate, spec: agent::LaunchSpec, events: Arc<Mutex<EventWriter>>, prompt: &str) -> Result<String, Attempt> {
        let text = Arc::new(Mutex::new(String::new()));
        let locked_mode = Arc::new(Mutex::new(None::<String>));
        let left_read_only = Arc::new(AtomicBool::new(false));
        let overflow = Arc::new(AtomicBool::new(false));
        let abort = Arc::new(tokio::sync::Notify::new());
        let outcome = Arc::new(Mutex::new(None::<Result<String, Attempt>>));
        let (notify_text, notify_mode, notify_left, notify_overflow, notify_abort) = (text.clone(), locked_mode.clone(), left_read_only.clone(), overflow.clone(), abort.clone());
        let (final_text, final_mode, final_left, final_overflow, final_abort, final_outcome) = (text.clone(), locked_mode.clone(), left_read_only.clone(), overflow.clone(), abort.clone(), outcome.clone());
        let (cwd, model, prompt, handshake_timeout) = (root.to_path_buf(), candidate.model.clone(), prompt.to_owned(), self.handshake_timeout);
        let agent = AcpAgent::new(AcpAgentConfig::new(spec.program).args(spec.args));
        let connection = Client.v1()
            .on_receive_notification(async move |notification: SessionNotification, _cx| {
                let locked = notify_mode.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clone();
                match notification.update {
                    SessionUpdate::AgentMessageChunk(chunk) => {
                        if let ContentBlock::Text(chunk) = chunk.content {
                            let mut text = notify_text.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
                            if text.len() + chunk.text.len() > MAX_REPLY_BYTES { notify_overflow.store(true, Ordering::SeqCst); notify_abort.notify_one(); } else { text.push_str(&chunk.text); }
                        }
                    }
                    SessionUpdate::CurrentModeUpdate(update) => {
                        if locked.is_some_and(|mode| mode != update.current_mode_id.0.as_ref()) { notify_left.store(true, Ordering::SeqCst); notify_abort.notify_one(); }
                    }
                    SessionUpdate::ConfigOptionUpdate(update) => {
                        if let (Some(mode), Some((_, _, current))) = (locked, find_mode_config(&update.config_options)) {
                            if mode != current { notify_left.store(true, Ordering::SeqCst); notify_abort.notify_one(); }
                        }
                    }
                    _ => {}
                }
                Ok(())
            }, agent_client_protocol::on_receive_notification!())
            .on_receive_request(async move |request: RequestPermissionRequest, responder, _cx| {
                let allowed = ToolPolicy::authorize(Actor::Orchestrator, tool_for(request.tool_call.fields.kind.clone())).is_ok();
                let pick = |kinds: &[PermissionOptionKind]| request.options.iter().find(|option| kinds.contains(&option.kind)).map(|option| option.option_id.clone());
                let option = if allowed { pick(&[PermissionOptionKind::AllowOnce]) } else { pick(&[PermissionOptionKind::RejectOnce, PermissionOptionKind::RejectAlways]) };
                if !allowed {
                    let operation = request.tool_call.fields.title.clone().unwrap_or_else(|| request.tool_call.tool_call_id.0.to_string());
                    if let Ok(events) = events.lock() { let _ = events.append("agent_log", json!({"level": "warning", "text": format!("Read-only orchestrator was denied: {operation}")})); }
                }
                let answer = option.map_or(RequestPermissionOutcome::Cancelled, |id| RequestPermissionOutcome::Selected(SelectedPermissionOutcome::new(id)));
                let _ = responder.respond(RequestPermissionResponse::new(answer));
                Ok(())
            }, agent_client_protocol::on_receive_request!())
            .connect_with(agent, move |connection: ConnectionTo<Agent>| async move {
                let result = async {
                    let handshake = async {
                        connection.send_request(InitializeRequest::new(ProtocolVersion::V1).client_info(Implementation::new("bentobox", "0.1.0")).client_capabilities(ClientCapabilities::default().terminal(false))).block_task().await?;
                        connection.send_request(NewSessionRequest::new(cwd)).block_task().await
                    };
                    let session = match tokio::time::timeout(handshake_timeout, handshake).await {
                        Ok(Ok(session)) => session,
                        Ok(Err(error)) => return Err(Attempt::Failed(error.to_string())),
                        Err(_) => return Err(Attempt::Failed("handshake_timeout".into())),
                    };
                    let mut configs = session.config_options.clone().unwrap_or_default();
                    if let (Some(model), Some((config_id, models, current))) = (model.as_ref(), find_model_config(&configs)) {
                        if current.as_ref() != Some(model) && models.iter().any(|item| &item.id == model) {
                            if let Ok(response) = connection.send_request(SetSessionConfigOptionRequest::new(session.session_id.clone(), config_id, SessionConfigOptionValue::from(SessionConfigValueId::new(model.clone())))).block_task().await {
                                configs = response.config_options;
                            }
                        }
                    }
                    let native = session.modes.clone().filter(|modes| !modes.available_modes.is_empty());
                    let mode = if let Some(native) = native {
                        let target = read_only_mode(&native.available_modes).ok_or_else(|| Attempt::Refused(no_read_only_mode(&native.available_modes)))?;
                        if native.current_mode_id.0.as_ref() != target {
                            connection.send_request(SetSessionModeRequest::new(session.session_id.clone(), SessionModeId::new(target.clone()))).block_task().await
                                .map_err(|error| Attempt::Refused(format!("could not select read-only mode {target}: {error}")))?;
                        }
                        target
                    } else if let Some((config_id, modes, current)) = find_mode_config(&configs) {
                        let target = read_only_mode(&modes).ok_or_else(|| Attempt::Refused(no_read_only_mode(&modes)))?;
                        if current != target {
                            let response = connection.send_request(SetSessionConfigOptionRequest::new(session.session_id.clone(), config_id, SessionConfigOptionValue::from(SessionConfigValueId::new(target.clone())))).block_task().await
                                .map_err(|error| Attempt::Refused(format!("could not select read-only mode {target}: {error}")))?;
                            if find_mode_config(&response.config_options).map(|(_, _, current)| current) != Some(target.clone()) {
                                return Err(Attempt::Refused(format!("harness did not apply read-only mode {target}")));
                            }
                        }
                        target
                    } else {
                        return Err(Attempt::Refused(no_read_only_mode(&[])));
                    };
                    *final_mode.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(mode);
                    let turn = connection.send_request(PromptRequest::new(session.session_id.clone(), vec![ContentBlock::Text(TextContent::new(prompt))])).block_task();
                    let response = tokio::select! {
                        response = turn => response.map_err(|error| Attempt::Failed(error.to_string()))?,
                        _ = final_abort.notified() => {
                            let _ = connection.send_notification(CancelNotification::new(session.session_id.clone()));
                            return Err(Attempt::Failed(if final_overflow.load(Ordering::SeqCst) { format!("the orchestrator reply exceeded {MAX_REPLY_BYTES} bytes") } else { "the orchestrator left its read-only mode; the turn was cancelled".into() }));
                        }
                    };
                    if final_left.load(Ordering::SeqCst) { return Err(Attempt::Failed("the orchestrator left its read-only mode".into())); }
                    if final_overflow.load(Ordering::SeqCst) { return Err(Attempt::Failed(format!("the orchestrator reply exceeded {MAX_REPLY_BYTES} bytes"))); }
                    if !matches!(response.stop_reason, StopReason::EndTurn) { return Err(Attempt::Failed(format!("the orchestrator stopped with {:?}", response.stop_reason))); }
                    Ok(final_text.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clone())
                }.await;
                *final_outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(result);
                Ok::<(), agent_client_protocol::Error>(())
            });
        let connected = connection.await;
        let result = outcome.lock().unwrap_or_else(std::sync::PoisonError::into_inner).take();
        match (result, connected) {
            (Some(result), _) => result,
            (None, Err(error)) => Err(Attempt::Failed(error.to_string())),
            (None, Ok(())) => Err(Attempt::Failed("the orchestrator connection closed".into())),
        }
    }

    fn default_worktree(&self, session_id: i64) -> Result<bool, String> {
        let session = self.store.list_sessions()?.into_iter().find(|item| item.id == session_id).ok_or("unknown session")?;
        Ok(session.opt_in_worktree && crate::project::is_git_repo(Path::new(&session.workspace_path)))
    }

    /// Asks the orchestrator to revise `expected` with the user's edited `tasks` and `feedback`; the result
    /// replaces the plan only while that exact revision is still unapproved.
    /// @adr ADR-0028.D3
    pub(crate) async fn revise_plan(&self, session_id: i64, tasks: Vec<PlanTask>, feedback: String, expected: u64) -> Result<Plan, String> {
        let plan = self.plan(session_id)?.ok_or("plan does not exist")?;
        if plan.revision != expected { return Err("plan revision mismatch: the plan changed while this revision was prepared".into()); }
        if plan.approved || plan.phase != "Plan" { return Err("plan can only be revised before approval".into()); }
        let harnesses = self.runnable_harnesses()?;
        let goal = plan.goal.clone().unwrap_or_else(|| plan.tasks.iter().map(|task| task.title.as_str()).collect::<Vec<_>>().join("; "));
        let reply = self.orchestrate(session_id, plan_prompt(&goal, &tasks, Some(feedback.trim()), &harnesses)).await?;
        let revised = parse_plan_reply(&reply, &tasks, &harnesses, self.default_worktree(session_id)?)?;
        let store = self.store.clone();
        tauri::async_runtime::spawn_blocking(move || session::propose_with(&store, session_id, revised, ProposeGuard::Revision(expected), None)).await.map_err(|error| error.to_string())?
    }

    /// Asks the orchestrator for the first plan of `goal`; refuses while another plan is in progress.
    /// @adr ADR-0028.D3
    pub(crate) async fn plan_goal(&self, session_id: i64, goal: String) -> Result<Plan, String> {
        let goal = goal.trim().to_owned();
        if goal.is_empty() { return Err("Describe a goal for the orchestrator.".into()); }
        if self.plan(session_id)?.is_some_and(|plan| !matches!(plan.phase.as_str(), "Rejected" | "Cancelled" | "Closed") && !session::settled_direct_run(&plan)) {
            return Err("session already has a plan in progress".into());
        }
        let harnesses = self.runnable_harnesses()?;
        let reply = self.orchestrate(session_id, plan_prompt(&goal, &[], None, &harnesses)).await?;
        let tasks = parse_plan_reply(&reply, &[], &harnesses, self.default_worktree(session_id)?)?;
        let idle = self.plan(session_id)?.filter(session::settled_direct_run).map(|plan| session::idle_subagents(&plan)).unwrap_or_default();
        let store = self.store.clone();
        let plan = tauri::async_runtime::spawn_blocking(move || session::propose_with(&store, session_id, tasks, ProposeGuard::Fresh, Some(goal))).await.map_err(|error| error.to_string())??;
        self.stop_idle(session_id, &idle);
        Ok(plan)
    }
}
