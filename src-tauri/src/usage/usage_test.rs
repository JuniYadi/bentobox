use super::*;
use serde_json::json;

static NEXT_TEMP: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn temp_db() -> (std::path::PathBuf, std::path::PathBuf) {
    let dir = std::env::temp_dir().join(format!("bentobox-usage-{}-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos(), NEXT_TEMP.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    std::fs::create_dir(&dir).unwrap();
    (dir.clone(), dir.join("usage.sqlite"))
}

fn usage(report_id: &str, input_tokens: u64, output_tokens: u64, cost: Option<ReportedCost>) -> UsageAmounts {
    UsageAmounts {
        report_id: report_id.into(), source: "agent".into(), timestamp: "2026-01-01T00:00:00Z".into(),
        units: "tokens".into(), support_status: "reported".into(), provenance: "agent event".into(),
        input_tokens, output_tokens, cost,
    }
}

// [ADR-0002.D1] Session totals and task totals aggregate observed usage independently.
#[test]
fn usage_aggregates_by_session_and_task() {
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    let task_a = store.create_task(session, "a", "active").unwrap();
    let task_b = store.create_task(session, "b", "active").unwrap();
    record(&store, session, Some(task_a), usage("a", 10, 3, Some(ReportedCost { amount: 0.2, currency: "USD".into() })), None).unwrap();
    record(&store, session, Some(task_b), usage("b", 5, 7, None), None).unwrap();
    record(&store, session, None, usage("c", 2, 1, None), None).unwrap();
    let usage = aggregate(&store, session).unwrap();
    assert_eq!((usage.total.input_tokens, usage.total.output_tokens), (17, 11));
    assert_eq!(usage.total.costs["USD"], 0.2);
    assert_eq!((usage.tasks[&task_a].input_tokens, usage.tasks[&task_a].output_tokens), (10, 3));
    assert_eq!((usage.tasks[&task_b].input_tokens, usage.tasks[&task_b].output_tokens), (5, 7));
    assert!(!usage.tasks.contains_key(&-1));
    assert_eq!(usage.reported_events, 3);
}

// [ADR-0002.D1] Persisted usage events retain token counters across Store reopen.
#[test]
fn usage_survives_persistence_round_trip_and_redaction() {
    let (dir, path) = temp_db();
    let store = Store::open(&path).unwrap();
    let session = store.create_session("active").unwrap();
    let task = store.create_task(session, "work", "active").unwrap();
    record(&store, session, Some(task), usage("round-trip", 41, 9, None), None).unwrap();
    let event = store.events(session, 0, 10).unwrap().remove(0);
    assert_eq!(event.payload["input_tokens"], 41);
    assert_eq!(event.payload["output_tokens"], 9);
    assert_eq!(event.payload["report_id"], "round-trip");
    assert_eq!(event.payload["source"], "agent");
    assert_eq!(event.payload["timestamp"], "2026-01-01T00:00:00Z");
    assert_eq!(event.payload["units"], "tokens");
    assert_eq!(event.payload["support_status"], "reported");
    assert_eq!(event.payload["provenance"], "agent event");
    drop(store);
    let reopened = Store::open(&path).unwrap();
    let usage = aggregate(&reopened, session).unwrap();
    assert_eq!((usage.total.input_tokens, usage.total.output_tokens), (41, 9));
    drop(reopened);
    std::fs::remove_dir_all(dir).unwrap();
}

// [ADR-0002.D1] Account quota has no usage input and unavailable is not numeric zero.
#[test]
fn quota_unavailable_serializes_distinctly_from_zero() {
    let unavailable = serde_json::to_value(QuotaValue::Unavailable { reason: "not configured".into() }).unwrap();
    let zero = serde_json::to_value(QuotaValue::Available { value: 0.0 }).unwrap();
    assert_eq!(unavailable["status"], "unavailable");
    assert_eq!(unavailable["reason"], "not configured");
    assert_eq!(zero["status"], "available");
    assert_eq!(zero["value"], 0.0);
    let quota = quota("claude".into()).unwrap();
    assert!(matches!(quota.limit, QuotaValue::Unavailable { .. }));
    assert!(matches!(quota.remaining, QuotaValue::Unavailable { .. }));
}

// [ADR-0002.D1] Existing event redaction preserves counters while removing secrets.
#[test]
fn usage_event_redacts_credentials_without_changing_counts() {
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    store.append_event(session, None, USAGE_EVENT, json!({"input_tokens": 3, "output_tokens": 4, "api_key": "secret-value"})).unwrap();
    let payload = store.events(session, 0, 1).unwrap().remove(0).payload;
    assert_eq!(payload["input_tokens"], 3);
    assert_eq!(payload["output_tokens"], 4);
    assert_eq!(payload["api_key"], "[REDACTED]");
}

// [ADR-0002.D1] Invalid usage reports are counted without hiding valid measurements.
#[test]
fn aggregate_skips_malformed_reports() {
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    store.append_event(session, None, USAGE_EVENT, json!({"input_tokens": "bad"})).unwrap();
    let mut invalid = usage("same", 100, 100, None);
    invalid.units = "bytes".into();
    store.append_event(session, None, USAGE_EVENT, serde_json::to_value(invalid).unwrap()).unwrap();
    let mut missing_id = serde_json::to_value(usage("missing", 100, 100, None)).unwrap();
    missing_id.as_object_mut().unwrap().remove("report_id");
    store.append_event(session, None, USAGE_EVENT, missing_id).unwrap();
    let invalid_cost = usage("invalid-cost", 100, 100, Some(ReportedCost { amount: -1.0, currency: "USD".into() }));
    store.append_event(session, None, USAGE_EVENT, serde_json::to_value(invalid_cost).unwrap()).unwrap();
    record(&store, session, None, usage("same", 4, 5, None), None).unwrap();
    let result = aggregate(&store, session).unwrap();
    assert_eq!(result.skipped_events, 4);
    assert_eq!(result.reported_events, 1);
    assert_eq!((result.total.input_tokens, result.total.output_tokens), (4, 5));
}

// [ADR-0002.D1] A report is counted once per session, including across event pages and tasks.
#[test]
fn aggregate_deduplicates_report_ids_per_session() {
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    let other = store.create_session("active").unwrap();
    let task = store.create_task(session, "work", "active").unwrap();
    record(&store, session, Some(task), usage("shared", 3, 4, Some(ReportedCost { amount: 0.5, currency: "USD".into() })), None).unwrap();
    for _ in 0..PAGE_SIZE {
        store.append_event(session, None, "other", json!({})).unwrap();
    }
    record(&store, session, None, usage("shared", 30, 40, Some(ReportedCost { amount: 5.0, currency: "USD".into() })), None).unwrap();
    record(&store, other, None, usage("shared", 7, 8, None), None).unwrap();
    let result = aggregate(&store, session).unwrap();
    assert_eq!((result.total.input_tokens, result.total.output_tokens), (3, 4));
    assert_eq!(result.total.costs["USD"], 0.5);
    assert_eq!(result.tasks[&task].input_tokens, 3);
    assert_eq!(result.skipped_events, 0);
    assert_eq!(result.reported_events, 1);
    assert_eq!(aggregate(&store, other).unwrap().total.input_tokens, 7);
}

// [ADR-0002.D1] Recording rejects reports without truthful measurement metadata.
#[test]
fn record_rejects_invalid_metadata() {
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    let mut report = usage("", 1, 2, None);
    assert!(record(&store, session, None, report.clone(), None).is_err());
    report.report_id = "id".into();
    report.support_status = "unavailable".into();
    assert!(record(&store, session, None, report, None).is_err());
    assert!(store.events(session, 0, 10).unwrap().is_empty());
}

// [ADR-0002.D1] No reported usage is distinguishable from a reported zero.
// [ADR-0083.D1] A prompt result without `usage` writes nothing; one with it yields the counts, missing optional kinds as zero.
#[test]
fn a_prompt_result_without_usage_yields_no_turn() {
    assert_eq!(turn_usage(None), None);
    let reported: agent_client_protocol::v1::schema::Usage = serde_json::from_value(json!({"inputTokens": 94, "outputTokens": 13, "totalTokens": 9842, "thoughtTokens": 7, "cachedReadTokens": 9728})).unwrap();
    assert_eq!(turn_usage(Some(&reported)), Some(TurnUsage { input: 94, output: 13, cache_read: 9728, cache_write: 0, thought: 7, total: 9842 }));
}

// [ADR-0083.D1] The agent's cumulative cost is split across turns: each row carries only what is new since the last one.
#[test]
fn recorded_turns_carry_the_new_part_of_the_agents_cumulative_cost() {
    let (_dir, path) = temp_db();
    let store = Store::open(&path).unwrap();
    let session = store.create_session("active").unwrap();
    let turn = TurnUsage { input: 2, output: 4, cache_read: 9559, cache_write: 14226, thought: 0, total: 23791 };
    store.append_event(session, None, "acp_usage_snapshot", json!({"used": 23791, "size": 1000000, "cost": {"amount": 0.05, "currency": "USD"}})).unwrap();
    record_turn(&store, None, session, "claude", Some("sonnet".into()), turn).unwrap();
    store.append_event(session, None, "acp_usage_snapshot", json!({"used": 28216, "size": 1000000, "cost": {"amount": 0.08, "currency": "USD"}})).unwrap();
    record_turn(&store, None, session, "claude", Some("sonnet".into()), turn).unwrap();
    record_turn(&store, None, session, "claude", Some("sonnet".into()), turn).unwrap();
    let costs: Vec<Option<f64>> = {
        let conn = store.connection().unwrap();
        let mut statement = conn.prepare("SELECT cost_reported FROM usage_events ORDER BY id").unwrap();
        statement.query_map([], |row| row.get(0)).unwrap().map(|r| r.unwrap()).collect()
    };
    assert_eq!(costs.len(), 3);
    assert!((costs[0].unwrap() - 0.05).abs() < 1e-9 && (costs[1].unwrap() - 0.03).abs() < 1e-9, "{costs:?}");
    assert_eq!(costs[2], None, "a turn with nothing new carries no cost");
}

#[test]
fn empty_usage_is_distinct_from_reported_zero() {
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    assert_eq!(aggregate(&store, session).unwrap().reported_events, 0);
    record(&store, session, None, usage("zero", 0, 0, None), None).unwrap();
    let result = aggregate(&store, session).unwrap();
    assert_eq!(result.reported_events, 1);
    assert_eq!((result.total.input_tokens, result.total.output_tokens), (0, 0));
}

#[test]
fn usage_aggregates_by_plan_task_id_string() {
    // [ADR-0035.D3] Usage events record plan task ID and aggregate into tasks_by_plan_id.
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    record(
        &store,
        session,
        None,
        usage("u1", 100, 20, Some(ReportedCost { amount: 0.05, currency: "USD".into() })),
        Some("plan-task-alpha".into()),
    ).unwrap();
    record(
        &store,
        session,
        None,
        usage("u2", 50, 10, Some(ReportedCost { amount: 0.02, currency: "USD".into() })),
        Some("plan-task-alpha".into()),
    ).unwrap();
    record(
        &store,
        session,
        None,
        usage("u3", 300, 40, None),
        Some("plan-task-beta".into()),
    ).unwrap();

    let result = aggregate(&store, session).unwrap();
    assert_eq!(result.total.input_tokens, 450);
    assert_eq!(result.total.output_tokens, 70);
    assert_eq!(result.tasks_by_plan_id.len(), 2);

    let alpha = result.tasks_by_plan_id.get("plan-task-alpha").expect("alpha usage");
    assert_eq!(alpha.input_tokens, 150);
    assert_eq!(alpha.output_tokens, 30);
    assert_eq!(alpha.costs.get("USD"), Some(&0.07));

    let beta = result.tasks_by_plan_id.get("plan-task-beta").expect("beta usage");
    assert_eq!(beta.input_tokens, 300);
    assert_eq!(beta.output_tokens, 40);
    assert!(beta.costs.is_empty(), "unknown cost must be absent, never 0");
}

#[test]
fn acp_usage_updates_take_latest_snapshot_per_task_without_overstating() {
    // [ADR-0035.D3] ACP UsageUpdate events are cumulative context and cost snapshots, not increments.
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();

    let mut u1 = usage("acp-1", 1000, 0, Some(ReportedCost { amount: 0.10, currency: "USD".into() }));
    u1.provenance = "acp_usage_update".into();
    record(&store, session, None, u1, Some("task-snap".into())).unwrap();

    let mut u2 = usage("acp-2", 2500, 0, Some(ReportedCost { amount: 0.25, currency: "USD".into() }));
    u2.provenance = "acp_usage_update".into();
    record(&store, session, None, u2, Some("task-snap".into())).unwrap();

    let result = aggregate(&store, session).unwrap();
    assert_eq!(result.total.input_tokens, 0);
    assert!(!result.total.tokens_reported);
    // [ADR-0002.D1] Consumers must be able to distinguish unavailable tokens from a reported zero.
    assert_eq!(serde_json::to_value(&result.total).unwrap()["tokens_reported"], false);
    assert_eq!(result.total.costs.get("USD"), Some(&0.25));

    let task_totals = result.tasks_by_plan_id.get("task-snap").expect("task-snap totals");
    assert_eq!(task_totals.input_tokens, 0);
    assert!(!task_totals.tokens_reported);
    assert_eq!(task_totals.costs.get("USD"), Some(&0.25));
}

// [ADR-0027.D5] Context is the latest actual ACP snapshot, not a sum of task windows.
#[test]
fn context_tracks_latest_acp_snapshot_and_missing_data() {
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    assert_eq!(aggregate(&store, session).unwrap().context, None);
    store.append_event(session, None, "acp_usage_snapshot", json!({"plan_task_id": "a", "used": 100, "size": 1000})).unwrap();
    store.append_event(session, None, "acp_usage_snapshot", json!({"plan_task_id": "b", "used": 0, "size": 2000})).unwrap();
    let result = aggregate(&store, session).unwrap();
    assert_eq!(serde_json::to_value(&result).unwrap()["context"], json!({"used": 0, "size": 2000, "plan_task_id": "b"}));
    store.append_event(session, None, "acp_usage_snapshot", json!({"plan_task_id": "b", "used": 50})).unwrap();
    assert_eq!(aggregate(&store, session).unwrap().context, None);
    store.append_event(session, None, "acp_usage_snapshot", json!({"used": 0, "size": 0})).unwrap();
    assert_eq!(aggregate(&store, session).unwrap().context.unwrap().size, 0);
}

// [ADR-0027.D5] Context remains available independently of absent or invalid cost.
#[test]
fn context_survives_missing_and_invalid_cost_without_inventing_usage() {
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    store.append_event(session, None, "acp_usage_snapshot", json!({"plan_task_id": "a", "used": 100, "size": 1000})).unwrap();
    let without_cost = aggregate(&store, session).unwrap();
    assert_eq!(without_cost.context.unwrap().plan_task_id.as_deref(), Some("a"));
    assert!(!without_cost.total.tokens_reported);
    assert!(without_cost.total.costs.is_empty());

    store.append_event(session, None, "acp_usage_snapshot", json!({"plan_task_id": "b", "used": 250, "size": 2000, "cost": {"amount": -1, "currency": "USD"}})).unwrap();
    let invalid_cost = aggregate(&store, session).unwrap();
    assert_eq!(serde_json::to_value(&invalid_cost.context).unwrap(), json!({"used": 250, "size": 2000, "plan_task_id": "b"}));
    assert_eq!(invalid_cost.skipped_events, 1);
    assert!(!invalid_cost.total.tokens_reported);
    assert!(invalid_cost.total.costs.is_empty());

    store.append_event(session, None, "acp_usage_snapshot", json!({"used": 300, "size": 3000, "cost": {"amount": "invalid", "currency": "USD"}})).unwrap();
    let malformed_cost = aggregate(&store, session).unwrap();
    assert_eq!(serde_json::to_value(&malformed_cost.context).unwrap(), json!({"used": 300, "size": 3000, "plan_task_id": null}));
    assert_eq!(malformed_cost.skipped_events, 2);
    assert!(malformed_cost.total.costs.is_empty());
}
