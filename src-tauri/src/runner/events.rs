// @adr ADR-0017.D3
// @adr ADR-0011.D1
// @adr ADR-0026.D1
// @adr ADR-0035.D1
// @adr ADR-0035.D2
// @adr ADR-0027.D3
// @adr ADR-0049.D3
use crate::db::Store;
use agent_client_protocol::v1::schema::{ContentBlock, SessionUpdate, ToolCallContent};
use agent_client_protocol::schema::MaybeUndefined;
use std::collections::{HashMap, VecDeque};
use std::hash::{Hash, Hasher};
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const CHUNK_LIMIT: usize = 4096;
const STREAM_THROTTLE: Duration = Duration::from_millis(33);
const STDERR_LIMIT: usize = 500;
const PREVIEW_BYTES: usize = 256 * 1024;
const PREVIEW_FILES: usize = 32;

struct PendingDiffs {
    tool_id: String,
    diffs: Vec<(u64, Value)>,
    truncated: bool,
}

fn content_text(blocks: &[ContentBlock]) -> String {
    blocks.iter().filter_map(|block| if let ContentBlock::Text(text) = block { Some(text.text.as_str()) } else { None }).collect::<Vec<_>>().join("")
}

pub(crate) fn scoped_tool_id(session: &str, tool: &str) -> String {
    format!("{}:{}{}", session.len(), session, tool)
}

/// @adr ADR-0017.D3
pub(crate) type Emit = Arc<dyn Fn(i64, i64) + Send + Sync>;

/// Ephemeral streaming preview emitted before a chunk buffer is flushed to SQLite.
#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StreamChunkNotice {
    pub session_id: i64,
    pub task_id: String,
    pub kind: String,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_tool_call_id: Option<String>,
    pub flushed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub event_id: Option<i64>,
}

pub(crate) type StreamEmit = Arc<dyn Fn(StreamChunkNotice) + Send + Sync>;

/// @adr ADR-0017.D3
pub(crate) struct EventWriter {
    store: Store,
    session_id: i64,
    task_id: String,
    harness: Option<String>,
    branch: Option<String>,
    emit: Emit,
    stream_emit: Option<StreamEmit>,
    last_stream_emit: Option<Instant>,
    chunk_kind: Option<&'static str>,
    chunk_parent: Option<String>,
    chunk: String,
    stderr_lines: usize,
    tools: HashMap<String, Value>,
    recent_tools: VecDeque<(String, Value)>,
    diff_hashes: std::collections::HashSet<u64>,
    /// Diffs proposed by tool calls that have not completed yet, bounded; emitted as file_changed on completion.
    pending_diffs: Vec<PendingDiffs>,
    output_count: std::cell::Cell<u64>,
    saw_pr_create: std::cell::Cell<bool>,
}

const TARGET_LIMIT: usize = 2048;
const RAW_INPUT_TARGET_KEYS: [&str; 7] = ["command", "file_path", "path", "pattern", "url", "query", "description"];

const RAW_OUTPUT_TEXT_KEYS: [&str; 6] = ["output", "text", "content", "message", "aggregated_output", "formatted_output"];

/// Extracts human-readable output from an ACP `rawOutput` payload (a string, a `{output|text|stdout|stderr}` wrapper, or a fallback JSON value).
fn extract_raw_output(value: &Value) -> Option<String> {
    match value {
        Value::Null => None,
        Value::String(text) => Some(text.clone()),
        Value::Object(map) => {
            if let Some(text) = RAW_OUTPUT_TEXT_KEYS.iter().find_map(|key| map.get(*key).and_then(Value::as_str)) {
                return Some(text.to_owned());
            }
            let stdout = map.get("stdout").and_then(Value::as_str);
            let stderr = map.get("stderr").and_then(Value::as_str);
            if stdout.is_some() || stderr.is_some() {
                let parts: Vec<&str> = [stdout, stderr].into_iter().flatten().filter(|s| !s.is_empty()).collect();
                return Some(parts.join("\n"));
            }
            if map.values().all(Value::is_null) {
                return None;
            }
            Some(value.to_string())
        }
        other => Some(other.to_string()),
    }
}

