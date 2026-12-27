// @adr ADR-0017.D3
use super::*;
use std::sync::Mutex;

#[test]
fn coalesces_agent_chunks_and_emits_appended_events() {
    // [ADR-0017.D3] Streaming chunks are coalesced and each persisted event is emitted.
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let emitted = Arc::new(Mutex::new(Vec::new()));
    let capture = emitted.clone();
    let emit: Emit = Arc::new(move |session, id| capture.lock().unwrap().push((session, id)));
    let mut writer = EventWriter::new(store.clone(), session_id, "task-a".into(), emit);
    for _ in 0..100 { writer.push_chunk("agent_message", "hello ", None).unwrap(); }
    writer.flush().unwrap();
    let events = store.events(session_id, 0, 100).unwrap();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].kind, "agent_message");
    assert_eq!(events[0].task_id, None);
    assert_eq!(events[0].payload["plan_task_id"], "task-a");
    assert_eq!(events[0].payload["text"], "hello ".repeat(100));
    assert_eq!(*emitted.lock().unwrap(), [(session_id, events[0].id)]);
}

#[test]
fn limits_stderr_to_500_lines_and_a_single_notice() {
    // [ADR-0017.D3] Excess stderr cannot fill the event log.
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session_id, "task-b".into(), Arc::new(|_, _| {}));
    for _ in 0..510 { writer.stderr_line("warning").unwrap(); }
    let events = store.events(session_id, 0, 1000).unwrap();
    assert_eq!(events.len(), 501);
    assert_eq!(events[500].payload["text"], "Further stderr output was truncated");
}

#[test]
fn tool_call_and_diffs_carry_parent_tool_call_id() {
    // [ADR-0018.D4] Sub-agent and background tool-call events carry parent_tool_call_id from meta.
    use agent_client_protocol::v1::schema::{Diff, ToolCall, ToolCallContent, ToolCallId, ToolCallUpdate, ToolCallUpdateFields};
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session_id, "task-c".into(), Arc::new(|_, _| {}));
    let mut meta = serde_json::Map::new();
    meta.insert("claudeCode".into(), serde_json::json!({ "parentToolUseId": "parent-123" }));
    let mut call = ToolCall::new(ToolCallId::new("subtool-1"), "Edit file");
    call.status = agent_client_protocol::v1::schema::ToolCallStatus::Completed;
    call.content = vec![ToolCallContent::Diff(Diff::new("src/main.rs", "+hello"))];
    call.meta = Some(meta);
    writer.update(SessionUpdate::ToolCall(call)).unwrap();
    let events = store.events(session_id, 0, 100).unwrap();
    let diff_event = events.iter().find(|e| e.kind == "file_changed").unwrap();
    assert_eq!(diff_event.payload["parent_tool_call_id"], "parent-123");
    let tool_event = events.iter().find(|e| e.kind == "tool_call").unwrap();
    assert_eq!(tool_event.payload["parent_tool_call_id"], "parent-123");

    let mut update_meta = serde_json::Map::new();
    update_meta.insert("parent_tool_call_id".into(), serde_json::json!("parent-456"));
    let mut update = ToolCallUpdate::new(ToolCallId::new("subtool-2"), ToolCallUpdateFields::default());
    update.meta = Some(update_meta);
    writer.update(SessionUpdate::ToolCallUpdate(update)).unwrap();
    let events = store.events(session_id, 0, 100).unwrap();
    let tool2_event = events.iter().filter(|e| e.kind == "tool_call").last().unwrap();
    assert_eq!(tool2_event.payload["parent_tool_call_id"], "parent-456");
}

#[test]
fn completed_and_failed_tool_calls_are_evicted_after_their_final_event() { // [ADR-0026.D1]
    use agent_client_protocol::v1::schema::{ToolCall, ToolCallId, ToolCallStatus, ToolCallUpdate, ToolCallUpdateFields};
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session_id, "task".into(), Arc::new(|_, _| {}));
    for (id, status) in [("completed", ToolCallStatus::Completed), ("failed", ToolCallStatus::Failed)] {
        writer.update(SessionUpdate::ToolCall(ToolCall::new(ToolCallId::new(id), "Edit"))).unwrap();
        assert!(writer.tools.contains_key(&scoped_tool_id("", id)));
        let mut fields = ToolCallUpdateFields::default();
        fields.status = Some(status);
        writer.update(SessionUpdate::ToolCallUpdate(ToolCallUpdate::new(ToolCallId::new(id), fields))).unwrap();
        assert!(!writer.tools.contains_key(&scoped_tool_id("", id)));
    }
    let events = store.events(session_id, 0, 100).unwrap();
    assert!(events.iter().any(|event| event.payload["status"] == "completed"));
    assert!(events.iter().any(|event| event.payload["status"] == "failed"));
}

