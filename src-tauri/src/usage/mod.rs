// @adr ADR-0002.D1
// @adr ADR-0084.D1
// @adr ADR-0084.D4
use crate::{agent::CapabilityRegistry, db::Store};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use tauri::{AppHandle, Manager};

const USAGE_EVENT: &str = "session_usage";
const PAGE_SIZE: u32 = 500;

/// An observed incremental usage measurement, not a provider allowance.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UsageAmounts {
    pub report_id: String,
    pub source: String,
    pub timestamp: String,
    pub units: String,
    pub support_status: String,
    pub provenance: String,
    pub input_tokens: u64,
    pub output_tokens: u64,
    /// Cost reported by the agent, in the stated currency; absent when not reported.
    pub cost: Option<ReportedCost>,
}

impl UsageAmounts {
    fn validate(&self) -> Result<(), String> {
        if self.report_id.trim().is_empty() || self.source.trim().is_empty()
            || self.timestamp.trim().is_empty() || self.provenance.trim().is_empty()
            || self.units != "tokens" || self.support_status != "reported" {
            return Err("usage requires a report ID, source, timestamp, provenance, token units and reported support status".into());
        }
        if let Some(cost) = &self.cost {
            if !cost.amount.is_finite() || cost.amount < 0.0 || cost.currency.trim().is_empty() {
                return Err("reported cost must be finite, nonnegative, and have a currency".into());
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReportedCost {
    pub amount: f64,
    pub currency: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct UsageTotals {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub tokens_reported: bool,
    /// Costs are grouped by currency and only include explicitly reported values.
    pub costs: BTreeMap<String, f64>,
}

impl UsageTotals {
    fn empty() -> Self {
        Self { input_tokens: 0, output_tokens: 0, tokens_reported: false, costs: BTreeMap::new() }
    }

    fn add(&mut self, usage: &UsageAmounts) -> Result<(), String> {
        self.tokens_reported = true;
        self.input_tokens = self.input_tokens.checked_add(usage.input_tokens).ok_or("input token total overflow")?;
        self.output_tokens = self.output_tokens.checked_add(usage.output_tokens).ok_or("output token total overflow")?;
        if let Some(cost) = &usage.cost {
            let total = self.costs.entry(cost.currency.clone()).or_default();
            *total += cost.amount;
            if !total.is_finite() { return Err("cost total overflow".into()); }
        }
        Ok(())
    }
}

/// Latest reported ACP context window, not an incremental token total.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ContextUsage {
    pub used: u64,
    pub size: u64,
    pub plan_task_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SessionUsage {
    pub session_id: i64,
    pub context: Option<ContextUsage>,
    pub total: UsageTotals,
    pub tasks: BTreeMap<i64, UsageTotals>,
    pub tasks_by_plan_id: BTreeMap<String, UsageTotals>,
    pub skipped_events: u64,
    pub reported_events: u64,
}

/// Provider-reported quota values are independent of locally observed usage.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum QuotaValue {
    Available { value: f64 },
    Unavailable { reason: String },
    Unknown { reason: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AccountQuota {
    pub harness_id: String,
    pub limit: QuotaValue,
    pub remaining: QuotaValue,
}

pub(crate) fn record(store: &Store, session_id: i64, task_id: Option<i64>, usage: UsageAmounts, plan_task_id: Option<String>) -> Result<i64, String> {
    usage.validate()?;
    let mut payload = serde_json::to_value(usage).map_err(|e| e.to_string())?;
    if let Some(plan_id) = plan_task_id {
        if let Some(obj) = payload.as_object_mut() {
            obj.insert("task".into(), serde_json::json!(plan_id));
            obj.insert("plan_task_id".into(), serde_json::json!(plan_id));
        }
    }
    store.append_event(session_id, task_id, USAGE_EVENT, payload)
}

pub(crate) fn aggregate(store: &Store, session_id: i64) -> Result<SessionUsage, String> {
    let mut result = SessionUsage { session_id, context: None, total: UsageTotals::empty(), tasks: BTreeMap::new(), tasks_by_plan_id: BTreeMap::new(), skipped_events: 0, reported_events: 0 };
    let mut after_id = 0;
    let mut report_ids = HashSet::new();
    let mut acp_task_snapshots: BTreeMap<Option<String>, Option<ReportedCost>> = BTreeMap::new();

    loop {
        let events = store.events(session_id, after_id, PAGE_SIZE)?;
        if events.is_empty() { break; }
        let count = events.len();
        for event in events {
            after_id = event.id;
            if event.kind == "acp_usage_snapshot" {
                let key = event.payload.get("plan_task_id").and_then(|v| v.as_str()).map(str::to_owned);
                // Context windows belong to individual ACP sessions; never sum them.
                // An incomplete latest snapshot must not leave a stale value visible.
                result.context = event.payload.get("used").and_then(|v| v.as_u64()).zip(event.payload.get("size").and_then(|v| v.as_u64()))
                    .map(|(used, size)| ContextUsage { used, size, plan_task_id: key.clone() });
                let cost = match event.payload.get("cost") {
                    None | Some(serde_json::Value::Null) => None,
                    Some(value) => match serde_json::from_value::<ReportedCost>(value.clone()) {
                        Ok(cost) if cost.amount.is_finite() && cost.amount >= 0.0 && !cost.currency.trim().is_empty() => Some(cost),
                        _ => { result.skipped_events += 1; continue; }
                    },
                };
                let snapshot = acp_task_snapshots.entry(key).or_insert(None);
                // A snapshot without a cost leaves the last known cost unchanged.
                if cost.is_some() { *snapshot = cost; }
                result.reported_events += 1;
                continue;
            }
            if event.kind != USAGE_EVENT { continue; }
            let usage: UsageAmounts = match serde_json::from_value(event.payload.clone()) {
                Ok(usage) => usage,
                Err(_) => { result.skipped_events += 1; continue; }
            };
            if usage.validate().is_err() {
                result.skipped_events += 1;
                continue;
            }
            if report_ids.contains(&usage.report_id) { continue; }
            report_ids.insert(usage.report_id.clone());
            result.reported_events += 1;

            let plan_task = event.payload.get("task").or_else(|| event.payload.get("plan_task_id")).and_then(|v| v.as_str());
            if usage.provenance == "acp_usage_update" {
                let snapshot = acp_task_snapshots.entry(plan_task.map(str::to_owned)).or_insert(None);
                if usage.cost.is_some() { *snapshot = usage.cost; }
            } else {
                result.total.add(&usage)?;
                if let Some(task_id) = event.task_id {
                    result.tasks.entry(task_id).or_insert_with(UsageTotals::empty).add(&usage)?;
                }
                if let Some(plan_id) = plan_task {
                    result.tasks_by_plan_id.entry(plan_id.to_string()).or_insert_with(UsageTotals::empty).add(&usage)?;
                }
            }
        }
        if count < PAGE_SIZE as usize { break; }
    }

    for (key, cost) in acp_task_snapshots {
        if let Some(plan_id) = &key { result.tasks_by_plan_id.entry(plan_id.clone()).or_insert_with(UsageTotals::empty); }
        if let Some(cost) = cost {
            *result.total.costs.entry(cost.currency.clone()).or_default() += cost.amount;
            if let Some(plan_id) = key {
                *result.tasks_by_plan_id.entry(plan_id).or_insert_with(UsageTotals::empty).costs.entry(cost.currency).or_default() += cost.amount;
            }
        }
    }

    Ok(result)
}

fn quota(harness_id: String) -> Result<AccountQuota, String> {
    if CapabilityRegistry::get(&harness_id).is_none() {
        return Err(format!("unknown harness: {harness_id}"));
    }
    let unavailable = || QuotaValue::Unavailable { reason: "No authoritative provider quota connector is configured".into() };
    Ok(AccountQuota { harness_id, limit: unavailable(), remaining: unavailable() })
}

#[tauri::command]
pub async fn record_session_usage(app: AppHandle, session_id: i64, task_id: Option<i64>, usage: UsageAmounts) -> Result<i64, String> {
    tauri::async_runtime::spawn_blocking(move || record(&app.state::<Store>(), session_id, task_id, usage, None)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_session_usage(app: AppHandle, session_id: i64) -> Result<SessionUsage, String> {
    tauri::async_runtime::spawn_blocking(move || aggregate(&app.state::<Store>(), session_id)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_account_quota(harness_id: String) -> Result<AccountQuota, String> {
    quota(harness_id)
}

/// Token counts from one `session/prompt` result.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct TurnUsage { pub input: u64, pub output: u64, pub cache_read: u64, pub cache_write: u64, pub thought: u64, pub total: u64 }

/// The counts a prompt result carries; `None` when the agent sent no `usage`, which writes nothing.
pub(crate) fn turn_usage(usage: Option<&agent_client_protocol::v1::schema::Usage>) -> Option<TurnUsage> {
    usage.map(|u| TurnUsage { input: u.input_tokens, output: u.output_tokens, cache_read: u.cached_read_tokens.unwrap_or(0), cache_write: u.cached_write_tokens.unwrap_or(0), thought: u.thought_tokens.unwrap_or(0), total: u.total_tokens })
}

/// Appends the turn to the usage ledger, priced from the models.dev cache when the model is known. A turn that cannot be
/// priced is still recorded, with no estimate. `index` is `None` when no price data could be loaded at all.
pub(crate) fn record_turn(store: &Store, index: Option<&crate::pricing::PriceIndex>, session_id: i64, harness: &str, model: Option<String>, usage: TurnUsage) -> Result<i64, String> {
    // The agent's cost is cumulative per session; this turn carries what is new since the last ledger row.
    let reported = store.session_reported_cost(session_id).ok().and_then(|(latest, recorded)| latest.map(|total| (total - recorded).max(0.0)));
    let price = match (index, model.as_deref()) { (Some(index), Some(model)) => index.resolve(harness, model), _ => None };
    let entry = crate::db::LedgerEntry {
        session_id: Some(session_id), task_id: None, harness: harness.to_owned(), model,
        input: usage.input, output: usage.output, cache_read: usage.cache_read, cache_write: usage.cache_write, thought: usage.thought, total: usage.total,
        cost_reported: reported.filter(|cost| *cost > 0.0),
    };
    store.ledger_record(&entry, price.as_ref())
}

#[tauri::command]
pub async fn get_usage_ledger(app: AppHandle, from: String, to: String, bucket: String, group_by: String) -> Result<Vec<crate::db::LedgerRow>, String> {
    let (bucket, group) = (crate::db::Bucket::parse(&bucket)?, crate::db::GroupBy::parse(&group_by)?);
    tauri::async_runtime::spawn_blocking(move || app.state::<Store>().ledger_aggregate(&from, &to, bucket, group)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "usage_test.rs"]
mod tests;