fn extract_omp_content_text(value: &Value) -> Option<String> {
    let items = value.get("content")?.as_array()?;
    let parts: Vec<&str> = items
        .iter()
        .filter(|item| item.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|item| item.get("text").and_then(Value::as_str))
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .collect();
    if parts.is_empty() { None } else { Some(parts.join("\n")) }
}

fn extract_omp_raw_output(value: &Value) -> Option<String> {
    let mut sections: Vec<String> = Vec::new();
    if let Some(text) = extract_omp_content_text(value) {
        sections.push(text);
    }
    if let Some(progress) = value.get("details").and_then(|d| d.get("progress")).and_then(Value::as_array) {
        let mut lines = Vec::new();
        for entry in progress {
            let Some(id) = entry.get("id").and_then(Value::as_str).filter(|s| !s.is_empty()) else { continue };
            let status = entry.get("status").and_then(Value::as_str).unwrap_or("unknown");
            let agent = entry.get("agent").and_then(Value::as_str).filter(|s| !s.is_empty());
            let tool_count = entry
                .get("toolCount")
                .and_then(Value::as_u64)
                .or_else(|| entry.get("recentTools").and_then(Value::as_array).map(|tools| tools.len() as u64));
            let mut line = match agent {
                Some(agent) => format!("- [{status}] {id} ({agent})"),
                None => format!("- [{status}] {id}"),
            };
            if let Some(count) = tool_count.filter(|c| *c > 0) {
                let noun = if count == 1 { "tool" } else { "tools" };
                line.push_str(&format!(" · {count} {noun}"));
            }
            lines.push(line);
        }
        if !lines.is_empty() {
            sections.push(lines.join("\n"));
        }
    }
    if sections.is_empty() {
        extract_raw_output(value)
    } else {
        Some(sections.join("\n"))
    }
}

fn parse_raw_output(harness: Option<&str>, value: &Value) -> Option<String> {
    match harness {
        Some("omp") => extract_omp_raw_output(value),
        _ => extract_raw_output(value),
    }
}

fn truncate_target(mut target: String) -> String {
    if target.len() > TARGET_LIMIT {
        let mut end = TARGET_LIMIT;
        while !target.is_char_boundary(end) { end -= 1; }
        target.truncate(end);
    }
    target
}

fn omp_tool_target(fields: &Value) -> Option<String> {
    let tool = fields.get("tool").and_then(Value::as_str)?;
    let details = fields.get("rawOutput").and_then(|raw| raw.get("details"))?;
    let label = match tool {
        "task" => {
            let progress = details.get("progress").and_then(Value::as_array)?;
            let ids: Vec<&str> = progress
                .iter()
                .filter_map(|entry| entry.get("id").and_then(Value::as_str).filter(|s| !s.is_empty()))
                .collect();
            if ids.is_empty() { None } else { Some(ids.join(", ")) }
        }
        "wait" => {
            let jobs = details.get("jobs").and_then(Value::as_array)?;
            let ids: Vec<&str> = jobs
                .iter()
                .filter_map(|entry| entry.get("id").and_then(Value::as_str).filter(|s| !s.is_empty()))
                .collect();
            if ids.is_empty() { None } else { Some(ids.join(", ")) }
        }
        _ => None,
    }?;
    Some(truncate_target(label))
}

fn parse_tool_target(harness: Option<&str>, fields: &Value) -> Option<String> {
    tool_target(fields).or_else(|| match harness {
        Some("omp") => omp_tool_target(fields),
        _ => None,
    })
}

/// What a tool call acts on: its first location, else the main field of its raw input (a Bash command, a file, a pattern), else a title that says more than the tool name.
/// @adr ADR-0057.D1
fn tool_target(fields: &Value) -> Option<String> {
    let text = |value: Option<&Value>| value.and_then(Value::as_str).map(str::trim).filter(|text| !text.is_empty()).map(str::to_owned);
    let from_location = text(fields.get("locations").and_then(Value::as_array).and_then(|items| items.first()).and_then(|item| item.get("path")));
    let from_input = || fields.get("rawInput").and_then(|input| RAW_INPUT_TARGET_KEYS.iter().find_map(|key| text(input.get(*key))));
    let from_title = || text(fields.get("title")).filter(|title| fields.get("tool").and_then(Value::as_str) != Some(title.as_str()));
    Some(truncate_target(from_location.or_else(from_input).or_else(from_title)?))
}

