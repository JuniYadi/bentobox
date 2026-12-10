import type { LedgerRow } from "./api";

/** @adr ADR-0084.D4 */
export const RANGES = [{ label: "Last 7 days", days: 7 }, { label: "Last 30 days", days: 30 }, { label: "Last 90 days", days: 90 }] as const;

/** The UTC bounds of a range ending today: from local midnight `days - 1` days ago to local midnight tomorrow (exclusive). @adr ADR-0084.D4 */
export function rangeBounds(days: number, now = new Date()): { from: string; to: string } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return { from: start.toISOString(), to: end.toISOString() };
}

/** @adr ADR-0084.D4 */
export function formatTokens(count: number): string {
  return count.toLocaleString("en-US");
}

/** Dollars with enough decimals to show small amounts; sub-cent values are not rounded to zero. @adr ADR-0084.D4 */
export function formatUsd(amount: number): string {
  if (amount === 0) return "$0.00";
  if (amount < 0.0001) return "<$0.0001";
  return amount >= 1 ? `$${amount.toFixed(2)}` : `$${amount.toFixed(4).replace(/0+$/, "").replace(/\.$/, "")}`;
}

/** The estimate of a row, or an em dash when none of its turns could be priced. @adr ADR-0084.D4 */
export function formatEstimate(row: Pick<LedgerRow, "turns" | "unpriced_turns" | "cost_estimated">): string {
  if (row.turns > 0 && row.unpriced_turns === row.turns) return "—";
  return formatUsd(row.cost_estimated);
}

/** @adr ADR-0084.D4 */
export function totals(rows: LedgerRow[]): LedgerRow {
  const sum = (pick: (row: LedgerRow) => number) => rows.reduce((total, row) => total + pick(row), 0);
  return {
    bucket: "", group: "Total", turns: sum((r) => r.turns), input: sum((r) => r.input), output: sum((r) => r.output),
    cache_read: sum((r) => r.cache_read), cache_write: sum((r) => r.cache_write), thought: sum((r) => r.thought),
    cost_reported: sum((r) => r.cost_reported), cost_estimated: sum((r) => r.cost_estimated), unpriced_turns: sum((r) => r.unpriced_turns),
  };
}

/** @adr ADR-0084.D2 */
export function describePricing(status: { state: string; source: string; fetched_at_ms: number | null }): string {
  if (status.state === "refreshing") return "Refreshing prices…";
  const when = status.fetched_at_ms === null ? "date unknown" : new Date(status.fetched_at_ms).toLocaleString();
  const source = status.source === "bundled" ? "Built-in snapshot" : "Downloaded";
  return `${source} · ${when}${status.state === "stale" ? " · older than 24 hours" : ""}`;
}
