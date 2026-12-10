import { invoke } from "@tauri-apps/api/core";

/** @adr ADR-0002.D1 */
export interface ReportedCost {
  amount: number;
  currency: string;
}

/** @adr ADR-0002.D1 */
export interface UsageAmounts {
  report_id: string;
  source: string;
  timestamp: string;
  units: "tokens";
  support_status: "reported";
  provenance: string;
  input_tokens: number;
  output_tokens: number;
  cost: ReportedCost | null;
}

/** @adr ADR-0002.D1 */
export interface UsageTotals {
  input_tokens: number;
  output_tokens: number;
  tokens_reported?: boolean;
  costs: Record<string, number>;
}

/** @adr ADR-0002.D1 */
export interface ContextUsage {
  used: number;
  size: number;
  plan_task_id: string | null;
}

/** @adr ADR-0002.D1 */
export interface SessionUsage {
  session_id: number;
  context?: ContextUsage | null;
  total: UsageTotals;
  tasks: Record<number, UsageTotals>;
  tasks_by_plan_id?: Record<string, UsageTotals>;
  tasksByPlanId?: Record<string, UsageTotals>;
  skipped_events: number;
  reported_events: number;
}

/** @adr ADR-0002.D1 */
export type QuotaValue =
  | { status: "available"; value: number }
  | { status: "unavailable"; reason: string }
  | { status: "unknown"; reason: string };

/** @adr ADR-0002.D1 */
export interface AccountQuota {
  harness_id: string;
  limit: QuotaValue;
  remaining: QuotaValue;
}

/** @adr ADR-0002.D1 */
export function recordSessionUsage(sessionId: number, taskId: number | null, usage: UsageAmounts): Promise<number> {
  return invoke<number>("record_session_usage", { sessionId, taskId, usage });
}

/** @adr ADR-0002.D1 */
export function getSessionUsage(sessionId: number): Promise<SessionUsage> {
  return invoke<SessionUsage>("get_session_usage", { sessionId });
}

/** @adr ADR-0002.D1 */
export function getAccountQuota(harnessId: string): Promise<AccountQuota> {
  return invoke<AccountQuota>("get_account_quota", { harnessId });
}

/** @adr ADR-0084.D2 */
export interface PricingStatus {
  state: "fresh" | "stale" | "refreshing" | "failed";
  source: "bundled" | "downloaded";
  fetched_at_ms: number | null;
  models: number;
  sha256: string;
  auto_refresh: boolean;
  last_error: string | null;
  retry_at_ms: number | null;
}

/** @adr ADR-0084.D2 */
export function getPricingStatus(): Promise<PricingStatus> {
  return invoke<PricingStatus>("pricing_status");
}

/** @adr ADR-0084.D2 */
export function refreshPricing(): Promise<PricingStatus> {
  return invoke<PricingStatus>("pricing_refresh");
}

/** @adr ADR-0084.D4 */
export type LedgerBucket = "day" | "week" | "month";
/** @adr ADR-0084.D4 */
export type LedgerGroup = "harness" | "model";

/** @adr ADR-0084.D4 */
export interface LedgerRow {
  bucket: string;
  group: string;
  turns: number;
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  thought: number;
  cost_reported: number;
  cost_estimated: number;
  unpriced_turns: number;
}

/** @adr ADR-0084.D4 */
export function getUsageLedger(from: string, to: string, bucket: LedgerBucket, groupBy: LedgerGroup): Promise<LedgerRow[]> {
  return invoke<LedgerRow[]>("get_usage_ledger", { from, to, bucket, groupBy });
}