impl EventWriter {
    /// @adr ADR-0017.D3
    pub(crate) fn new(store: Store, session_id: i64, task_id: String, emit: Emit) -> Self {
        Self { store, session_id, task_id, harness: None, branch: None, emit, stream_emit: None, last_stream_emit: None, chunk_kind: None, chunk_parent: None, chunk: String::new(), stderr_lines: 0, tools: HashMap::new(), recent_tools: VecDeque::new(), diff_hashes: std::collections::HashSet::new(), pending_diffs: Vec::new(), output_count: std::cell::Cell::new(0), saw_pr_create: std::cell::Cell::new(false) }
    }

    pub(crate) fn with_stream_emit(mut self, stream_emit: StreamEmit) -> Self {
        self.stream_emit = Some(stream_emit);
        self
    }

    fn emit_stream_preview(&mut self, flushed: bool, event_id: Option<i64>) {
        let Some(stream_emit) = &self.stream_emit else { return };
        let Some(kind) = self.chunk_kind else { return };
        (stream_emit)(StreamChunkNotice {
            session_id: self.session_id,
            task_id: self.task_id.clone(),
            kind: kind.into(),
            text: if flushed { String::new() } else { self.chunk.clone() },
            parent_tool_call_id: self.chunk_parent.clone(),
            flushed,
            event_id,
        });
        if !flushed {
            self.last_stream_emit = Some(Instant::now());
        }
    }

    fn remember_tool(&mut self, id: String, fields: &Value) {
        let mut metadata = serde_json::Map::new();
        for key in ["tool", "kind", "parent_tool_call_id"] {
            if let Some(value) = fields.get(key) { metadata.insert(key.into(), value.clone()); }
        }
        if let Some(index) = self.recent_tools.iter().position(|(key, _)| key == &id) { self.recent_tools.remove(index); }
        if self.recent_tools.len() == 256 { self.recent_tools.pop_front(); }
        self.recent_tools.push_back((id, Value::Object(metadata)));
    }

    /// @adr ADR-0017.D3
    pub(crate) fn set_branch(&mut self, branch: Option<String>) { self.branch = branch; }

    pub(crate) fn set_harness(&mut self, harness: Option<String>) { self.harness = harness; }

    pub(crate) fn output_count(&self) -> u64 { self.output_count.get() }

    fn track_pr_from_event(&self, kind: &str, fields: &serde_json::Map<String, Value>) {
        use crate::github::pr_tracking::{extract_github_pr_urls, is_pr_create_tool_call, is_pr_merge_tool_call};
        match kind {
            "tool_call" => {
                if fields.get("status").and_then(Value::as_str) != Some("completed") {
                    return;
                }
                let tool = fields.get("tool").and_then(Value::as_str);
                let target = fields.get("target").and_then(Value::as_str);
                let output = fields.get("output").and_then(Value::as_str);
                let branch = fields.get("branch").and_then(Value::as_str).or(self.branch.as_deref());
                if is_pr_create_tool_call(tool, target) {
                    self.saw_pr_create.set(true);
                    if let Some(out) = output {
                        for pr in extract_github_pr_urls(out) {
                            let _ = self.store.record_session_pr(self.session_id, &pr, branch);
                        }
                    }
                } else if is_pr_merge_tool_call(tool, target) {
                    let mut urls = output.map(extract_github_pr_urls).unwrap_or_default();
                    if let Some(t) = target {
                        for pr in extract_github_pr_urls(t) {
                            if !urls.iter().any(|u| u.url == pr.url) { urls.push(pr); }
                        }
                    }
                    let _ = self.store.mark_session_pr_merged_for_session(self.session_id, &urls);
                }
            }
            "agent_message" if self.saw_pr_create.get() => {
                if let Some(text) = fields.get("text").and_then(Value::as_str) {
                    for pr in extract_github_pr_urls(text) {
                        let _ = self.store.record_session_pr(self.session_id, &pr, self.branch.as_deref());
                    }
                }
            }
            _ => {}
        }
    }

