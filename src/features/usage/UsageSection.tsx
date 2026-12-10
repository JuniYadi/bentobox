import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import { Switch } from "../../components/ui/switch";
import { settingsSet } from "../settings/api";
import { getPricingStatus, getUsageLedger, refreshPricing, type LedgerBucket, type LedgerGroup, type LedgerRow, type PricingStatus } from "./api";
import { RANGES, describePricing, formatEstimate, formatTokens, formatUsd, rangeBounds, totals } from "./dashboard";

const BUCKETS: Array<{ id: LedgerBucket; label: string }> = [{ id: "day", label: "Daily" }, { id: "week", label: "Weekly" }, { id: "month", label: "Monthly" }];

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Model prices from models.dev: where they come from, how old they are, and a manual refresh. @adr ADR-0083.D2 */
function PricingCard() {
  const [status, setStatus] = useState<PricingStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    getPricingStatus().then((next) => { if (active) setStatus(next); }).catch((cause) => { if (active) setError(message(cause)); });
    return () => { active = false; };
  }, []);

  async function refresh() {
    setBusy(true);
    try { setStatus(await refreshPricing()); setError(null); }
    catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }

  async function saveAuto(value: boolean) {
    try { await settingsSet("pricing.auto_refresh", value); setStatus((current) => (current ? { ...current, auto_refresh: value } : current)); setError(null); }
    catch (cause) { setError(message(cause)); }
  }

  return (
    <section aria-label="Model prices" className="mb-8">
      <h2 className="mb-2 font-medium">Model prices</h2>
      <p className="mb-4 text-sm text-muted-foreground">Cost estimates use the public price list from models.dev. The list is kept on this device and refreshed at most once a day; no usage data is sent when it is fetched.</p>
      <Card className="shadow-none">
        <CardContent className="space-y-3">
          {status ? (
            <>
              <p>{describePricing(status)}</p>
              <p className="text-xs text-muted-foreground">{status.models.toLocaleString("en-US")} models</p>
              {status.state === "failed" && <p role="alert" className="text-sm text-destructive">The last refresh failed: {status.last_error ?? "unknown error"}. Using the previous prices.{status.retry_at_ms ? ` Next automatic try: ${new Date(status.retry_at_ms).toLocaleString()}.` : ""}</p>}
              <label className="flex items-center justify-between gap-4 text-sm">Refresh prices automatically
                <Switch aria-label="Refresh prices automatically" checked={status.auto_refresh} onCheckedChange={(value) => void saveAuto(value)} />
              </label>
            </>
          ) : <p className="text-sm text-muted-foreground">{error ? "Price status is unavailable." : "Loading price status…"}</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button variant="outline" size="sm" disabled={busy || status?.state === "refreshing"} onClick={() => void refresh()}>{busy ? "Refreshing…" : "Refresh now"}</Button>
        </CardContent>
      </Card>
    </section>
  );
}