#[test]
fn late_tool_updates_keep_parent_with_bounded_recent_metadata() { // [ADR-0026.D1]
    use agent_client_protocol::v1::schema::{ToolCall, ToolCallId, ToolCallStatus, ToolCallUpdate, ToolCallUpdateFields};
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session_id, "task".into(), Arc::new(|_, _| {}));
    let mut call = ToolCall::new(ToolCallId::new("late"), "Edit");
    call.status = ToolCallStatus::Completed;
    call.meta = Some(serde_json::Map::from_iter([("parent_tool_call_id".into(), json!("parent"))]));
    writer.update(SessionUpdate::ToolCall(call)).unwrap();
    writer.update(SessionUpdate::ToolCallUpdate(ToolCallUpdate::new(ToolCallId::new("late"), ToolCallUpdateFields::default()))).unwrap();
    let events = store.events(session_id, 0, 100).unwrap();
    assert_eq!(events.last().unwrap().payload["parent_tool_call_id"], "parent");
    assert_eq!(events.last().unwrap().payload["tool"], "Edit");
    for index in 0..260 {
        let mut call = ToolCall::new(ToolCallId::new(format!("id-{index}")), "Read");
        call.status = ToolCallStatus::Completed;
        writer.update(SessionUpdate::ToolCall(call)).unwrap();
    }
    assert_eq!(writer.recent_tools.len(), 256);
}

#[test]
fn agent_message_and_thought_chunks_carry_parent_tool_call_id_and_separate_by_parent() {
    // [ADR-0018.D4] Carry parent id through chunk path into agent_message and agent_thought; chunks with different parents are not merged.
    use agent_client_protocol::v1::schema::{ContentBlock, ContentChunk, TextContent};
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session_id, "task-d".into(), Arc::new(|_, _| {}));

    let mut chunk1 = ContentChunk::new(ContentBlock::Text(TextContent::new("hello from subagent 1")));
    let mut meta1 = serde_json::Map::new();
    meta1.insert("parent_tool_call_id".into(), serde_json::json!("parent-A"));
    chunk1.meta = Some(meta1);
    writer.update(SessionUpdate::AgentMessageChunk(chunk1)).unwrap();

    let mut chunk2 = ContentChunk::new(ContentBlock::Text(TextContent::new("hello from subagent 2")));
    let mut meta2 = serde_json::Map::new();
    meta2.insert("parent_tool_call_id".into(), serde_json::json!("parent-B"));
    chunk2.meta = Some(meta2);
    writer.update(SessionUpdate::AgentMessageChunk(chunk2)).unwrap();
    writer.flush().unwrap();

    let events = store.events(session_id, 0, 100).unwrap();
    let msgs: Vec<_> = events.iter().filter(|e| e.kind == "agent_message").collect();
    assert_eq!(msgs.len(), 2, "chunks with different parents must not be merged");
    assert_eq!(msgs[0].payload["text"], "hello from subagent 1");
    assert_eq!(msgs[0].payload["parent_tool_call_id"], "parent-A");
    assert_eq!(msgs[1].payload["text"], "hello from subagent 2");
    assert_eq!(msgs[1].payload["parent_tool_call_id"], "parent-B");
}

#[test]
fn persists_plan_updates_and_preserves_entries() {
    // [ADR-0035.D1] SessionUpdate::Plan entries are persisted as plan_update events.
    use agent_client_protocol::v1::schema::{Plan, PlanEntry, PlanEntryPriority, PlanEntryStatus};
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session_id, "task-plan".into(), Arc::new(|_, _| {}));

    let entries = vec![
        PlanEntry::new("Inspect code", PlanEntryPriority::High, PlanEntryStatus::Completed),
        PlanEntry::new("Apply patch", PlanEntryPriority::Medium, PlanEntryStatus::InProgress),
        PlanEntry::new("Run tests", PlanEntryPriority::Low, PlanEntryStatus::Pending),
    ];
    writer.update(SessionUpdate::Plan(Plan::new(entries))).unwrap();

    let events = store.events(session_id, 0, 100).unwrap();
    let plan_event = events.iter().find(|e| e.kind == "plan_update").expect("plan_update event persisted");
    assert_eq!(plan_event.payload["plan_task_id"], "task-plan");
    let entries_val = plan_event.payload["entries"].as_array().expect("entries array");
    assert_eq!(entries_val.len(), 3);
    assert_eq!(entries_val[0]["content"], "Inspect code");
    assert_eq!(entries_val[0]["status"], "completed");
    assert_eq!(entries_val[1]["status"], "in_progress");
    assert_eq!(entries_val[2]["status"], "pending");
}

#[test]
fn records_tool_start_and_finish_timestamps() {
    // [ADR-0035.D2] Tool start and finish timestamps are recorded on tool_call events.
    use agent_client_protocol::v1::schema::{ToolCall, ToolCallId, ToolCallUpdate, ToolCallUpdateFields};
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session_id, "task-tool".into(), Arc::new(|_, _| {}));

    let id = "tool-timing-1";
    let mut call = ToolCall::new(ToolCallId::new(id), "read_file");
    call.status = agent_client_protocol::v1::schema::ToolCallStatus::InProgress;
    writer.update(SessionUpdate::ToolCall(call)).unwrap();

    let events = store.events(session_id, 0, 100).unwrap();
    let start_event = events.iter().find(|e| e.kind == "tool_call").expect("tool_call start event");
    assert!(start_event.payload.get("started_at_ms").is_some());
    assert!(start_event.payload.get("finished_at_ms").is_none());

    let mut update_fields = ToolCallUpdateFields::default();
    update_fields.status = Some(agent_client_protocol::v1::schema::ToolCallStatus::Completed);
    let update = ToolCallUpdate::new(ToolCallId::new(id), update_fields);
    writer.update(SessionUpdate::ToolCallUpdate(update)).unwrap();

    let events2 = store.events(session_id, 0, 100).unwrap();
    let finish_event = events2.iter().filter(|e| e.kind == "tool_call").last().expect("tool_call finish event");
    assert!(finish_event.payload.get("started_at_ms").is_some());
    assert!(finish_event.payload.get("finished_at_ms").is_some());
}