    /// @adr ADR-0017.D3
    pub(crate) fn append(&self, kind: &str, mut payload: Value) -> Result<i64, String> {
        let fields = payload.as_object_mut().ok_or("runner event payload must be an object")?;
        fields.insert("plan_task_id".into(), json!(self.task_id));
        if let Some(branch) = &self.branch { fields.insert("branch".into(), json!(branch)); }
        self.track_pr_from_event(kind, fields);
        let id = self.store.append_event(self.session_id, None, kind, payload)?;
        if matches!(kind, "agent_message" | "agent_thought" | "tool_call" | "file_changed" | "permission_request") {
            self.output_count.set(self.output_count.get().saturating_add(1));
        }
        (self.emit)(self.session_id, id);
        Ok(id)
    }

    /// @adr ADR-0018.D4
    pub(crate) fn push_chunk(&mut self, kind: &'static str, text: &str, parent: Option<String>) -> Result<(), String> {
        if self.chunk_kind.is_some_and(|previous| previous != kind) || self.chunk_parent != parent { self.flush()?; }
        let is_first = self.chunk.is_empty();
        self.chunk_kind = Some(kind);
        self.chunk_parent = parent;
        self.chunk.push_str(text);
        if self.chunk.len() > CHUNK_LIMIT {
            self.flush()?;
        } else if !self.chunk.is_empty() && (is_first || self.last_stream_emit.is_none_or(|t| t.elapsed() >= STREAM_THROTTLE)) {
            self.emit_stream_preview(false, None);
        }
        Ok(())
    }

    /// @adr ADR-0018.D4
    pub(crate) fn flush(&mut self) -> Result<(), String> {
        if !self.chunk.is_empty() {
            let kind = self.chunk_kind.expect("chunk has a kind");
            let mut payload = json!({"text": self.chunk});
            if let Some(parent) = &self.chunk_parent {
                payload["parent_tool_call_id"] = json!(parent);
            }
            let event_id = self.append(kind, payload)?;
            self.emit_stream_preview(true, Some(event_id));
            self.chunk.clear();
        }
        self.last_stream_emit = None;
        self.chunk_kind = None;
        self.chunk_parent = None;
        Ok(())
    }

    /// @adr ADR-0017.D3
    #[cfg(test)]
    pub(crate) fn update(&mut self, update: SessionUpdate) -> Result<(), String> {
        self.update_scoped(update, "")
    }

