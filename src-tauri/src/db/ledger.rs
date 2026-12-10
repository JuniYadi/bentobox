// @adr ADR-0083.D1
// @adr ADR-0083.D3
// @adr ADR-0083.D4
//! The usage ledger: one `usage_events` row per ACP prompt turn that reported token usage, priced with a
//! `price_versions` row that exists only for models actually used.
use super::Store;
use crate::pricing::ResolvedPrice;
use rusqlite::{OptionalExtension, params};
use serde::Serialize;

/// Token counts as one prompt turn reported them. Input excludes cached tokens (checked on all four harnesses, see
/// docs/research/acp-usage-reporting.md), so each kind is priced at its own rate.
#[derive(Debug, Clone, PartialEq)]
pub struct LedgerEntry {
    pub session_id: Option<i64>,
    pub task_id: Option<i64>,
    pub harness: String,
    pub model: Option<String>,
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
    pub thought: u64,
    pub total: u64,
    pub cost_reported: Option<f64>,
}

impl LedgerEntry {
    /// Output tokens to charge: `output` plus the part of `thought` that the harness's own total counts separately.
    /// Antigravity's total leaves thought tokens inside output; OpenCode's adds them, so the total tells which.
    pub fn billable_output(&self) -> u64 {
        let known = self.input.saturating_add(self.output).saturating_add(self.cache_read).saturating_add(self.cache_write);
        self.output.saturating_add(self.thought.min(self.total.saturating_sub(known)))
    }

    fn cost(&self, rates: &crate::pricing::Rates) -> f64 {
        (self.input as f64 * rates.input + self.billable_output() as f64 * rates.output + self.cache_read as f64 * rates.cache_read + self.cache_write as f64 * rates.cache_write) / 1_000_000.0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Bucket { Day, Week, Month }

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GroupBy { Harness, Model }

impl Bucket {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value { "day" => Ok(Self::Day), "week" => Ok(Self::Week), "month" => Ok(Self::Month), other => Err(format!("unknown bucket: {other}")) }
    }
    /// Local calendar buckets; a week starts on Monday.
    fn sql(self) -> &'static str {
        match self {
            Self::Day => "strftime('%Y-%m-%d', created_at, 'localtime')",
            Self::Week => "date(created_at, 'localtime', 'weekday 0', '-6 days')",
            Self::Month => "strftime('%Y-%m', created_at, 'localtime')",
        }
    }
}

impl GroupBy {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value { "harness" => Ok(Self::Harness), "model" => Ok(Self::Model), other => Err(format!("unknown grouping: {other}")) }
    }
    fn sql(self) -> &'static str {
        match self { Self::Harness => "harness", Self::Model => "COALESCE(model, 'unknown')" }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LedgerRow {
    pub bucket: String,
    pub group: String,
    pub turns: i64,
    pub input: i64,
    pub output: i64,
    pub cache_read: i64,
    pub cache_write: i64,
    pub thought: i64,
    pub cost_reported: f64,
    pub cost_estimated: f64,
    /// Turns that have no estimate because the model's price is unknown.
    pub unpriced_turns: i64,
}

fn signed(value: u64) -> i64 { i64::try_from(value).unwrap_or(i64::MAX) }

impl Store {
    /// Appends a ledger row. The price version is looked up or created in the same transaction as the insert, so the
    /// row and the rates it was priced with are written together or not at all.
    pub fn ledger_record(&self, entry: &LedgerEntry, price: Option<&ResolvedPrice>) -> Result<i64, String> {
        self.ledger_record_at(entry, price, None)
    }