#[test]
fn emits_unified_diff_with_additions_and_deletions_counts() {
    // [ADR-0035.D2] File changed events contain unified diff with additions and deletions counts.
    use agent_client_protocol::v1::schema::{Diff, ToolCall, ToolCallContent, ToolCallId};
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session_id, "task-diff".into(), Arc::new(|_, _| {}));

    let mut call = ToolCall::new(ToolCallId::new("diff-tool-1"), "apply_patch");
    call.status = agent_client_protocol::v1::schema::ToolCallStatus::Completed;
    let diff = Diff::new("src/lib.rs", "line 1\nline 2 modified\nline 3\nline 4\n")
        .old_text(Some("line 1\nline 2\nline 3\n".to_string()));
    call.content = vec![ToolCallContent::Diff(diff)];
    writer.update(SessionUpdate::ToolCall(call)).unwrap();

    let events = store.events(session_id, 0, 100).unwrap();
    let file_event = events.iter().find(|e| e.kind == "file_changed").expect("file_changed event");
    assert_eq!(file_event.payload["path"], "src/lib.rs");
    let diff_text = file_event.payload["diff"].as_str().expect("diff string");
    assert!(diff_text.contains("--- a/src/lib.rs"));
    assert!(diff_text.contains("+++ b/src/lib.rs"));
    assert!(diff_text.contains("@@ -1,3 +1,4 @@"));
    assert_eq!(file_event.payload["additions"], 2);
    assert_eq!(file_event.payload["deletions"], 1);
}

#[test]
fn records_acp_usage_update_as_context_snapshot() {
    // [ADR-0035.D3] ACP context snapshots retain task scoping without inventing token totals.
    use agent_client_protocol::v1::schema::{Cost, UsageUpdate};
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session_id, "task-usage".into(), Arc::new(|_, _| {}));

    let usage = UsageUpdate::new(1200, 200_000).cost(Cost::new(0.05, "USD"));
    writer.update(SessionUpdate::UsageUpdate(usage)).unwrap();

    let events = store.events(session_id, 0, 100).unwrap();
    let usage_event = events.iter().find(|e| e.kind == "acp_usage_snapshot").expect("snapshot event");
    assert_eq!(usage_event.payload["used"], 1200);
    assert!(usage_event.payload.get("input_tokens").is_none());
    assert!(usage_event.payload.get("output_tokens").is_none());
    assert_eq!(usage_event.payload["plan_task_id"], "task-usage");
    assert_eq!(usage_event.payload["cost"]["amount"], 0.05);
    assert_eq!(usage_event.payload["cost"]["currency"], "USD");
    writer.update(SessionUpdate::UsageUpdate(UsageUpdate::new(2400, 200_000).cost(Cost::new(0.08, "USD")))).unwrap();
    let totals = crate::usage::aggregate(&store, session_id).unwrap();
    let task = &totals.tasks_by_plan_id["task-usage"];
    assert!(!task.tokens_reported);
    assert_eq!(task.costs["USD"], 0.08);
    assert_eq!(totals.total.costs["USD"], 0.08);
}

#[test]
fn deduplicates_identical_diff_events_and_bounds_oversized_diff() {
    // [ADR-0035.D2] Identical diffs are not emitted twice, and oversized inputs are bounded.
    use agent_client_protocol::v1::schema::{Diff, ToolCall, ToolCallContent, ToolCallId, ToolCallUpdate, ToolCallUpdateFields};
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session_id, "task-diff-dedup".into(), Arc::new(|_, _| {}));

    let mut call = ToolCall::new(ToolCallId::new("call-1"), "edit");
    let diff = Diff::new("file.rs", "line 1\nline 2\n").old_text(Some("line 1\n".to_string()));
    call.content = vec![ToolCallContent::Diff(diff.clone())];
    writer.update(SessionUpdate::ToolCall(call)).unwrap();

    // The same diff repeated while completing the call is recorded once.
    for _ in 0..2 {
        let mut update_fields = ToolCallUpdateFields::default();
        update_fields.status = Some(agent_client_protocol::v1::schema::ToolCallStatus::Completed);
        update_fields.content = Some(vec![ToolCallContent::Diff(diff.clone())]);
        writer.update(SessionUpdate::ToolCallUpdate(ToolCallUpdate::new(ToolCallId::new("call-1"), update_fields))).unwrap();
    }

    let events = store.events(session_id, 0, 100).unwrap();
    let file_events: Vec<_> = events.iter().filter(|e| e.kind == "file_changed").collect();
    assert_eq!(file_events.len(), 1, "Duplicate diff should be ignored");

    // Test bounded oversized diff
    let large_old = "a\n".repeat(2000);
    let large_new = "b\n".repeat(2000);
    let (diff_text, add, del) = compute_unified_diff("large.txt", Some(&large_old), &large_new);
    assert!(diff_text.contains("size limit"));
    assert_eq!(add, None);
    assert_eq!(del, None);
}