    pub(crate) fn update_scoped(&mut self, update: SessionUpdate, session: &str) -> Result<(), String> {
        match update {
            SessionUpdate::AgentMessageChunk(chunk) => {
                let parent = extract_parent_tool_call_id(&chunk.meta);
                if let ContentBlock::Text(text) = chunk.content {
                    self.push_chunk("agent_message", &text.text, parent)?;
                }
            }
            SessionUpdate::AgentThoughtChunk(chunk) => {
                let parent = extract_parent_tool_call_id(&chunk.meta);
                if let ContentBlock::Text(text) = chunk.content {
                    self.push_chunk("agent_thought", &text.text, parent)?;
                }
            }
            SessionUpdate::Plan(plan) => {
                self.flush()?;
                self.append("plan_update", json!({"entries": plan.entries}))?;
            },
            SessionUpdate::ToolCall(call) => {
                self.flush()?;
                let id = call.tool_call_id.0.to_string();
                let key = scoped_tool_id(session, &id);
                let mut fields = serde_json::to_value(&call).map_err(|e| e.to_string())?;
                let parent = extract_parent_tool_call_id(&call.meta);
                let object = fields.as_object_mut().ok_or("invalid ACP tool call")?;
                if let Some(parent_id) = &parent { object.insert("parent_tool_call_id".into(), json!(parent_id)); }
                object.insert("kind".into(), json!(call.kind));
                object.insert("status".into(), json!(call.status));
                let status = object.get("status").and_then(Value::as_str).map(str::to_owned);
                self.record_diffs(&key, Some(&call.content), parent.as_deref(), status.as_deref())?;
                if !matches!(object.get("status").and_then(Value::as_str), Some("completed" | "failed")) {
                    object.insert("started_at_ms".into(), json!(timestamp_ms()));
                }
                object.insert("tool".into(), json!(call.name.unwrap_or(call.title)));
                self.tool_event(&id, &fields)?;
                if let Some(object) = fields.as_object_mut() { object.remove("content"); }
                if matches!(fields.get("status").and_then(Value::as_str), Some("completed" | "failed")) {
                    self.remember_tool(key, &fields);
                } else {
                    self.tools.insert(key, fields);
                }
            },
            SessionUpdate::ToolCallUpdate(call) => {
                self.flush()?;
                let id = call.tool_call_id.0.to_string();
                let key_id = scoped_tool_id(session, &id);
                let update_meta = extract_parent_tool_call_id(&call.meta);
                let update = serde_json::to_value(&call.fields).map_err(|e| e.to_string())?;
                let recent = self.recent_tools.iter().position(|(key, _)| key == &key_id).and_then(|index| self.recent_tools.remove(index));
                let was_recent = recent.is_some();
                let mut fields = self.tools.remove(&key_id).or_else(|| recent.map(|(_, fields)| fields)).unwrap_or_else(|| json!({}));
                let object = fields.as_object_mut().ok_or("invalid ACP tool call")?;
                if let Some(update) = update.as_object() {
                    for (key, value) in update { if !value.is_null() { object.insert(key.clone(), value.clone()); } }
                }
                if let Some(parent_id) = update_meta { object.insert("parent_tool_call_id".into(), json!(parent_id)); }
                let parent = object.get("parent_tool_call_id").and_then(Value::as_str);
                let status = object.get("status").and_then(Value::as_str).map(str::to_owned);
                self.record_diffs(&key_id, call.fields.content.as_deref(), parent, status.as_deref())?;
                if let Some(name) = object.get("name").or_else(|| object.get("title")).cloned() { object.insert("tool".into(), name); }
                if !object.contains_key("started_at_ms") && !matches!(object.get("status").and_then(Value::as_str), Some("completed" | "failed")) { object.insert("started_at_ms".into(), json!(timestamp_ms())); }
                if matches!(object.get("status").and_then(Value::as_str), Some("completed" | "failed")) {
                    object.insert("finished_at_ms".into(), json!(timestamp_ms()));
                }
                self.tool_event(&id, &fields)?;
                if let Some(object) = fields.as_object_mut() { object.remove("content"); }
                if matches!(fields.get("status").and_then(Value::as_str), Some("completed" | "failed")) || (was_recent && fields.get("status").is_none()) {
                    self.remember_tool(key_id, &fields);
                } else {
                    self.tools.insert(key_id, fields);
                }
            },
            SessionUpdate::UsageUpdate(usage) => {
                self.flush()?;
                let mut snapshot = json!({"used": usage.used, "size": usage.size});
                // @adr ADR-0084.D1: Claude names its real model here while its session model is an alias.
                if let Some(model) = usage.meta.as_ref().and_then(|meta| meta.get("_claude/model")).and_then(Value::as_str) { snapshot["model"] = json!(model); }
                // An omitted cost means "unchanged", so it is not written as null.
                if let Some(cost) = usage.cost { snapshot["cost"] = json!(cost); }
                self.append("acp_usage_snapshot", snapshot)?;
            },
            // ADR-0049.D3: compactions are recorded as patches keyed by their agent-owned id.
            SessionUpdate::CompactionUpdate(update) => {
                self.flush()?;
                let mut payload = json!({"compaction_id": update.compaction_id.0.as_ref(), "status": update.status});
                if let MaybeUndefined::Value(summary) = &update.summary { payload["summary"] = json!(content_text(summary)); }
                if let MaybeUndefined::Value(error) = &update.error { payload["error"] = json!(error); }
                self.append("compaction", payload)?;
            },
            SessionUpdate::CompactionSummaryChunk(chunk) => {
                self.flush()?;
                self.append("compaction_summary_chunk", json!({"compaction_id": chunk.compaction_id.0.as_ref(), "text": content_text(std::slice::from_ref(&chunk.content))}))?;
            },
            SessionUpdate::AvailableCommandsUpdate(update) => {
                self.flush()?;
                let names: Vec<&str> = update.available_commands.iter().map(|command| command.name.trim_start_matches('/')).collect();
                self.append("available_commands", json!({"commands": names}))?;
            },
            _ => {}
        }
        Ok(())
    }