    pub(crate) fn ledger_record_at(&self, entry: &LedgerEntry, price: Option<&ResolvedPrice>, created_at: Option<&str>) -> Result<i64, String> {
        let mut conn = self.connection()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let (version, estimated) = match price {
            Some(price) => (Some(price_version(&tx, price)?), Some(entry.cost(&price.rates))),
            None => (None, None),
        };
        tx.execute(
            "INSERT INTO usage_events (created_at, session_id, task_id, harness, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, thought_tokens, total_tokens, billable_output_tokens, price_version_id, cost_estimated, cost_reported)
             VALUES (COALESCE(?1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            params![created_at, entry.session_id, entry.task_id, entry.harness, entry.model, signed(entry.input), signed(entry.output), signed(entry.cache_read), signed(entry.cache_write), signed(entry.thought), signed(entry.total), signed(entry.billable_output()), version, estimated, entry.cost_reported],
        ).map_err(|e| e.to_string())?;
        let id = tx.last_insert_rowid();
        tx.commit().map_err(|e| e.to_string())?;
        Ok(id)
    }

    /// Totals per bucket and group between `from` (inclusive) and `to` (exclusive), both UTC ISO timestamps.
    pub fn ledger_aggregate(&self, from: &str, to: &str, bucket: Bucket, group: GroupBy) -> Result<Vec<LedgerRow>, String> {
        let conn = self.connection()?;
        let sql = format!(
            "SELECT {bucket} AS bucket, {group} AS grp, COUNT(*), SUM(input_tokens), SUM(output_tokens), SUM(cache_read_tokens), SUM(cache_write_tokens), SUM(thought_tokens),
                    COALESCE(SUM(cost_reported), 0.0), COALESCE(SUM(cost_estimated), 0.0), SUM(CASE WHEN price_version_id IS NULL THEN 1 ELSE 0 END)
             FROM usage_events WHERE created_at >= ?1 AND created_at < ?2 GROUP BY bucket, grp ORDER BY bucket DESC, grp",
            bucket = bucket.sql(), group = group.sql()
        );
        let mut statement = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let rows = statement.query_map(params![from, to], |row| Ok(LedgerRow {
            bucket: row.get(0)?, group: row.get(1)?, turns: row.get(2)?, input: row.get(3)?, output: row.get(4)?, cache_read: row.get(5)?, cache_write: row.get(6)?, thought: row.get(7)?,
            cost_reported: row.get(8)?, cost_estimated: row.get(9)?, unpriced_turns: row.get(10)?,
        })).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    /// The agent's cumulative USD cost for this session (latest context snapshot) and how much of it earlier ledger rows already carry.
    pub fn session_reported_cost(&self, session_id: i64) -> Result<(Option<f64>, f64), String> {
        let conn = self.connection()?;
        let latest: Option<f64> = conn.query_row(
            "SELECT json_extract(payload, '$.cost.amount') FROM events WHERE session_id = ?1 AND kind = 'acp_usage_snapshot' AND json_valid(payload) AND json_extract(payload, '$.cost.currency') = 'USD' AND json_extract(payload, '$.cost.amount') IS NOT NULL ORDER BY id DESC LIMIT 1",
            [session_id], |row| row.get(0),
        ).optional().map_err(|e| e.to_string())?;
        let recorded: f64 = conn.query_row("SELECT COALESCE(SUM(cost_reported), 0.0) FROM usage_events WHERE session_id = ?1", [session_id], |row| row.get(0)).map_err(|e| e.to_string())?;
        Ok((latest, recorded))
    }

    /// The model id the agent last named in a context snapshot of this session (Claude reports its real model there while
    /// its session model is an alias such as `sonnet`).
    pub fn latest_model_hint(&self, session_id: i64) -> Result<Option<String>, String> {
        let conn = self.connection()?;
        conn.query_row(
            "SELECT json_extract(payload, '$.model') FROM events WHERE session_id = ?1 AND kind = 'acp_usage_snapshot' AND json_valid(payload) AND json_extract(payload, '$.model') IS NOT NULL ORDER BY id DESC LIMIT 1",
            [session_id], |row| row.get(0),
        ).optional().map_err(|e| e.to_string())
    }
}

/// The latest version of this model's price when its rates are unchanged, otherwise a new version.
fn price_version(tx: &rusqlite::Transaction<'_>, price: &ResolvedPrice) -> Result<i64, String> {
    let rates = &price.rates;
    let latest: Option<(i64, f64, f64, f64, f64)> = tx.query_row(
        "SELECT id, rate_input, rate_output, rate_cache_read, rate_cache_write FROM price_versions WHERE provider = ?1 AND model_id = ?2 ORDER BY id DESC LIMIT 1",
        params![price.provider, price.model_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
    ).optional().map_err(|e| e.to_string())?;
    if let Some((id, input, output, cache_read, cache_write)) = latest {
        if input == rates.input && output == rates.output && cache_read == rates.cache_read && cache_write == rates.cache_write { return Ok(id); }
    }
    tx.execute(
        "INSERT INTO price_versions (provider, model_id, canonical_id, rate_input, rate_output, rate_cache_read, rate_cache_write, context_limit, source_sha256, fetched_at_ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![price.provider, price.model_id, price.canonical_id, rates.input, rates.output, rates.cache_read, rates.cache_write, rates.context.map(signed), price.source_sha256, price.fetched_at_ms],
    ).map_err(|e| e.to_string())?;
    Ok(tx.last_insert_rowid())
}

#[cfg(test)]
#[path = "ledger_test.rs"]
mod tests;
