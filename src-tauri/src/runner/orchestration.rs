//! Orchestration tools for the main agent (ADR-0012.D9): a small MCP server on localhost that lets the main
//! agent start, watch, steer and stop the sub-agents of its own session. It is not a file or shell tool, so the
//! orchestrator stays read-only (ADR-0010.D1).
use super::Runner;
use crate::session::{self, PlanTask};
use serde_json::{json, Value};
use std::{collections::HashMap, path::PathBuf, sync::{Arc, Mutex}, time::Duration};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::{TcpListener, TcpStream}};

/// Spawns allowed per named target and user message: the first one plus two respawns.
const SPAWN_BUDGET: u32 = 3;
const MAX_REQUEST: usize = 1 << 20;
const READ_LIMIT: usize = 8000;
/// A sub-agent still queued after this long is reported to the main agent.
const QUEUED_NOTICE: Duration = Duration::from_secs(30);
/// A running sub-agent with no new event for this long is reported to the main agent.
const SILENCE_NOTICE: Duration = Duration::from_secs(120);

#[derive(Default)]
struct SessionState {
    token: String,
    /// target text (`harness/model[:effort]` or `team:name`) -> spawns left
    targets: HashMap<String, u32>,
    /// The user's request for a routed message that started the main run; used only if the agent cannot take MCP servers.
    pending: Option<String>,
    /// Project root for resolving `<project>/.bentobox/skills/` on the main agent (ADR-0085.D5).
    project_root: Option<PathBuf>,
}

#[derive(Clone)]
struct TokenState {
    session_id: i64,
    /// Sub-agents get skills tools (`list_skills`, `read_skill`) but never orchestration tools (ADR-0012.D9).
    is_sub: bool,
    /// Project root for resolving `<project>/.bentobox/skills/` for this agent connection (ADR-0085.D5).
    project_root: Option<PathBuf>,
}

#[derive(Default)]
pub(crate) struct Orchestration {
    port: Mutex<Option<u16>>,
    sessions: Mutex<HashMap<i64, SessionState>>,
    tokens: Mutex<HashMap<String, TokenState>>,
}

impl Orchestration {
    /// The URL the main agent of `session_id` connects to; starts the server on first use.
    /// @adr ADR-0012.D9
    /// @adr ADR-0085.D5
    #[cfg(test)]
    pub(crate) async fn url_for(self: &Arc<Self>, runner: &Runner, session_id: i64) -> Result<String, String> {
        self.url_for_agent(runner, session_id, false, None).await
    }

    /// The URL a specific agent run (main or sub-agent) connects to. Each sub-agent gets its own token
    /// so starting a sub-agent never overwrites the main agent's role or project root (ADR-0012.D9, ADR-0085.D5).
    /// @adr ADR-0012.D9
    /// @adr ADR-0085.D5
    pub(crate) async fn url_for_agent(self: &Arc<Self>, runner: &Runner, session_id: i64, is_sub: bool, project_root: Option<PathBuf>) -> Result<String, String> {
        let port = self.ensure_started(runner).await?;
        let token = if is_sub {
            uuid::Uuid::new_v4().simple().to_string()
        } else {
            let mut sessions = self.sessions.lock().map_err(|_| "orchestration state unavailable")?;
            let state = sessions.entry(session_id).or_default();
            if state.token.is_empty() { state.token = uuid::Uuid::new_v4().simple().to_string(); }
            if project_root.is_some() { state.project_root = project_root.clone(); }
            state.token.clone()
        };
        let mut tokens = self.tokens.lock().map_err(|_| "orchestration state unavailable")?;
        tokens.insert(token.clone(), TokenState { session_id, is_sub, project_root });
        Ok(format!("http://127.0.0.1:{port}/mcp/{token}"))
    }

    /// Records the targets the user named in a message; the main agent may spawn only those.
    /// @adr ADR-0012.D9
    pub(crate) fn allow_targets(&self, session_id: i64, targets: &[String], request: Option<String>) -> Result<(), String> {
        let mut sessions = self.sessions.lock().map_err(|_| "orchestration state unavailable")?;
        let state = sessions.entry(session_id).or_default();
        for target in targets { state.targets.insert(target.clone(), SPAWN_BUDGET); }
        state.pending = request;
        Ok(())
    }