#[test]
fn proposed_and_failed_edits_are_not_recorded_as_file_changes() {
    // [ADR-0035.D2] A diff is a change only once its tool call completed; pending, denied and failed edits are not listed.
    use agent_client_protocol::v1::schema::{Diff, ToolCall, ToolCallContent, ToolCallId, ToolCallStatus, ToolCallUpdate, ToolCallUpdateFields};
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session_id, "task-pending-diff".into(), Arc::new(|_, _| {}));
    let changes = |store: &Store| store.events(session_id, 0, 100).unwrap().into_iter().filter(|e| e.kind == "file_changed").collect::<Vec<_>>();

    // Proposed while pending (before permission): nothing recorded.
    let mut denied = ToolCall::new(ToolCallId::new("denied"), "edit");
    denied.status = ToolCallStatus::Pending;
    denied.content = vec![ToolCallContent::Diff(Diff::new("denied.rs", "new\n"))];
    writer.update(SessionUpdate::ToolCall(denied)).unwrap();
    assert!(changes(&store).is_empty());

    // Failed update: the proposed diff is discarded, even if the tool is reported again.
    let mut failed = ToolCallUpdateFields::default();
    failed.status = Some(ToolCallStatus::Failed);
    writer.update(SessionUpdate::ToolCallUpdate(ToolCallUpdate::new(ToolCallId::new("denied"), failed))).unwrap();
    assert!(changes(&store).is_empty());

    // A call that completes through an update without repeating its content records the earlier proposal.
    let mut accepted = ToolCall::new(ToolCallId::new("accepted"), "edit");
    accepted.status = ToolCallStatus::InProgress;
    accepted.content = vec![ToolCallContent::Diff(Diff::new("accepted.rs", "new\n"))];
    writer.update(SessionUpdate::ToolCall(accepted)).unwrap();
    assert!(changes(&store).is_empty());
    let mut done = ToolCallUpdateFields::default();
    done.status = Some(ToolCallStatus::Completed);
    writer.update(SessionUpdate::ToolCallUpdate(ToolCallUpdate::new(ToolCallId::new("accepted"), done))).unwrap();
    let recorded = changes(&store);
    assert_eq!(recorded.len(), 1);
    assert_eq!(recorded[0].payload["path"], "accepted.rs");
}

#[test]
fn permission_preview_uses_latest_snapshot_and_bounds_buffer() { // [ADR-0027.D3]
    use agent_client_protocol::v1::schema::{Diff, ToolCallContent};
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store, session, "task".into(), Arc::new(|_, _| {}));
    let first = vec![ToolCallContent::Diff(Diff::new("file\nforged", "first\n"))];
    writer.record_diffs("tool", Some(&first), None, None).unwrap();
    let second = vec![ToolCallContent::Diff(Diff::new("file\nforged", "second\n"))];
    writer.record_diffs("tool", Some(&second), Some("parent"), None).unwrap();
    let buffered = writer.pending_diffs.iter().find(|entry| entry.tool_id == "tool").unwrap();
    assert!(!buffered.truncated);
    let diffs: Vec<_> = buffered.diffs.iter().map(|(_, payload)| payload).collect();
    assert_eq!(diffs.len(), 1);
    assert_eq!(diffs[0]["path"], "file\\nforged");
    assert_eq!(diffs[0]["path_escaped"], true);
    let text = diffs[0]["diff"].as_str().unwrap();
    assert!(text.contains("+second"));
    assert!(!text.contains("first"));
    assert!(!text.contains("file\nforged"));
    let no_final_newline = vec![ToolCallContent::Diff(Diff::new("file", "line").old_text(Some("line\n".into())))];
    let (preview, _) = writer.proposed_diffs("tool", &no_final_newline);
    assert_eq!(preview[0]["line_endings_incomplete"], true);
    assert!(preview[0].get("parent_tool_call_id").is_none());
    assert_eq!(writer.pending_diffs.iter().find(|entry| entry.tool_id == "tool").unwrap().diffs[0].1["parent_tool_call_id"], "parent");
    assert!(preview[0]["additions"].is_null());
    assert!(preview[0]["deletions"].is_null());
    assert!(writer.proposed_diffs("tool", &[]).0.is_empty());
    assert!(!writer.pending_diffs.iter().any(|entry| entry.tool_id == "tool"));

    let many: Vec<_> = (0..20).map(|i| ToolCallContent::Diff(Diff::new(format!("file-{i}"), "x".repeat(40000)))).collect();
    writer.record_diffs("tool", Some(&many), None, None).unwrap();
    let buffered = writer.pending_diffs.iter().find(|entry| entry.tool_id == "tool").unwrap();
    assert!(buffered.truncated);
    let diffs: Vec<_> = buffered.diffs.iter().map(|(_, payload)| payload).collect();
    assert!(serde_json::to_string(&diffs).unwrap().len() <= PREVIEW_BYTES);
    writer.discard_diffs("tool");
    assert!(!writer.pending_diffs.iter().any(|entry| entry.tool_id == "tool"));
}

