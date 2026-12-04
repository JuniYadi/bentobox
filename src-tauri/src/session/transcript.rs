// @adr ADR-0049.D1
// @adr ADR-0049.D2
//! The session transcript: the conversation a session has held with its primary agents, rebuilt from the
//! event log so it survives process exits and harness switches.
use crate::db::Store;
use serde_json::Value;
use std::collections::HashMap;

/// Upper bound of a session transcript, in characters; the oldest messages are dropped first.
pub(crate) const TRANSCRIPT_LIMIT: usize = 20_000;
/// Upper bound of a sub-agent's handoff brief, in characters.
pub(crate) const BRIEF_LIMIT: usize = 4_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Role { User, Agent, SubAgentResult, Summary }

impl Role {
    fn label(self) -> &'static str {
        match self {
            Role::User => "User",
            Role::Agent => "Agent",
            Role::SubAgentResult => "Sub-agent result",
            Role::Summary => "Summary of the earlier conversation",
        }
    }
}

/// The session's conversation, oldest first.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct Transcript { pub(crate) messages: Vec<(Role, String)> }

#[derive(Default)]
struct Compaction { first_event: i64, status: String, summary: String }

fn is_primary(task_id: &str) -> bool { !task_id.starts_with("sub-") }

impl Transcript {
    /// Loads the session's conversation with its primary agents, excluding `exclude_task`.
    ///
    /// Messages come from every primary task the session has run, across plan revisions, harnesses and
    /// models. Consecutive agent chunks of one turn are joined. When a completed compaction summary was
    /// recorded, the transcript starts from that summary.
    pub(crate) fn load(store: &Store, session_id: i64, exclude_task: &str) -> Result<Self, String> {
        let mut messages: Vec<(i64, String, Role, String)> = Vec::new();
        let mut compactions: HashMap<String, Compaction> = HashMap::new();
        let mut after = 0;
        loop {
            let page = store.events(session_id, after, 500)?;
            let count = page.len();
            for event in page {
                after = event.id;
                let Some(payload) = event.payload.as_object() else { continue };
                let Some(task) = payload.get("plan_task_id").and_then(Value::as_str) else { continue };
                if task == exclude_task || !is_primary(task) || payload.get("parent_tool_call_id").is_some_and(|v| !v.is_null()) { continue; }
                match event.kind.as_str() {
                    "user_message" | "agent_message" => {
                        let Some(text) = payload.get("text").and_then(Value::as_str) else { continue };
                        let role = if event.kind == "agent_message" { Role::Agent } else if payload.get("synthetic").and_then(Value::as_bool) == Some(true) { Role::SubAgentResult } else { Role::User };
                        match messages.last_mut() {
                            Some((_, last_task, last_role, last_text)) if role == Role::Agent && *last_role == Role::Agent && last_task == task => last_text.push_str(text),
                            _ => messages.push((event.id, task.to_owned(), role, text.to_owned())),
                        }
                    }
                    "compaction" => {
                        let Some(id) = payload.get("compaction_id").and_then(Value::as_str) else { continue };
                        let entry = compactions.entry(id.to_owned()).or_insert_with(|| Compaction { first_event: event.id, ..Compaction::default() });
                        if let Some(status) = payload.get("status").and_then(Value::as_str) { entry.status = status.to_owned(); }
                        if let Some(summary) = payload.get("summary").and_then(Value::as_str) { entry.summary = summary.to_owned(); }
                    }
                    "compaction_summary_chunk" => {
                        let Some(id) = payload.get("compaction_id").and_then(Value::as_str) else { continue };
                        let entry = compactions.entry(id.to_owned()).or_insert_with(|| Compaction { first_event: event.id, ..Compaction::default() });
                        if let Some(text) = payload.get("text").and_then(Value::as_str) { entry.summary.push_str(text); }
                    }
                    _ => {}
                }
            }
            if count < 500 { break; }
        }
        let latest = compactions.into_values().filter(|c| c.status == "completed" && !c.summary.trim().is_empty()).max_by_key(|c| c.first_event);
        let cut = latest.as_ref().map_or(0, |c| c.first_event);
        let mut result: Vec<(Role, String)> = latest.map(|c| (Role::Summary, c.summary.trim().to_owned())).into_iter().collect();
        result.extend(messages.into_iter().filter(|(id, ..)| *id > cut).filter(|(.., text)| !text.trim().is_empty()).map(|(_, _, role, text)| (role, text.trim().to_owned())));
        Ok(Self { messages: result })
    }