    // Explicit content, including an empty list, supersedes the buffered proposal.
    pub(crate) fn proposed_diffs(&mut self, tool_id: &str, contents: &[ToolCallContent]) -> (Vec<Value>, bool) {
        let parent = self.pending_diffs.iter().find(|entry| entry.tool_id == tool_id)
            .and_then(|entry| entry.diffs.first())
            .and_then(|(_, payload)| payload.get("parent_tool_call_id"))
            .and_then(Value::as_str).map(str::to_owned);
        let preview = build_preview(tool_id, contents, parent.as_deref());
        self.discard_diffs(tool_id);
        if preview.diffs.is_empty() && !preview.truncated { return (Vec::new(), false); }
        if self.pending_diffs.len() >= 64 { self.pending_diffs.remove(0); }
        self.pending_diffs.push(preview);
        self.pending_diffs.iter().find(|entry| entry.tool_id == tool_id)
            .map(|entry| (entry.diffs.iter().map(|(_, payload)| {
                let mut payload = payload.clone();
                if let Some(object) = payload.as_object_mut() { object.remove("parent_tool_call_id"); }
                payload
            }).collect(), entry.truncated)).unwrap_or_default()
    }

    pub(crate) fn discard_diffs(&mut self, tool_id: &str) {
        self.pending_diffs.retain(|entry| entry.tool_id != tool_id);
    }

    fn record_diffs(&mut self, tool_id: &str, contents: Option<&[ToolCallContent]>, parent: Option<&str>, status: Option<&str>) -> Result<(), String> {
        if let Some(contents) = contents {
            // ACP content updates are authoritative snapshots, not append-only history.
            let preview = build_preview(tool_id, contents, parent);
            self.discard_diffs(tool_id);
            if !preview.diffs.is_empty() || preview.truncated {
                if self.pending_diffs.len() >= 64 { self.pending_diffs.remove(0); }
                self.pending_diffs.push(preview);
            }
        }
        match status {
            Some("completed") => self.emit_pending_diffs(tool_id)?,
            Some("failed") => self.discard_diffs(tool_id),
            _ => {}
        }
        Ok(())
    }

    fn emit_pending_diffs(&mut self, tool_id: &str) -> Result<(), String> {
        let Some(index) = self.pending_diffs.iter().position(|entry| entry.tool_id == tool_id) else { return Ok(()) };
        let entry = self.pending_diffs.remove(index);
        for (key, payload) in entry.diffs {
            if self.diff_hashes.contains(&key) { continue; }
            if self.diff_hashes.len() >= 4096 { self.diff_hashes.clear(); }
            self.diff_hashes.insert(key);
            self.append("file_changed", payload)?;
        }
        Ok(())
    }

    fn tool_event(&self, id: &str, fields: &Value) -> Result<(), String> {
        let mut payload = json!({"tool_call_id": id, "tool": fields.get("tool"), "kind": fields.get("kind"), "status": fields.get("status")});
        if let Some(started) = fields.get("started_at_ms") { payload["started_at_ms"] = started.clone(); }
        if let Some(finished) = fields.get("finished_at_ms") { payload["finished_at_ms"] = finished.clone(); }
        if let Some(target) = parse_tool_target(self.harness.as_deref(), fields) { payload["target"] = json!(target); }
        // @adr ADR-0057.D3: the harness's own sentence for the call names the step in the chat.
        let description = fields.get("rawInput")
            .and_then(|input| input.get("description").or_else(|| input.get("command_description")))
            .and_then(Value::as_str).map(str::trim).filter(|text| !text.is_empty());
        if let Some(description) = description { payload["description"] = json!(truncate_target(description.to_owned())); }
        let output = fields.get("rawOutput")
            .and_then(|raw| parse_raw_output(self.harness.as_deref(), raw))
            .or_else(|| fields.get("content").and_then(Value::as_array).and_then(|items| items.iter().find_map(|item| item.get("content").and_then(|content| content.get("text")).and_then(Value::as_str).filter(|text| Some(text.trim()) != description).map(str::to_owned))));
        if let Some(output) = output { payload["output"] = json!(output); }
        if let Some(parent) = fields.get("parent_tool_call_id").and_then(Value::as_str) {
            payload["parent_tool_call_id"] = json!(parent);
        }
        self.append("tool_call", payload)?;
        Ok(())
    }

