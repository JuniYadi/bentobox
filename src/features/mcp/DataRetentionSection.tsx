import { useCallback, useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import {
  mcpAuditCountToPrune,
  mcpAuditPrune,
  mcpAuditQuery,
  mcpAuditStats,
  type AuditFilter,
  type AuditRow,
  type AuditStats,
} from "../mcp/api";
import { settingsGet, settingsSet } from "../settings/api";

/** @adr ADR-0085.D7 */
export interface DataRetentionSectionProps {
  loadStats?: () => Promise<AuditStats>;
  queryAudit?: (filter?: AuditFilter) => Promise<AuditRow[]>;
  countToPrune?: (retentionDays: number | null) => Promise<number>;
  pruneAudit?: (retentionDays: number | null) => Promise<number>;
  getSetting?: (key: string) => Promise<string | boolean | null>;
  setSetting?: (key: string, value: string | boolean) => Promise<void>;
}

const RETENTION_KEY = "mcp.audit_retention_days";

/** @adr ADR-0085.D7 */
export function DataRetentionSection({
  loadStats = mcpAuditStats,
  queryAudit = mcpAuditQuery,
  countToPrune = mcpAuditCountToPrune,
  pruneAudit = mcpAuditPrune,
  getSetting = settingsGet,
  setSetting = settingsSet,
}: DataRetentionSectionProps) {
  const [stats, setStats] = useState<AuditStats | null>(null);
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [retention, setRetention] = useState("90");
  const [eventFilter, setEventFilter] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [sessionFilter, setSessionFilter] = useState("");
  const [confirmCleanCount, setConfirmCleanCount] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const parsedDays = retention === "never" ? null : Number(retention) || 90;

  const refresh = useCallback(async () => {
    try {
      const filter: AuditFilter = {
        event: eventFilter || null,
        project_id: projectFilter ? Number(projectFilter) : null,
        session_id: sessionFilter ? Number(sessionFilter) : null,
        limit: 100,
      };
      const [s, r, saved] = await Promise.all([
        loadStats(),
        queryAudit(filter),
        getSetting(RETENTION_KEY),
      ]);
      setStats(s);
      setRows(r);
      if (typeof saved === "string" && saved.trim()) {
        setRetention(saved.trim().toLowerCase());
      }
      setError(null);
    } catch (cause) {
      setError(String(cause));
    }
  }, [loadStats, queryAudit, getSetting, eventFilter, projectFilter, sessionFilter]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleRetentionChange = async (value: string) => {
    setRetention(value);
    setConfirmCleanCount(null);
    try {
      await setSetting(RETENTION_KEY, value);
    } catch (cause) {
      setError(String(cause));
    }
  };

  const handlePrepareClean = async () => {
    try {
      const count = await countToPrune(parsedDays);
      setConfirmCleanCount(count);
    } catch (cause) {
      setError(String(cause));
    }
  };

  const handleConfirmClean = async () => {
    try {
      const deleted = await pruneAudit(parsedDays);
      setConfirmCleanCount(null);
      setStatusMessage(`Cleaned ${deleted} audit row(s).`);
      await refresh();
    } catch (cause) {
      setError(String(cause));
    }
  };

  return (
    <div className="space-y-4">
      {stats?.was_reset_from_corruption && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
          The MCP audit database was corrupt and has been reset. The previous file was preserved with a `.corrupt-` suffix.
        </div>
      )}
      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
          {error}
        </div>
      )}
      {statusMessage && (
        <p className="text-xs text-muted-foreground">{statusMessage}</p>
      )}

      <Card>
        <CardContent className="space-y-3 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium text-foreground">MCP Audit Retention</p>
              <p className="text-xs text-muted-foreground">
                {stats ? `${stats.row_count} rows (${stats.db_size_bytes} bytes) — ${stats.db_path}` : "Loading..."}
              </p>
              <p className="text-xs text-muted-foreground">
                Capped at the newest 10,000 rows. Tool arguments, results, and secret values are never recorded.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={retention}
                onChange={(e) => void handleRetentionChange(e.target.value)}
                aria-label="MCP audit retention"
                className="h-8 rounded-md border border-border bg-background px-2 text-sm"
              >
                <option value="30">30 days</option>
                <option value="90">90 days (default)</option>
                <option value="365">365 days</option>
                <option value="never">Never</option>
              </select>
              <Button size="sm" variant="outline" onClick={() => void handlePrepareClean()}>
                Clean now
              </Button>
            </div>
          </div>

          {confirmCleanCount !== null && (
            <div className="flex items-center justify-between rounded border border-border bg-muted/40 px-3 py-2 text-xs">
              <span>This will delete {confirmCleanCount} audit row(s). Continue?</span>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setConfirmCleanCount(null)}>Cancel</Button>
                <Button size="sm" onClick={() => void handleConfirmClean()}>Confirm clean</Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">MCP Audit History</h3>
          <div className="flex items-center gap-2">
            <select
              value={eventFilter}
              onChange={(e) => setEventFilter(e.target.value)}
              aria-label="Filter by event"
              className="h-7 rounded border border-border bg-background px-2 text-xs"
            >
              <option value="">All events</option>
              <option value="installed">installed</option>
              <option value="approved">approved</option>
              <option value="attached">attached</option>
              <option value="skipped">skipped</option>
              <option value="tool_changed">tool_changed</option>
              <option value="disabled">disabled</option>
              <option value="tool_called">tool_called</option>
            </select>
            <input
              type="text"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              placeholder="Project ID"
              className="h-7 w-24 rounded border border-border bg-background px-2 text-xs"
            />
            <input
              type="text"
              value={sessionFilter}
              onChange={(e) => setSessionFilter(e.target.value)}
              placeholder="Session ID"
              className="h-7 w-24 rounded border border-border bg-background px-2 text-xs"
            />
          </div>
        </div>

        {rows.length === 0 ? (
          <p className="text-xs text-muted-foreground">No MCP audit events recorded yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-2.5 py-1.5">Time</th>
                  <th className="px-2.5 py-1.5">Event</th>
                  <th className="px-2.5 py-1.5">Server</th>
                  <th className="px-2.5 py-1.5">Harness</th>
                  <th className="px-2.5 py-1.5">Session</th>
                  <th className="px-2.5 py-1.5">Version / Hash</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b border-border/60 last:border-0">
                    <td className="px-2.5 py-1.5 font-mono text-muted-foreground">{row.created_at}</td>
                    <td className="px-2.5 py-1.5 font-medium text-foreground">{row.event}</td>
                    <td className="px-2.5 py-1.5 text-foreground">{row.server_name}</td>
                    <td className="px-2.5 py-1.5 text-muted-foreground">{row.harness || "-"}</td>
                    <td className="px-2.5 py-1.5 font-mono text-muted-foreground">{row.session_id ?? "-"}</td>
                    <td className="px-2.5 py-1.5 font-mono text-muted-foreground">{row.version_or_hash || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