    pub(crate) fn is_empty(&self) -> bool { self.messages.is_empty() }

    /// `Role: text` lines, bounded to [`TRANSCRIPT_LIMIT`] characters with the oldest dropped first.
    pub(crate) fn render(&self) -> String {
        let lines: Vec<String> = self.messages.iter().map(|(role, text)| format!("{}: {text}", role.label())).collect();
        bound_tail(&lines, TRANSCRIPT_LIMIT)
    }

    /// The brief used when the side session produced none: the request plus the last user and agent message.
    pub(crate) fn fallback_brief(&self, request: &str) -> String {
        let task = format!("## Task\n{}", request.trim());
        let last = |role: Role| self.messages.iter().rposition(|(r, _)| *r == role);
        let mut picked: Vec<usize> = [last(Role::User), last(Role::Agent)].into_iter().flatten().collect();
        picked.sort_unstable();
        if picked.is_empty() { return clip(&task, BRIEF_LIMIT); }
        let header = "## Latest exchange in the main chat";
        let lines: Vec<String> = picked.into_iter().map(|index| { let (role, text) = &self.messages[index]; format!("{}: {text}", role.label()) }).collect();
        let room = BRIEF_LIMIT.saturating_sub(task.chars().count() + header.chars().count() + 3);
        if room == 0 { return clip(&task, BRIEF_LIMIT); }
        format!("{task}\n\n{header}\n{}", bound_tail(&lines, room))
    }
}

/// Joins `lines` with newlines, keeping the most recent ones within `limit` characters. The oldest line that
/// does not fit whole is kept as its tail so the bound is exact.
pub(crate) fn bound_tail(lines: &[String], limit: usize) -> String {
    let mut kept: Vec<String> = Vec::new();
    let mut used = 0;
    for line in lines.iter().rev() {
        let separator = usize::from(!kept.is_empty());
        let length = line.chars().count();
        if used + separator + length <= limit {
            kept.push(line.clone());
            used += separator + length;
            continue;
        }
        let room = limit.saturating_sub(used + separator);
        if room > 0 { kept.push(line.chars().skip(length - room).collect()); }
        break;
    }
    kept.reverse();
    kept.join("\n")
}

/// Truncates `text` to at most `limit` characters.
pub(crate) fn clip(text: &str, limit: usize) -> String { text.chars().take(limit).collect() }

/// The first prompt of a fresh primary run in a session that already has a conversation.
pub(crate) fn continuation_prompt(transcript: &str, message: &str) -> String {
    format!("This message continues an earlier conversation in this session. Parts of it may have been held with a different agent or model. Earlier conversation:\n\n{transcript}\n\nNew message:\n{message}")
}

/// The instruction given to the cheap side session that writes a sub-agent's handoff brief.
pub(crate) fn brief_request(transcript: &str, request: &str) -> String {
    format!("Write a handoff brief for another coding agent that has NOT seen the conversation below. It must be able to do the request from your brief alone.\n\nUse these markdown sections, omitting any that would be empty: \"## Task\" (the request restated so it stands alone), \"## Relevant context\" (only facts from the conversation this task needs), \"## Decisions and constraints\" (already agreed), \"## Files and locations\" (mentioned paths, symbols, commands), \"## Expected result\" (what to report back).\n\nDo not do the task yourself, do not use tools, do not add facts that are not in the conversation, no preamble. Stay under 3,000 characters.\n\nConversation:\n{transcript}\n\nRequest:\n{request}")
}

/// The sub-agent's first prompt built from a generated brief, capped at [`BRIEF_LIMIT`]; the original request
/// is always kept verbatim at the end.
pub(crate) fn brief_prompt(brief: &str, request: &str) -> String {
    let request_part = format!("\n\n## Original request\n{}", request.trim());
    let room = BRIEF_LIMIT.saturating_sub(request_part.chars().count());
    clip(&format!("{}{request_part}", clip(brief.trim(), room)), BRIEF_LIMIT)
}

#[cfg(test)]
#[path = "transcript_test.rs"]
mod tests;