#[test]
fn permission_preview_bounds_and_discloses_escaped_paths() { // [ADR-0027.D3]
    use agent_client_protocol::v1::schema::{Diff, ToolCallContent};
    let unicode = vec![ToolCallContent::Diff(Diff::new("é".repeat(500), "new\n"))];
    let preview = build_preview("tool", &unicode, None);
    assert!(!preview.truncated);
    assert_eq!(preview.diffs.len(), 1);
    assert_eq!(preview.diffs[0].1["path_escaped"], true);
    assert!(preview.diffs[0].1.to_string().len() <= PREVIEW_BYTES);

    let too_long = vec![ToolCallContent::Diff(Diff::new("é".repeat(513), "new\n"))];
    let preview = build_preview("tool", &too_long, None);
    assert!(preview.truncated);
    assert!(preview.diffs.is_empty());
}

#[test]
fn permission_preview_uses_last_revision_for_duplicate_path() { // [ADR-0027.D3]
    use agent_client_protocol::v1::schema::{Diff, ToolCallContent};
    let contents = vec![
        ToolCallContent::Diff(Diff::new("file", "first\n")),
        ToolCallContent::Diff(Diff::new("file", "second\n")),
    ];
    let preview = build_preview("tool", &contents, None);
    assert!(preview.truncated, "omitted earlier versions must be disclosed");
    assert_eq!(preview.diffs.len(), 1);
    let text = preview.diffs[0].1["diff"].as_str().unwrap();
    assert!(text.contains("+second"));
    assert!(!text.contains("first"));
    let repeated: Vec<_> = (0..300).map(|index| ToolCallContent::Diff(Diff::new("file", format!("revision-{index}\n")))).collect();
    let limited = build_preview("tool", &repeated, None);
    assert!(limited.truncated);
    assert_eq!(limited.diffs.len(), 1);
    assert!(limited.diffs[0].1["diff"].as_str().unwrap().contains("revision-299"));
    let oversized = vec![
        ToolCallContent::Diff(Diff::new("file", "old revision\n")),
        ToolCallContent::Diff(Diff::new("file", "x".repeat(PREVIEW_BYTES + 1))),
    ];
    let limited = build_preview("tool", &oversized, None);
    assert!(limited.truncated);
    assert_eq!(limited.diffs.len(), 1);
    assert_eq!(limited.diffs[0].1["diff"], "Diff unavailable: size limit exceeded");
}

#[test]
fn permission_preview_discloses_excessive_diff_work() { // [ADR-0027.D3]
    use agent_client_protocol::v1::schema::{Diff, ToolCallContent};
    let old = "old\n".repeat(1500);
    let new = "new\n".repeat(1500);
    let contents = vec![ToolCallContent::Diff(Diff::new("file", new).old_text(Some(old)))];
    let preview = build_preview("tool", &contents, None);
    assert!(preview.truncated);
    assert!(preview.diffs.is_empty());
}

#[test]
fn oversized_diffs_keep_distinct_tool_and_parent_attribution() { // [ADR-0027.D3]
    use agent_client_protocol::v1::schema::{Diff, ToolCallContent};
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session, "task".into(), Arc::new(|_, _| {}));
    let content = vec![ToolCallContent::Diff(Diff::new("file", "x".repeat(PREVIEW_BYTES + 1)))];
    writer.record_diffs("first", Some(&content), Some("parent"), Some("completed")).unwrap();
    writer.record_diffs("second", Some(&content), Some("parent"), Some("completed")).unwrap();
    let events = store.events(session, 0, 10).unwrap();
    let changes: Vec<_> = events.iter().filter(|event| event.kind == "file_changed").collect();
    assert_eq!(changes.len(), 2);
    assert!(changes.iter().all(|event| event.payload["parent_tool_call_id"] == "parent"));
    let long_parent = "p".repeat(1025);
    let preview = build_preview("third", &content, Some(&long_parent));
    assert!(preview.truncated);
    assert!(preview.diffs.is_empty());
}

#[test]
fn redacted_permission_preview_remains_bounded() { // [ADR-0027.D3]
    use agent_client_protocol::v1::schema::{Diff, ToolCallContent};
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session, "task".into(), Arc::new(|_, _| {}));
    let contents = vec![ToolCallContent::Diff(Diff::new("file", "pwd=x\n".repeat(9000)))];
    let (diffs, truncated) = writer.proposed_diffs("tool", &contents);
    assert!(!truncated);
    writer.append("permission_request", json!({"proposed_diffs": diffs})).unwrap();
    let events = store.events(session, 0, 10).unwrap();
    let diffs = &events.iter().find(|event| event.kind == "permission_request").unwrap().payload["proposed_diffs"];
    let text = diffs[0]["diff"].as_str().unwrap();
    assert!(text.contains("[REDACTED]"));
    assert!(!text.contains("pwd=x"));
    assert!(diffs.to_string().len() <= 2 * PREVIEW_BYTES);
}

