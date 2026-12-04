#![cfg(test)]
use super::*;
use serde_json::json;
use std::sync::atomic::{AtomicU64, Ordering};

static COUNTER: AtomicU64 = AtomicU64::new(0);

struct Fixture { root: std::path::PathBuf, store: Store, session: i64 }
impl Drop for Fixture { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.root); } }

fn fixture() -> Fixture {
    let root = std::env::temp_dir().join(format!("bentobox-transcript-{}-{}", std::process::id(), COUNTER.fetch_add(1, Ordering::Relaxed)));
    std::fs::create_dir_all(&root).unwrap();
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let session = store.create_session("chat").unwrap();
    Fixture { root, store, session }
}

impl Fixture {
    fn event(&self, kind: &str, payload: serde_json::Value) { self.store.append_event(self.session, None, kind, payload).unwrap(); }
    fn say(&self, task: &str, kind: &str, text: &str) { self.event(kind, json!({"plan_task_id": task, "text": text})); }
}

// [ADR-0049.D1] The transcript spans every earlier primary run, joins agent chunks and skips sub-agents and the current task.
#[test]
fn transcript_spans_primary_runs_and_skips_sub_agents() {
    let f = fixture();
    f.say("task-1", "user_message", "first question");
    f.say("task-1", "agent_message", "first ");
    f.say("task-1", "agent_message", "answer");
    f.event("agent_message", json!({"plan_task_id": "task-1", "text": "tool chatter", "parent_tool_call_id": "t1"}));
    f.say("sub-1", "user_message", "sub request");
    f.say("sub-1", "agent_message", "sub reply");
    f.event("user_message", json!({"plan_task_id": "task-1", "text": "sub result", "synthetic": true}));
    f.say("task-2", "user_message", "second question");
    f.say("task-2", "agent_message", "second answer");
    f.say("task-3", "user_message", "current");
    let transcript = Transcript::load(&f.store, f.session, "task-3").unwrap();
    assert_eq!(transcript.render(), "User: first question\nAgent: first answer\nSub-agent result: sub result\nUser: second question\nAgent: second answer");
}

// [ADR-0049.D1] A session with no earlier conversation has an empty transcript.
#[test]
fn transcript_is_empty_for_a_fresh_session() {
    let f = fixture();
    f.say("task-1", "user_message", "hello");
    assert!(Transcript::load(&f.store, f.session, "task-1").unwrap().is_empty());
}

// [ADR-0049.D1] The transcript is bounded, dropping the oldest messages first.
#[test]
fn transcript_keeps_the_most_recent_characters() {
    let f = fixture();
    for index in 0..30 { f.say("task-1", "user_message", &format!("{index:02}{}", "x".repeat(1_000))); }
    let rendered = Transcript::load(&f.store, f.session, "other").unwrap().render();
    assert_eq!(rendered.chars().count(), TRANSCRIPT_LIMIT);
    assert!(rendered.ends_with(&format!("User: 29{}", "x".repeat(1_000))));
    assert!(!rendered.contains("User: 00"));
}

// [ADR-0049.D1] The latest completed compaction summary replaces the messages before it.
#[test]
fn transcript_starts_from_the_latest_compaction_summary() {
    let f = fixture();
    f.say("task-1", "user_message", "old question");
    f.say("task-1", "agent_message", "old answer");
    f.event("compaction", json!({"plan_task_id": "task-1", "compaction_id": "c1", "status": "in_progress"}));
    f.event("compaction_summary_chunk", json!({"plan_task_id": "task-1", "compaction_id": "c1", "text": "We discussed "}));
    f.event("compaction_summary_chunk", json!({"plan_task_id": "task-1", "compaction_id": "c1", "text": "the old topic."}));
    f.event("compaction", json!({"plan_task_id": "task-1", "compaction_id": "c1", "status": "completed"}));
    f.event("compaction", json!({"plan_task_id": "task-1", "compaction_id": "c2", "status": "failed", "summary": "ignored"}));
    f.say("task-1", "user_message", "new question");
    let rendered = Transcript::load(&f.store, f.session, "other").unwrap().render();
    assert_eq!(rendered, "Summary of the earlier conversation: We discussed the old topic.\nUser: new question");
}

// [ADR-0049.D2] The fallback brief carries the request and only the latest user and agent message.
#[test]
fn fallback_brief_keeps_only_the_latest_exchange() {
    let transcript = Transcript { messages: vec![(Role::User, "old".into()), (Role::Agent, "old reply".into()), (Role::User, "latest\nquestion".into()), (Role::Agent, "latest reply".into())] };
    assert_eq!(transcript.fallback_brief("check the tests"), "## Task\ncheck the tests\n\n## Latest exchange in the main chat\nUser: latest\nquestion\nAgent: latest reply");
    assert_eq!(Transcript::default().fallback_brief("only this"), "## Task\nonly this");
    let long = Transcript { messages: vec![(Role::User, "y".repeat(10_000))] };
    assert!(long.fallback_brief("go").chars().count() <= BRIEF_LIMIT);
}

// [ADR-0049.D2] A brief is capped and always ends with the original request.
#[test]
fn brief_prompt_is_capped_and_keeps_the_request() {
    let prompt = brief_prompt(&"b".repeat(10_000), "do the thing");
    assert!(prompt.chars().count() <= BRIEF_LIMIT);
    assert!(prompt.ends_with("## Original request\ndo the thing"));
}

// [ADR-0049.D1] A continuation prompt puts the earlier conversation before the new message.
#[test]
fn continuation_prompt_orders_history_then_message() {
    let prompt = continuation_prompt("User: a\nAgent: b", "next");
    assert!(prompt.find("User: a").unwrap() < prompt.find("New message:\nnext").unwrap());
}