    /// Called once the main agent's session exists. With MCP support the main agent does the work; without it the
    /// app starts the named targets directly, as before D9, and says so in the chat.
    /// @adr ADR-0012.D9
    pub(crate) fn settle_pending(&self, runner: &Runner, session_id: i64, supported: bool) -> Vec<String> {
        let (request, targets) = match self.sessions.lock() {
            Ok(mut sessions) => match sessions.get_mut(&session_id) { Some(state) => (state.pending.take(), state.targets.keys().cloned().collect::<Vec<_>>()), None => return Vec::new() },
            Err(_) => return Vec::new(),
        };
        let Some(request) = request.filter(|_| !supported) else { return Vec::new() };
        let mut started = Vec::new();
        for target in targets {
            if self.spawn(runner, session_id, &target, &request, None).is_ok() { started.push(target); }
        }
        started
    }

    fn targets(&self, session_id: i64) -> Vec<String> {
        self.sessions.lock().ok().and_then(|sessions| sessions.get(&session_id).map(|state| state.targets.keys().cloned().collect())).unwrap_or_default()
    }

    fn take_budget(&self, session_id: i64, target: &str) -> Result<(), String> {
        let mut sessions = self.sessions.lock().map_err(|_| "orchestration state unavailable")?;
        let left = sessions.get_mut(&session_id).and_then(|state| state.targets.get_mut(target)).ok_or_else(|| format!("target '{target}' was not named by the user"))?;
        if *left == 0 { return Err(format!("target '{target}' was already started the maximum number of times for this request")); }
        *left -= 1;
        Ok(())
    }

    fn token_state(&self, token: &str) -> Option<TokenState> {
        self.tokens.lock().ok()?.get(token).cloned()
    }