#[test]
fn permission_diff_buffer_is_bounded_across_tools() { // [ADR-0027.D3]
    use agent_client_protocol::v1::schema::{Diff, ToolCallContent};
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store, session, "task".into(), Arc::new(|_, _| {}));
    let contents = vec![ToolCallContent::Diff(Diff::new("file", "x".repeat(4096)))];
    for index in 0..100 {
        writer.record_diffs(&format!("tool-{index}"), Some(&contents), None, None).unwrap();
    }
    assert!(writer.proposed_diffs("empty", &[]).0.is_empty());
    assert!(writer.pending_diffs.iter().any(|entry| entry.tool_id == "tool-36"));
    assert_eq!(writer.pending_diffs.len(), 64);
    assert!(!writer.pending_diffs.iter().any(|entry| entry.tool_id == "tool-0"));
    assert!(writer.pending_diffs.iter().any(|entry| entry.tool_id == "tool-99"));
    let total: usize = writer.pending_diffs.iter().flat_map(|entry| &entry.diffs)
        .map(|(_, payload)| payload.to_string().len()).sum();
    assert!(total <= 64 * PREVIEW_BYTES);
}

#[test]
fn pending_diffs_are_isolated_by_acp_session() { // [ADR-0027.D3]
    use agent_client_protocol::v1::schema::{Diff, ToolCall, ToolCallContent, ToolCallId, ToolCallStatus, ToolCallUpdate, ToolCallUpdateFields};
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session, "task".into(), Arc::new(|_, _| {}));
    for (scope, text) in [("first", "alpha"), ("second", "beta")] {
        let mut call = ToolCall::new(ToolCallId::new("same"), "edit");
        call.content = vec![ToolCallContent::Diff(Diff::new("file", text))];
        writer.update_scoped(SessionUpdate::ToolCall(call), scope).unwrap();
    }
    writer.discard_diffs(&scoped_tool_id("first", "same"));
    let mut done = ToolCallUpdateFields::default();
    done.status = Some(ToolCallStatus::Completed);
    writer.update_scoped(SessionUpdate::ToolCallUpdate(ToolCallUpdate::new(ToolCallId::new("same"), done)), "second").unwrap();
    let events = store.events(session, 0, 100).unwrap();
    let changes: Vec<_> = events.iter().filter(|event| event.kind == "file_changed").collect();
    assert_eq!(changes.len(), 1);
    assert!(changes[0].payload["diff"].as_str().unwrap().contains("+beta"));
    assert!(!changes[0].payload["diff"].as_str().unwrap().contains("alpha"));
}

#[test]
fn acp_update_without_cost_keeps_the_last_known_cost() {
    // [ADR-0035.D3] An omitted ACP cost is unchanged, not reset to unknown.
    use agent_client_protocol::v1::schema::{Cost, UsageUpdate};
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session_id, "task-cost".into(), Arc::new(|_, _| {}));
    writer.update(SessionUpdate::UsageUpdate(UsageUpdate::new(100, 1000).cost(Cost::new(0.012, "USD")))).unwrap();
    writer.update(SessionUpdate::UsageUpdate(UsageUpdate::new(200, 1000))).unwrap();
    let snapshots: Vec<_> = store.events(session_id, 0, 100).unwrap().into_iter().filter(|e| e.kind == "acp_usage_snapshot").collect();
    assert!(snapshots[1].payload.get("cost").is_none(), "an omitted cost must not be stored as null");
    let usage = crate::usage::aggregate(&store, session_id).unwrap();
    assert_eq!(usage.tasks_by_plan_id["task-cost"].costs["USD"], 0.012);
    assert_eq!(usage.total.costs["USD"], 0.012);
}

#[test]
fn records_compactions_and_advertised_commands() {
    // [ADR-0049.D3] compaction updates, summary chunks and the agent's advertised commands are recorded for the chat and the transcript
    use agent_client_protocol::v1::schema::{AvailableCommand, AvailableCommandsUpdate, CompactionStatus, CompactionSummaryChunk, CompactionUpdate, TextContent};
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session_id, "task".into(), Arc::new(|_, _| {}));
    writer.update(SessionUpdate::CompactionUpdate(CompactionUpdate::new("c1", CompactionStatus::InProgress))).unwrap();
    writer.update(SessionUpdate::CompactionSummaryChunk(CompactionSummaryChunk::new("c1", ContentBlock::Text(TextContent::new("We built X."))))).unwrap();
    writer.update(SessionUpdate::CompactionUpdate(CompactionUpdate::new("c1", CompactionStatus::Completed))).unwrap();
    writer.update(SessionUpdate::CompactionUpdate(CompactionUpdate::new("c2", CompactionStatus::Failed).error("too large".to_string()))).unwrap();
    writer.update(SessionUpdate::AvailableCommandsUpdate(AvailableCommandsUpdate::new(vec![AvailableCommand::new("compact", "Compact the context"), AvailableCommand::new("/review", "Review")]))).unwrap();
    let events = store.events(session_id, 0, 100).unwrap();
    let kinds: Vec<_> = events.iter().map(|e| e.kind.as_str()).collect();
    assert_eq!(kinds, ["compaction", "compaction_summary_chunk", "compaction", "compaction", "available_commands"]);
    assert_eq!(events[0].payload["status"], "in_progress");
    assert_eq!(events[1].payload["text"], "We built X.");
    assert_eq!(events[2].payload["status"], "completed");
    assert_eq!(events[3].payload["error"], "too large");
    assert_eq!(events[4].payload["commands"], json!(["compact", "review"]));
    assert!(events.iter().all(|e| e.payload["plan_task_id"] == "task"));
}

