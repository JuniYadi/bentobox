use super::*;
use crate::pricing::{Rates, ResolvedPrice};

fn store() -> Store {
    Store::open(std::env::temp_dir().join(format!("bentobox-ledger-{}-{}.sqlite", std::process::id(), uuid::Uuid::new_v4()))).unwrap()
}

fn price(model: &str, input: f64) -> ResolvedPrice {
    ResolvedPrice { provider: "anthropic".into(), model_id: model.into(), canonical_id: None, rates: Rates { input, output: 15.0, cache_read: 0.3, cache_write: 3.75, context: Some(200000) }, source_sha256: "abc".into(), fetched_at_ms: Some(1) }
}

fn entry(harness: &str, model: Option<&str>, input: u64, output: u64) -> LedgerEntry {
    LedgerEntry { session_id: Some(1), task_id: None, harness: harness.into(), model: model.map(str::to_owned), input, output, cache_read: 0, cache_write: 0, thought: 0, total: input + output, cost_reported: None }
}

fn count(store: &Store, table: &str) -> i64 {
    store.connection().unwrap().query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0)).unwrap()
}

// [ADR-0084.D1] Thought tokens are charged once, whether the harness's total counts them inside output (Antigravity) or on top (OpenCode).
#[test]
fn billable_output_follows_the_harnesss_own_total() {
    let agy = LedgerEntry { input: 2296, output: 24, cache_read: 8703, cache_write: 0, thought: 21, total: 11023, ..entry("agy", None, 0, 0) };
    assert_eq!(agy.billable_output(), 24, "the total adds no thought tokens, so they are inside output");
    let opencode = LedgerEntry { input: 94, output: 13, cache_read: 9728, cache_write: 0, thought: 7, total: 9842, ..entry("opencode", None, 0, 0) };
    assert_eq!(opencode.billable_output(), 20, "the total adds thought tokens on top of output");
    let none = LedgerEntry { input: 2, output: 5, cache_read: 12017, cache_write: 16192, thought: 0, total: 28216, ..entry("claude", None, 0, 0) };
    assert_eq!(none.billable_output(), 5);
}

// [ADR-0084.D3] Price versions exist only for models that were used, are reused while the rates hold, and a new one is made when they change.
#[test]
fn price_versions_are_made_only_for_used_models_and_only_on_change() {
    let store = store();
    assert_eq!(count(&store, "price_versions"), 0, "nothing is stored up front");
    let first = store.ledger_record(&entry("claude", Some("claude-sonnet-4-5"), 1_000_000, 100_000), Some(&price("claude-sonnet-4-5", 3.0))).unwrap();
    store.ledger_record(&entry("claude", Some("claude-sonnet-4-5"), 10, 10), Some(&price("claude-sonnet-4-5", 3.0))).unwrap();
    assert_eq!(count(&store, "price_versions"), 1, "unchanged rates reuse the version");
    store.ledger_record(&entry("claude", Some("claude-sonnet-4-5"), 1_000_000, 100_000), Some(&price("claude-sonnet-4-5", 2.0))).unwrap();
    assert_eq!(count(&store, "price_versions"), 2, "changed rates make a new version");
    store.ledger_record(&entry("agy", Some("mystery"), 5, 5), None).unwrap();
    assert_eq!(count(&store, "price_versions"), 2, "an unpriced turn adds none");

    let conn = store.connection().unwrap();
    let earlier: f64 = conn.query_row("SELECT cost_estimated FROM usage_events WHERE id = ?1", [first], |r| r.get(0)).unwrap();
    assert!((earlier - 4.5).abs() < 1e-9, "1M input at $3 plus 100k output at $15, unchanged by the later price: {earlier}");
    let (version, estimate): (Option<i64>, Option<f64>) = conn.query_row("SELECT price_version_id, cost_estimated FROM usage_events WHERE model = 'mystery'", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    assert_eq!((version, estimate), (None, None), "an unknown price is empty, not zero");
}

// [ADR-0084.D4] The dashboard query buckets by day, week (Monday) or month, groups by harness or model, and counts unpriced turns.
#[test]
fn aggregation_buckets_and_groups_the_ledger() {
    let store = store();
    let sonnet = price("claude-sonnet-4-5", 3.0);
    // Midday UTC so the local calendar day is the same in every timezone offset up to 11 hours.
    for (at, harness, model, priced) in [
        ("2026-12-07T12:00:00.000Z", "claude", "claude-sonnet-4-5", true),  // Monday
        ("2026-12-09T12:00:00.000Z", "claude", "claude-sonnet-4-5", true),  // Wednesday, same week
        ("2026-12-09T12:30:00.000Z", "agy", "gemini-4-neon", false),
        ("2026-12-15T12:00:00.000Z", "claude", "claude-sonnet-4-5", true),  // next week
        ("2027-01-02T12:00:00.000Z", "claude", "claude-sonnet-4-5", true),  // next month
    ] {
        store.ledger_record_at(&entry(harness, Some(model), 1000, 100), priced.then_some(&sonnet), Some(at)).unwrap();
    }
    let (from, to) = ("2026-12-01T00:00:00.000Z", "2027-02-01T00:00:00.000Z");
    let days = store.ledger_aggregate(from, to, Bucket::Day, GroupBy::Harness).unwrap();
    assert_eq!(days.iter().map(|r| (r.bucket.as_str(), r.group.as_str(), r.turns)).collect::<Vec<_>>(),
        vec![("2027-01-02", "claude", 1), ("2026-12-15", "claude", 1), ("2026-12-09", "agy", 1), ("2026-12-09", "claude", 1), ("2026-12-07", "claude", 1)]);
    let weeks = store.ledger_aggregate(from, to, Bucket::Week, GroupBy::Harness).unwrap();
    let first_week: Vec<_> = weeks.iter().filter(|r| r.bucket == "2026-12-07").map(|r| (r.group.as_str(), r.turns, r.input, r.unpriced_turns)).collect();
    assert_eq!(first_week, vec![("agy", 1, 1000, 1), ("claude", 2, 2000, 0)]);
    let months = store.ledger_aggregate(from, to, Bucket::Month, GroupBy::Model).unwrap();
    assert_eq!(months.iter().map(|r| (r.bucket.as_str(), r.group.as_str(), r.turns)).collect::<Vec<_>>(),
        vec![("2027-01", "claude-sonnet-4-5", 1), ("2026-12", "claude-sonnet-4-5", 3), ("2026-12", "gemini-4-neon", 1)]);
    let december = months.iter().find(|r| r.bucket == "2026-12" && r.group == "claude-sonnet-4-5").unwrap();
    assert!((december.cost_estimated - 0.0135).abs() < 1e-9, "3 priced turns of 1000 in and 100 out: {}", december.cost_estimated);
    assert_eq!(store.ledger_aggregate("2026-12-08T00:00:00.000Z", "2026-12-10T00:00:00.000Z", Bucket::Day, GroupBy::Harness).unwrap().len(), 2, "the range is respected");
}