    /// @adr ADR-0017.D3
    pub(crate) fn stderr_line(&mut self, line: &str) -> Result<(), String> {
        if self.stderr_lines < STDERR_LIMIT {
            self.append("agent_log", json!({"text": line}))?;
        } else if self.stderr_lines == STDERR_LIMIT {
            self.append("agent_log", json!({"text": "Further stderr output was truncated"}))?;
        }
        self.stderr_lines = self.stderr_lines.saturating_add(1);
        Ok(())
    }
}

// Bound the aggregate serialized preview and diff work, not just each input.
fn build_preview(tool_id: &str, contents: &[ToolCallContent], parent: Option<&str>) -> PendingDiffs {
    let mut preview = PendingDiffs { tool_id: tool_id.to_owned(), diffs: Vec::new(), truncated: false };
    if parent.is_some_and(|value| value.len() > 1024) { preview.truncated = true; return preview; }
    let mut bytes = 0usize;
    let mut input_bytes = 0usize;
    let mut cells = 0usize;
    for (index, content) in contents.iter().rev().enumerate() {
        if index >= 256 { preview.truncated = true; break; }
        let ToolCallContent::Diff(diff) = content else { continue };
        let path = diff.path.to_string_lossy();
        let input = diff.old_text.as_ref().map_or(0, String::len).saturating_add(diff.new_text.len());
        let safe_path: String = path.chars().take(1025).flat_map(|c| c.escape_default()).collect();
        let path_escaped = safe_path.as_str() != &*path;
        if preview.diffs.iter().any(|(_, value)| value["path"] == safe_path) { preview.truncated = true; continue; }
        if preview.diffs.len() >= PREVIEW_FILES || path.len() > 1024 || input_bytes.saturating_add(input) > PREVIEW_BYTES {
            if preview.diffs.is_empty() && path.len() <= 1024 && input > PREVIEW_BYTES {
                let mut hasher = std::collections::hash_map::DefaultHasher::new();
                (tool_id, &diff.path, diff.old_text.as_ref().map(String::len), diff.new_text.len()).hash(&mut hasher);
                let mut payload = json!({"path": safe_path, "path_escaped": path_escaped, "diff": "Diff unavailable: size limit exceeded"});
                if let Some(parent) = parent { payload["parent_tool_call_id"] = json!(parent); }
                preview.diffs.push((hasher.finish(), payload));
                if contents.len() > 1 { preview.truncated = true; }
            } else { preview.truncated = true; }
            break;
        }
        input_bytes += input;
        let old_lines = diff.old_text.as_deref().map_or(0, |text| text.lines().count());
        let new_lines = diff.new_text.lines().count();
        let work = old_lines.saturating_mul(new_lines);
        if cells.saturating_add(work) > 2_000_000 { preview.truncated = true; break; }
        cells += work;
        let (text, additions, deletions) = compute_unified_diff(&safe_path, diff.old_text.as_deref(), &diff.new_text);
        let mut payload = json!({"path": safe_path, "path_escaped": path_escaped, "diff": text, "additions": additions, "deletions": deletions});
        let normalized = |text: &str| text.contains('\r') || (!text.is_empty() && !text.ends_with('\n'));
        if normalized(&diff.new_text) || diff.old_text.as_deref().is_some_and(normalized) {
            payload["line_endings_incomplete"] = json!(true);
            payload["additions"] = Value::Null;
            payload["deletions"] = Value::Null;
        }
        if let Some(parent) = parent { payload["parent_tool_call_id"] = json!(parent); }
        let size = payload.to_string().len();
        if bytes.saturating_add(size) > PREVIEW_BYTES - 1024 { preview.truncated = true; break; }
        bytes += size;
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        (tool_id, &diff.path, diff.old_text.as_deref(), &diff.new_text).hash(&mut hasher);
        let key = hasher.finish();
        preview.diffs.push((key, payload));
    }
    preview.diffs.reverse();
    preview
}