#[test]
fn tool_events_carry_a_target_from_raw_input_title_or_location() { // [ADR-0057.D1]
    use agent_client_protocol::v1::schema::{ToolCall, ToolCallId, ToolCallLocation, ToolCallUpdate, ToolCallUpdateFields};
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session_id, "task".into(), Arc::new(|_, _| {}));
    // A Bash call has no locations: its command is in rawInput.
    let mut bash = ToolCall::new(ToolCallId::new("bash"), "Bash");
    bash.name = Some("Bash".into());
    bash.raw_input = Some(json!({"command": "cargo test --lib", "description": "Run tests"}));
    writer.update(SessionUpdate::ToolCall(bash)).unwrap();
    // A read has a location, which wins over rawInput.
    let mut read = ToolCall::new(ToolCallId::new("read"), "Read");
    read.locations = vec![ToolCallLocation::new("src/lib.rs")];
    read.raw_input = Some(json!({"file_path": "ignored.rs"}));
    writer.update(SessionUpdate::ToolCall(read)).unwrap();
    // No location or input: a title that differs from the tool name is used; one equal to it is not.
    let mut titled = ToolCall::new(ToolCallId::new("titled"), "Run the tests");
    titled.name = Some("Task".into());
    writer.update(SessionUpdate::ToolCall(titled)).unwrap();
    writer.update(SessionUpdate::ToolCall(ToolCall::new(ToolCallId::new("bare"), "Glob"))).unwrap();
    // An over-long command is cut at 2 KiB on a character boundary.
    let mut long = ToolCall::new(ToolCallId::new("long"), "Bash");
    long.raw_input = Some(json!({"command": "é".repeat(2000)}));
    writer.update(SessionUpdate::ToolCall(long)).unwrap();
    // An update without new data keeps the earlier target in the event it writes.
    writer.update(SessionUpdate::ToolCallUpdate(ToolCallUpdate::new(ToolCallId::new("bash"), ToolCallUpdateFields::default()))).unwrap();
    let events = store.events(session_id, 0, 100).unwrap();
    let target = |id: &str| events.iter().filter(|event| event.payload["tool_call_id"] == id).last().unwrap().payload.get("target").cloned();
    assert_eq!(target("bash"), Some(json!("cargo test --lib")));
    assert_eq!(target("read"), Some(json!("src/lib.rs")));
    assert_eq!(target("titled"), Some(json!("Run the tests")));
    assert_eq!(target("bare"), None);
    let long_target = target("long").unwrap();
    assert!(long_target.as_str().unwrap().len() <= 2048);
    assert!(long_target.as_str().unwrap().starts_with("éé"));
    // [ADR-0057.D3] [CHAT-12.S2] The description is kept beside the command.
    let bash_event = events.iter().filter(|event| event.payload["tool_call_id"] == "bash").last().unwrap();
    assert_eq!(bash_event.payload["description"], json!("Run tests"));
}

#[test]
fn tool_events_unwrap_structured_raw_output() { // [ADR-0057.D1]
    use agent_client_protocol::v1::schema::{ContentBlock, TextContent, ToolCall, ToolCallContent, ToolCallId, ToolCallStatus, ToolCallUpdate, ToolCallUpdateFields};
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let mut writer = EventWriter::new(store.clone(), session_id, "task".into(), Arc::new(|_, _| {}));

    let mut wrapped = ToolCall::new(ToolCallId::new("wrapped"), "run_command");
    wrapped.status = ToolCallStatus::Completed;
    wrapped.raw_output = Some(json!({"output": "Command exited with code 0.\n\nCommand output:\nOn branch main\r\n"}));
    writer.update(SessionUpdate::ToolCall(wrapped)).unwrap();

    let mut streams = ToolCall::new(ToolCallId::new("streams"), "Bash");
    streams.status = ToolCallStatus::Completed;
    streams.raw_output = Some(json!({"stdout": "out", "stderr": "err"}));
    writer.update(SessionUpdate::ToolCall(streams)).unwrap();

    let mut plain = ToolCall::new(ToolCallId::new("plain"), "Read");
    plain.status = ToolCallStatus::Completed;
    plain.raw_output = Some(json!("file contents"));
    writer.update(SessionUpdate::ToolCall(plain)).unwrap();

    let mut fallback = ToolCall::new(ToolCallId::new("fallback"), "Read");
    fallback.status = ToolCallStatus::Completed;
    fallback.raw_output = Some(json!({"output": null}));
    fallback.content = vec![ToolCallContent::Content(agent_client_protocol::v1::schema::Content::new(ContentBlock::Text(TextContent::new("from content"))))];
    writer.update(SessionUpdate::ToolCall(fallback)).unwrap();

    let mut other = ToolCallUpdate::new(ToolCallId::new("other"), ToolCallUpdateFields::new().status(ToolCallStatus::Completed).raw_output(json!({"exit_code": 0})));
    other.fields.title = Some("Custom".into());
    writer.update(SessionUpdate::ToolCallUpdate(other)).unwrap();

    let events = store.events(session_id, 0, 100).unwrap();
    let output = |id: &str| events.iter().filter(|event| event.payload["tool_call_id"] == id).last().unwrap().payload.get("output").cloned();
    assert_eq!(output("wrapped"), Some(json!("Command exited with code 0.\n\nCommand output:\nOn branch main\r\n")));
    assert_eq!(output("streams"), Some(json!("out\nerr")));
    assert_eq!(output("plain"), Some(json!("file contents")));
    assert_eq!(output("fallback"), Some(json!("from content")));
    assert_eq!(output("other"), Some(json!("{\"exit_code\":0}")));
}