/** Tokens and cost per day, week or month, by harness or model, read from the local ledger. @adr ADR-0083.D4 */
function Dashboard() {
  const [days, setDays] = useState<number>(30);
  const [bucket, setBucket] = useState<LedgerBucket>("day");
  const [group, setGroup] = useState<LedgerGroup>("harness");
  const [rows, setRows] = useState<LedgerRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const { from, to } = rangeBounds(days);
    setRows(null);
    getUsageLedger(from, to, bucket, group).then((next) => { if (active) { setRows(next); setError(null); } }).catch((cause) => { if (active) setError(message(cause)); });
    return () => { active = false; };
  }, [days, bucket, group]);

  const sum = rows ? totals(rows) : null;

  return (
    <section aria-label="Usage dashboard">
      <h2 className="mb-2 font-medium">Usage</h2>
      <p className="mb-4 text-sm text-muted-foreground">Recorded on this device for every agent turn that reports token usage. Estimated cost is tokens times the models.dev price when the turn ran; “—” means the model has no known price. Reported cost is what the agent itself says it spent. Neither is your account quota.</p>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <select aria-label="Range" className="h-8 rounded-md border bg-background px-2" value={days} onChange={(event) => setDays(Number(event.target.value))}>
          {RANGES.map((range) => <option key={range.days} value={range.days}>{range.label}</option>)}
        </select>
        <div role="group" aria-label="Period" className="flex gap-1">
          {BUCKETS.map((item) => <Button key={item.id} size="sm" variant={bucket === item.id ? "secondary" : "ghost"} aria-pressed={bucket === item.id} onClick={() => setBucket(item.id)}>{item.label}</Button>)}
        </div>
        <div role="group" aria-label="Group by" className="flex gap-1">
          {(["harness", "model"] as const).map((item) => <Button key={item} size="sm" variant={group === item ? "secondary" : "ghost"} aria-pressed={group === item} onClick={() => setGroup(item)}>{item === "harness" ? "By harness" : "By model"}</Button>)}
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">Could not load usage: {error}</p>}
      {!error && rows === null && <p className="text-sm text-muted-foreground">Loading usage…</p>}
      {rows !== null && rows.length === 0 && <p className="text-sm text-muted-foreground">No usage recorded in this range yet.</p>}
      {rows !== null && rows.length > 0 && sum && (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="p-2 font-medium">Period</th><th className="p-2 font-medium">{group === "harness" ? "Harness" : "Model"}</th>
                <th className="p-2 text-right font-medium">Turns</th><th className="p-2 text-right font-medium">Input</th><th className="p-2 text-right font-medium">Output</th>
                <th className="p-2 text-right font-medium">Cache read</th><th className="p-2 text-right font-medium">Cache write</th>
                <th className="p-2 text-right font-medium">Reported</th><th className="p-2 text-right font-medium">Estimated</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.bucket}|${row.group}`} className="border-t">
                  <td className="p-2 tabular-nums">{row.bucket}</td><td className="p-2">{row.group}</td>
                  <td className="p-2 text-right tabular-nums">{formatTokens(row.turns)}</td><td className="p-2 text-right tabular-nums">{formatTokens(row.input)}</td><td className="p-2 text-right tabular-nums">{formatTokens(row.output)}</td>
                  <td className="p-2 text-right tabular-nums">{formatTokens(row.cache_read)}</td><td className="p-2 text-right tabular-nums">{formatTokens(row.cache_write)}</td>
                  <td className="p-2 text-right tabular-nums">{row.cost_reported > 0 ? formatUsd(row.cost_reported) : "—"}</td>
                  <td className="p-2 text-right tabular-nums" title={row.unpriced_turns > 0 && row.unpriced_turns < row.turns ? `${row.unpriced_turns} of ${row.turns} turns have no known price` : undefined}>{formatEstimate(row)}{row.unpriced_turns > 0 && row.unpriced_turns < row.turns ? "*" : ""}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t bg-muted/40 font-medium">
                <td className="p-2" colSpan={2}>Total</td>
                <td className="p-2 text-right tabular-nums">{formatTokens(sum.turns)}</td><td className="p-2 text-right tabular-nums">{formatTokens(sum.input)}</td><td className="p-2 text-right tabular-nums">{formatTokens(sum.output)}</td>
                <td className="p-2 text-right tabular-nums">{formatTokens(sum.cache_read)}</td><td className="p-2 text-right tabular-nums">{formatTokens(sum.cache_write)}</td>
                <td className="p-2 text-right tabular-nums">{sum.cost_reported > 0 ? formatUsd(sum.cost_reported) : "—"}</td>
                <td className="p-2 text-right tabular-nums">{formatEstimate(sum)}{sum.unpriced_turns > 0 && sum.unpriced_turns < sum.turns ? "*" : ""}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {rows !== null && sum && sum.unpriced_turns > 0 && sum.unpriced_turns < sum.turns && <p className="mt-2 text-xs text-muted-foreground">* Some turns have no known price and are not in this estimate.</p>}
    </section>
  );
}

/** @adr ADR-0083.D2 */
/** @adr ADR-0083.D4 */
export function UsageSection() {
  return (
    <>
      <PricingCard />
      <Dashboard />
    </>
  );
}