    async fn ensure_started(self: &Arc<Self>, runner: &Runner) -> Result<u16, String> {
        if let Some(port) = *self.port.lock().map_err(|_| "orchestration state unavailable")? { return Ok(port); }
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        *self.port.lock().map_err(|_| "orchestration state unavailable")? = Some(port);
        let this = self.clone();
        let runner = runner.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                let Ok((stream, _)) = listener.accept().await else { continue };
                let this = this.clone();
                let runner = runner.clone();
                tauri::async_runtime::spawn(async move { let _ = this.serve(stream, runner).await; });
            }
        });
        Ok(port)
    }

    async fn serve(self: Arc<Self>, mut stream: TcpStream, runner: Runner) -> Result<(), String> {
        let mut buffer = Vec::new();
        let header_end = loop {
            let mut chunk = [0u8; 4096];
            let read = tokio::time::timeout(Duration::from_secs(10), stream.read(&mut chunk)).await.map_err(|_| "request timed out")?.map_err(|e| e.to_string())?;
            if read == 0 { return Ok(()); }
            buffer.extend_from_slice(&chunk[..read]);
            if let Some(index) = buffer.windows(4).position(|window| window == b"\r\n\r\n") { break index + 4; }
            if buffer.len() > MAX_REQUEST { return Err("request too large".into()); }
        };
        let head = String::from_utf8_lossy(&buffer[..header_end]).into_owned();
        let mut lines = head.lines();
        let request_line = lines.next().unwrap_or_default().to_owned();
        let length = lines.filter_map(|line| line.split_once(':')).find(|(name, _)| name.eq_ignore_ascii_case("content-length")).and_then(|(_, value)| value.trim().parse::<usize>().ok()).unwrap_or(0);
        if length > MAX_REQUEST { return Self::respond(&mut stream, 413, "").await; }
        while buffer.len() < header_end + length {
            let mut chunk = [0u8; 4096];
            let read = tokio::time::timeout(Duration::from_secs(10), stream.read(&mut chunk)).await.map_err(|_| "request timed out")?.map_err(|e| e.to_string())?;
            if read == 0 { break; }
            buffer.extend_from_slice(&chunk[..read]);
        }
        let mut parts = request_line.split_whitespace();
        let (method, path) = (parts.next().unwrap_or_default(), parts.next().unwrap_or_default());
        let Some(token_state) = path.strip_prefix("/mcp/").and_then(|token| self.token_state(token)) else { return Self::respond(&mut stream, 404, "").await; };
        if method != "POST" { return Self::respond(&mut stream, 405, "").await; }
        let body: Value = match serde_json::from_slice(&buffer[header_end..buffer.len().min(header_end + length)]) { Ok(value) => value, Err(_) => return Self::respond(&mut stream, 400, "").await };
        match self.handle_for(&runner, token_state.session_id, token_state.is_sub, token_state.project_root.as_ref(), &body).await {
            Some(reply) => Self::respond(&mut stream, 200, &reply.to_string()).await,
            None => Self::respond(&mut stream, 202, "").await,
        }
    }

    async fn respond(stream: &mut TcpStream, status: u16, body: &str) -> Result<(), String> {
        let reason = match status { 200 => "OK", 202 => "Accepted", 400 => "Bad Request", 404 => "Not Found", 405 => "Method Not Allowed", _ => "Payload Too Large" };
        let response = format!("HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        stream.write_all(response.as_bytes()).await.map_err(|e| e.to_string())?;
        let _ = stream.shutdown().await;
        Ok(())
    }

    /// One JSON-RPC message for the main agent; notifications (no id) get no reply.
    #[cfg(test)]
    pub(crate) async fn handle(&self, runner: &Runner, session_id: i64, message: &Value) -> Option<Value> {
        let project_root = self.sessions.lock().ok().and_then(|s| s.get(&session_id).and_then(|st| st.project_root.clone()));
        self.handle_for(runner, session_id, false, project_root.as_ref(), message).await
    }

    /// One JSON-RPC message for a specific agent role and project root; notifications (no id) get no reply.
    pub(crate) async fn handle_for(&self, runner: &Runner, session_id: i64, is_sub: bool, project_root: Option<&PathBuf>, message: &Value) -> Option<Value> {
        let id = message.get("id")?.clone();
        let method = message.get("method").and_then(Value::as_str).unwrap_or_default();
        let result = match method {
            "initialize" => Ok(json!({"protocolVersion": message["params"]["protocolVersion"].as_str().unwrap_or("2025-03-26"), "capabilities": {"tools": {}}, "serverInfo": {"name": "bentobox", "version": "1"}})),
            "ping" => Ok(json!({})),
            "tools/list" => Ok(json!({"tools": self.tool_list(session_id, is_sub)})),
            "tools/call" => {
                let name = message["params"]["name"].as_str().unwrap_or_default().to_owned();
                let arguments = message["params"]["arguments"].clone();
                let outcome = self.call(runner, session_id, is_sub, project_root, &name, &arguments);
                let (text, is_error) = match outcome { Ok(text) => (text, false), Err(error) => (error, true) };
                Ok(json!({"content": [{"type": "text", "text": text}], "isError": is_error}))
            }
            other => Err(json!({"code": -32601, "message": format!("method not found: {other}")})),
        };
        Some(match result { Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}), Err(error) => json!({"jsonrpc": "2.0", "id": id, "error": error}) })
    }

    fn tool_list(&self, session_id: i64, is_sub: bool) -> Value {
        let mut tools = Vec::new();
        if !is_sub {
            let targets = self.targets(session_id).join(", ");
            tools.extend([
                json!({"name": "spawn_subagent", "description": format!("Start a sub-agent that does `request` on one of the targets the user named. Allowed targets: {targets}. Pass a short `title` (3–6 words) for the display label. Returns the sub-agent id."),
                 "inputSchema": {"type": "object", "properties": {"target": {"type": "string"}, "request": {"type": "string"}, "title": {"type": "string", "description": "Short display label for the sub-agent (3-6 words)."}}, "required": ["target", "request"]}}),
                json!({"name": "list_subagents", "description": "List this session's sub-agents with their status.", "inputSchema": {"type": "object", "properties": {}}}),
                json!({"name": "subagent_status", "description": "Status of one sub-agent: queued, running, review (idle), completed, failed or cancelled, and seconds since its last activity.", "inputSchema": {"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]}}),
                json!({"name": "read_subagent", "description": "The sub-agent's latest reply and its recent tool activity.", "inputSchema": {"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]}}),
                json!({"name": "steer_subagent", "description": "Send a message to a running or idle sub-agent.", "inputSchema": {"type": "object", "properties": {"id": {"type": "string"}, "text": {"type": "string"}}, "required": ["id", "text"]}}),
                json!({"name": "stop_subagent", "description": "Stop a sub-agent, including one that is still queued.", "inputSchema": {"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]}}),
            ]);
        }
        tools.extend([
            json!({"name": "list_skills", "description": "List available BentoBox skills (name, description, scope, and optional files).", "inputSchema": {"type": "object", "properties": {}}}),
            json!({"name": "read_skill", "description": "Read a skill's SKILL.md instructions or a named file inside the skill folder.", "inputSchema": {"type": "object", "properties": {"name": {"type": "string"}, "file": {"type": "string"}}, "required": ["name"]}}),
        ]);
        Value::Array(tools)
    }

    fn call(&self, runner: &Runner, session_id: i64, is_sub: bool, project_root: Option<&PathBuf>, name: &str, arguments: &Value) -> Result<String, String> {
        let text_arg = |key: &str| arguments.get(key).and_then(Value::as_str).map(str::trim).filter(|value| !value.is_empty()).map(str::to_owned).ok_or_else(|| format!("'{key}' is required"));
        let optional_text_arg = |key: &str| arguments.get(key).and_then(Value::as_str).map(str::trim).filter(|value| !value.is_empty());
        match name {
            "list_skills" => {
                let data_dir = runner.resolved_data_dir()?;
                let skills = crate::skills::list_skills(&data_dir, project_root.map(PathBuf::as_path));
                Ok(serde_json::to_string(&skills).unwrap_or_else(|_| "[]".into()))
            }
            "read_skill" => {
                let data_dir = runner.resolved_data_dir()?;
                let skill_name = text_arg("name")?;
                let file = arguments.get("file").and_then(Value::as_str);
                crate::skills::read_skill_file(&data_dir, project_root.map(PathBuf::as_path), &skill_name, file)
            }
            "spawn_subagent" if !is_sub => self.spawn(runner, session_id, &text_arg("target")?, &text_arg("request")?, optional_text_arg("title")),
            "list_subagents" if !is_sub => {
                let plan = runner.plan(session_id)?.ok_or("session has no plan")?;
                let list: Vec<Value> = plan.tasks.iter().filter(|task| session::is_sub_agent(task)).map(|task| json!({"id": task.id, "target": format!("{}/{}", task.harness, task.model.as_deref().unwrap_or("default")), "status": task.status, "title": task.title})).collect();
                Ok(serde_json::to_string(&list).unwrap_or_default())
            }
            "subagent_status" if !is_sub => {
                let id = text_arg("id")?;
                let task = Self::sub_agent(runner, session_id, &id)?;
                let idle = Self::seconds_since_last_event(runner, session_id, &id);
                Ok(json!({"id": id, "status": task.status, "harness": task.harness, "model": task.model, "seconds_since_activity": idle}).to_string())
            }
            "read_subagent" if !is_sub => {
                let id = text_arg("id")?;
                let task = Self::sub_agent(runner, session_id, &id)?;
                Ok(Self::read(runner, session_id, &task)?)
            }
            "steer_subagent" if !is_sub => {
                let id = text_arg("id")?;
                Self::sub_agent(runner, session_id, &id)?;
                runner.send(session_id, &id, text_arg("text")?)?;
                Ok("sent".into())
            }
            "stop_subagent" if !is_sub => {
                let id = text_arg("id")?;
                Self::sub_agent(runner, session_id, &id)?;
                runner.stop(session_id, &id)?;
                Ok("stopped".into())
            }
            other => Err(format!("unknown tool: {other}")),
        }
    }

    fn sub_agent(runner: &Runner, session_id: i64, id: &str) -> Result<PlanTask, String> {
        runner.plan(session_id)?.and_then(|plan| plan.tasks.into_iter().find(|task| task.id == id && session::is_sub_agent(task))).ok_or_else(|| format!("no sub-agent '{id}' in this session"))
    }

    fn seconds_since_last_event(runner: &Runner, session_id: i64, task_id: &str) -> Option<i64> {
        let mut after = 0;
        let mut last = None;
        loop {
            let page = runner.store.events(session_id, after, 500).ok()?;
            let count = page.len();
            for event in page { after = event.id; if event.payload.get("plan_task_id").and_then(Value::as_str) == Some(task_id) { last = Some(event.created_at.clone()); } }
            if count < 500 { break; }
        }
        let conn = runner.store.connection().ok()?;
        let last = last?;
        conn.query_row("SELECT CAST(strftime('%s','now') - strftime('%s', ?1) AS INTEGER)", [last], |row| row.get(0)).ok()
    }

    fn read(runner: &Runner, session_id: i64, task: &PlanTask) -> Result<String, String> {
        let mut reply = String::new();
        let mut tools: Vec<String> = Vec::new();
        let mut error = None;
        let mut after = 0;
        loop {
            let page = runner.store.events(session_id, after, 500)?;
            let count = page.len();
            for event in page {
                after = event.id;
                if event.payload.get("plan_task_id").and_then(Value::as_str) != Some(task.id.as_str()) { continue; }
                match event.kind.as_str() {
                    "user_message" => { reply.clear(); tools.clear(); }
                    "agent_message" => if let Some(text) = event.payload.get("text").and_then(Value::as_str) { reply.push_str(text); },
                    "tool_call" => if let Some(title) = event.payload.get("title").and_then(Value::as_str) { tools.push(title.to_owned()); },
                    "task_state" => error = event.payload.get("reason").and_then(Value::as_str).map(str::to_owned).or(error),
                    _ => {}
                }
            }
            if count < 500 { break; }
        }
        let tail: String = reply.chars().rev().take(READ_LIMIT).collect::<Vec<_>>().into_iter().rev().collect();
        let recent: Vec<&String> = tools.iter().rev().take(10).collect::<Vec<_>>().into_iter().rev().collect();
        Ok(json!({"status": task.status, "reply": tail, "recent_tools": recent, "reason": error}).to_string())
    }

    fn spawn(&self, runner: &Runner, session_id: i64, target: &str, request: &str, title: Option<&str>) -> Result<String, String> {
        let plan = runner.plan(session_id)?.ok_or("session has no plan")?;
        if !plan.approved || !matches!(plan.phase.as_str(), "Approve" | "Build" | "Review") { return Err("the session cannot start a sub-agent right now".into()); }
        let mut task = Self::build_task(runner, session_id, target, request, title)?;
        self.take_budget(session_id, target)?;
        let id = task.id.clone();
        task.status = "queued".into();
        session::spawn_subagent(&runner.store, session_id, task)?;
        runner.start(session_id)?;
        Self::watch(runner.clone(), session_id, id.clone());
        Ok(json!({"id": id, "status": "queued", "note": "Use subagent_status or read_subagent to follow it. You will also receive a message when it finishes or fails."}).to_string())
    }

    /// Builds the same `sub-` task the UI built for a routed message (ADR-0012.D3/D4, ADR-0089.D1).
    pub(crate) fn build_task(runner: &Runner, session_id: i64, target: &str, request: &str, title: Option<&str>) -> Result<PlanTask, String> {
        let worktree = runner.store.list_sessions()?.into_iter().find(|item| item.id == session_id).ok_or("unknown session")?.opt_in_worktree;
        let id = format!("sub-{}-{}", uuid::Uuid::new_v4().simple(), 0);
        let mut task = PlanTask { id, title: summarize_task_title(title, request), team: String::new(), pinned: true, prompt: Some(request.to_owned()), base_branch: None, start_commit: None, harness: String::new(), model: None, effort: None, worktree, files: vec![], dependencies: vec![], estimated_tokens: None, status: "queued".into() };
        if let Some(name) = target.strip_prefix("team:") {
            let team = runner.store.teams_list()?.into_iter().find(|team| team.name == name).ok_or_else(|| format!("unknown team '{name}'"))?;
            let step = team.steps.first().ok_or("the selected team has no steps")?;
            task.team = team.id.clone();
            task.pinned = false;
            task.harness = step.harness.clone();
            task.model = step.model.clone();
        } else {
            let (harness, rest) = target.split_once('/').ok_or("target must be harness/model[:effort] or team:name")?;
            let (model, effort) = match rest.split_once(':') { Some((model, effort)) => (model, Some(effort.to_owned())), None => (rest, None) };
            if harness.is_empty() || model.is_empty() { return Err("target must be harness/model[:effort] or team:name".into()); }
            task.harness = harness.to_owned();
            task.model = Some(model.to_owned());
            task.effort = effort;
        }
        Ok(task)
    }

    /// Tells the main agent when a sub-agent has been queued for too long or has gone quiet (ADR-0012.D9).
    fn watch(runner: Runner, session_id: i64, id: String) {
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(QUEUED_NOTICE).await;
            let Some(task) = runner.plan(session_id).ok().flatten().and_then(|plan| plan.tasks.into_iter().find(|task| task.id == id)) else { return };
            if task.status == "queued" { Self::notify(&runner, session_id, &task, &format!("Sub-agent {} ({}) has been queued for more than 30 seconds and has not started. It may be waiting for a free slot or its harness may not be starting. You can stop it with stop_subagent, or tell the user.", task.title, task.harness)); }
            loop {
                tokio::time::sleep(SILENCE_NOTICE).await;
                let Some(task) = runner.plan(session_id).ok().flatten().and_then(|plan| plan.tasks.into_iter().find(|task| task.id == id)) else { return };
                if task.status != "running" && task.status != "queued" { return; }
                if Self::seconds_since_last_event(&runner, session_id, &id).is_some_and(|age| age >= SILENCE_NOTICE.as_secs() as i64) {
                    Self::notify(&runner, session_id, &task, &format!("Sub-agent {} ({}) has produced no output for {} seconds. Check it with read_subagent, steer or stop it, or tell the user.", task.title, task.harness, SILENCE_NOTICE.as_secs()));
                }
            }
        });
    }

    fn notify(runner: &Runner, session_id: i64, task: &PlanTask, message: &str) {
        if let Ok(id) = runner.store.append_event(session_id, None, "subagent_event", json!({"plan_task_id": task.id, "label": task.title, "harness": task.harness, "text": message})) { (runner.emit)(session_id, id); }
        let main = runner.plan(session_id).ok().flatten().and_then(|plan| plan.tasks.into_iter().find(|item| !session::is_sub_agent(item)));
        if let Some(main) = main { let _ = runner.send_message(session_id, &main.id, message.to_owned(), true); }
    }
}

const MAX_EXPLICIT_TITLE_CHARS: usize = 80;
const MAX_DERIVED_TITLE_CHARS: usize = 60;

/// Returns a concise single-line sub-agent title (ADR-0089.D1).
fn summarize_task_title(title: Option<&str>, request: &str) -> String {
    if let Some(explicit) = title.map(str::trim).filter(|value| !value.is_empty()) {
        return truncate_single_line(explicit, MAX_EXPLICIT_TITLE_CHARS);
    }
    truncate_single_line(request, MAX_DERIVED_TITLE_CHARS)
}

fn truncate_single_line(raw: &str, max_chars: usize) -> String {
    let first_line = raw.lines().map(str::trim).find(|line| !line.is_empty()).unwrap_or("");
    let collapsed = first_line.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() <= max_chars {
        return collapsed;
    }
    let limit = max_chars.saturating_sub(1);
    let prefix: String = collapsed.chars().take(limit).collect();
    let cut = match prefix.rfind(' ') {
        Some(idx) if prefix[..idx].chars().count() >= limit / 2 => &prefix[..idx],
        _ => prefix.as_str(),
    };
    format!("{}…", cut.trim_end())
}