#[test]
fn omp_harness_parses_task_and_wait_outputs_while_generic_keeps_fallback() { // [ADR-0057.D1]
    use agent_client_protocol::v1::schema::{ToolCall, ToolCallId, ToolCallStatus};
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();

    let mut omp = EventWriter::new(store.clone(), session_id, "task".into(), Arc::new(|_, _| {}));
    omp.set_harness(Some("omp".into()));

    let mut task_call = ToolCall::new(ToolCallId::new("omp-task"), "task");
    task_call.status = ToolCallStatus::InProgress;
    task_call.raw_output = Some(json!({
        "content": [{"type": "text", "text": "Background task Rules complete."}],
        "details": {
            "progress": [{
                "id": "Rules",
                "agent": "triage",
                "status": "completed",
                "recentTools": [{"tool": "bash"}, {"tool": "bash"}]
            }]
        }
    }));
    omp.update(SessionUpdate::ToolCall(task_call)).unwrap();

    let mut wait_call = ToolCall::new(ToolCallId::new("omp-wait"), "wait");
    wait_call.status = ToolCallStatus::Completed;
    wait_call.raw_output = Some(json!({
        "content": [{"type": "text", "text": "## Still Running (2)\n\n- FetchAudit"}],
        "details": {"op": "wait", "jobs": [{"id": "FetchAudit"}, {"id": "QueryAudit"}]}
    }));
    omp.update(SessionUpdate::ToolCall(wait_call)).unwrap();

    let mut generic = EventWriter::new(store.clone(), session_id, "task".into(), Arc::new(|_, _| {}));
    let mut custom_call = ToolCall::new(ToolCallId::new("custom-task"), "task");
    custom_call.status = ToolCallStatus::Completed;
    custom_call.raw_output = Some(json!({
        "content": [{"type": "text", "text": "raw"}],
        "details": {"progress": [{"id": "Rules"}]}
    }));
    generic.update(SessionUpdate::ToolCall(custom_call)).unwrap();

    let events = store.events(session_id, 0, 100).unwrap();
    let event = |id: &str| events.iter().find(|e| e.payload["tool_call_id"] == id).unwrap();
    assert_eq!(event("omp-task").payload["target"], "Rules");
    assert_eq!(event("omp-task").payload["output"], "Background task Rules complete.\n- [completed] Rules (triage) · 2 tools");
    assert_eq!(event("omp-wait").payload["target"], "FetchAudit, QueryAudit");
    assert_eq!(event("omp-wait").payload["output"], "## Still Running (2)\n\n- FetchAudit");
    assert!(event("custom-task").payload.get("target").is_none());
    assert!(event("custom-task").payload["output"].as_str().unwrap().starts_with('{'));
}

#[test]
fn emits_live_stream_preview_before_flush_and_marks_flushed_event_id() {
    // [ADR-0017.D3] [ADR-0018.D4] Live previews stream over Tauri while SQLite events stay coalesced.
    let store = Store::open(":memory:").unwrap();
    let session_id = store.create_session("active").unwrap();
    let streamed = Arc::new(Mutex::new(Vec::new()));
    let capture = streamed.clone();
    let mut writer = EventWriter::new(store.clone(), session_id, "task-stream".into(), Arc::new(|_, _| {}))
        .with_stream_emit(Arc::new(move |notice| capture.lock().unwrap().push(notice)));

    writer.push_chunk("agent_message", "Hel", None).unwrap();
    writer.push_chunk("agent_message", "lo", None).unwrap();

    // Not persisted to SQLite yet, but preview already emitted.
    assert!(store.events(session_id, 0, 100).unwrap().is_empty());
    {
        let notices = streamed.lock().unwrap();
        assert_eq!(notices.len(), 1);
        assert_eq!(notices[0].kind, "agent_message");
        assert_eq!(notices[0].text, "Hel");
        assert!(!notices[0].flushed);
        assert_eq!(notices[0].event_id, None);
    }

    writer.flush().unwrap();
    let events = store.events(session_id, 0, 100).unwrap();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].payload["text"], "Hello");

    let notices = streamed.lock().unwrap();
    assert_eq!(notices.len(), 2);
    assert!(notices[1].flushed);
    assert_eq!(notices[1].event_id, Some(events[0].id));
}