fn timestamp_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis()
}

fn compute_unified_diff(path: &str, old_text: Option<&str>, new_text: &str) -> (String, Option<usize>, Option<usize>) {
    if old_text.map_or(0, str::len).saturating_add(new_text.len()) > 256 * 1024 {
        return ("Diff unavailable: size limit exceeded".into(), None, None);
    }
    let old_lines: Vec<&str> = old_text.map(|t| t.lines().collect()).unwrap_or_default();
    let new_lines: Vec<&str> = new_text.lines().collect();
    if old_lines.len().saturating_mul(new_lines.len()) > 2_000_000 || old_lines.len() + new_lines.len() > 10_000 {
        return ("Diff unavailable: size limit exceeded".into(), None, None);
    }

    // Compute LCS length table
    let mut dp = vec![vec![0usize; new_lines.len() + 1]; old_lines.len() + 1];
    for i in (0..old_lines.len()).rev() {
        for j in (0..new_lines.len()).rev() {
            dp[i][j] = if old_lines[i] == new_lines[j] {
                dp[i + 1][j + 1] + 1
            } else {
                dp[i + 1][j].max(dp[i][j + 1])
            };
        }
    }

    // Backtrack edits
    enum Edit<'a> { Keep(&'a str), Add(&'a str), Del(&'a str) }
    let mut edits = Vec::new();
    let (mut i, mut j) = (0, 0);
    while i < old_lines.len() && j < new_lines.len() {
        if old_lines[i] == new_lines[j] {
            edits.push(Edit::Keep(old_lines[i]));
            i += 1;
            j += 1;
        } else if dp[i + 1][j] >= dp[i][j + 1] {
            edits.push(Edit::Del(old_lines[i]));
            i += 1;
        } else {
            edits.push(Edit::Add(new_lines[j]));
            j += 1;
        }
    }
    while i < old_lines.len() {
        edits.push(Edit::Del(old_lines[i]));
        i += 1;
    }
    while j < new_lines.len() {
        edits.push(Edit::Add(new_lines[j]));
        j += 1;
    }

    let mut additions = 0usize;
    let mut deletions = 0usize;
    for edit in &edits {
        match edit {
            Edit::Add(_) => additions += 1,
            Edit::Del(_) => deletions += 1,
            Edit::Keep(_) => {}
        }
    }

    // Format header and body with @@ hunk
    let mut out = String::new();
    out.push_str(&format!("--- a/{path}\n+++ b/{path}\n"));
    let old_count = old_lines.len();
    let new_count = new_lines.len();
    let old_start = if old_count == 0 { 0 } else { 1 };
    let new_start = if new_count == 0 { 0 } else { 1 };
    out.push_str(&format!("@@ -{old_start},{old_count} +{new_start},{new_count} @@\n"));
    for edit in edits {
        match edit {
            Edit::Keep(line) => {
                out.push(' ');
                out.push_str(line);
                out.push('\n');
            }
            Edit::Add(line) => {
                out.push('+');
                out.push_str(line);
                out.push('\n');
            }
            Edit::Del(line) => {
                out.push('-');
                out.push_str(line);
                out.push('\n');
            }
        }
    }

    (out, Some(additions), Some(deletions))
}

fn extract_parent_tool_call_id(meta: &Option<agent_client_protocol::v1::schema::Meta>) -> Option<String> {
    let meta = meta.as_ref()?;
    if let Some(id) = meta.get("parent_tool_call_id").or_else(|| meta.get("parentToolCallId")).and_then(Value::as_str) {
        return Some(id.to_string());
    }
    if let Some(claude) = meta.get("claudeCode").or_else(|| meta.get("claude_code")) {
        if let Some(id) = claude.get("parentToolUseId").or_else(|| claude.get("parent_tool_use_id")).and_then(Value::as_str) {
            return Some(id.to_string());
        }
    }
    None
}

#[cfg(test)]
#[path = "events_test.rs"]
mod tests;
