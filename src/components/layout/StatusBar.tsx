import { useEffect, useState } from "react";
import { getAuthStatus, type AuthStatus } from "../../features/auth/api";
import { agentListModels, listDetectedHarnesses, type DetectedHarness } from "../../features/agent/api";
import { checkGitHubStatus, type GhStatus } from "../../features/github/api";
import { getAccountQuota, getSessionUsage, type AccountQuota, type SessionUsage } from "../../features/usage/api";
import { onRunnerEvent } from "../../features/runner/api";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip";

/** @adr ADR-0016.D2 */
export interface StatusBarProps {
  selectedSessionId?: number | null;
}

type HarnessState = { harness: DetectedHarness; auth: AuthStatus | null; reason: string };
type QuotaState = { harnessId: string; quota: AccountQuota | null; reason: string };

type Tone = "success" | "warning" | "muted";
const TONE_CLASS: Record<Tone, string> = { success: "bg-success", warning: "bg-warning", muted: "bg-muted-foreground" };

/** @adr ADR-0051.D1 */
export function StatusItem({ tone, name, status, detail }: { tone: Tone; name: string; status: string; detail?: string }) {
  return <Tooltip><TooltipTrigger asChild><span tabIndex={0} role="img" aria-label={`${name}: ${status}`} className="flex shrink-0 items-center gap-1.5"><span aria-hidden="true" className={`size-1.5 rounded-full ${TONE_CLASS[tone]}`} /><span aria-hidden="true">{name}</span></span></TooltipTrigger><TooltipContent><div className="font-medium">{name} · {status}</div>{detail && detail !== status ? <div className="opacity-80">{detail}</div> : null}</TooltipContent></Tooltip>;
}

/** @adr ADR-0016.D2 */
export function QuotaIndicators({ states }: { states: QuotaState[] }) {
  if (states.length === 0) return <StatusItem tone="muted" name="quota" status="unavailable" detail="No harness quota available" />;

  const describe = (state: QuotaState): { tone: Tone; status: string; detail: string } => {
    const remaining = state.quota?.remaining;
    if (!remaining) return { tone: "muted", status: "unavailable", detail: state.reason };
    if (remaining.status === "available") return { tone: "success", status: `${remaining.value} remaining`, detail: "Account quota" };
    return { tone: "muted", status: "unavailable", detail: remaining.reason };
  };
  const descriptions = states.map(describe);
  const first = descriptions[0];
  const identical = descriptions.every((item) => item.status === first.status && item.detail === first.detail);
  const shown = identical ? states.slice(0, 1) : states;
  return <>{shown.map((state, index) => {
    const { tone, status, detail } = descriptions[index];
    return <StatusItem key={state.harnessId} tone={tone} name={identical ? "quota" : `${state.harnessId} quota`} status={status} detail={detail} />;
  })}</>;
}

/** @adr ADR-0016.D2 */
/** @adr ADR-0027.D5 */
/** @adr ADR-0045.D3 */
export function StatusBar({ selectedSessionId }: StatusBarProps) {
  const [harnesses, setHarnesses] = useState<HarnessState[]>([]);
  const [harnessError, setHarnessError] = useState<string | null>(null);
  const [usage, setUsage] = useState<SessionUsage | null>(null);
  const [usageLoading, setUsageLoading] = useState(selectedSessionId != null);
  const [usageReason, setUsageReason] = useState("");
  const [quotaStates, setQuotaStates] = useState<QuotaState[]>([]);
  const [github, setGithub] = useState<GhStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);

  useEffect(() => {
    let current = true;
    let generation = 0;
    const refresh = async () => {
      const request = ++generation;
      setStatusLoading(true);
      let detectionError: string | null = null;
      const detected = await listDetectedHarnesses().catch((error: unknown) => { detectionError = error instanceof Error ? error.message : String(error); return []; });
      if (!current) return;
      // agy has no auth status command; its readiness is the model probe that already runs for the composer.
      const needsCatalog = (harness: DetectedHarness) => harness.capabilities.harness_id === "agy" && harness.runnable;
      const states = await Promise.all(detected.map(async (harness): Promise<HarnessState> => {
        if (needsCatalog(harness)) return { harness, auth: null, reason: "" };
        try { return { harness, auth: await getAuthStatus(harness.capabilities.harness_id), reason: "" }; }
        catch (error) { return { harness, auth: null, reason: error instanceof Error ? error.message : String(error) }; }
      }));
      const quotas = await Promise.all(detected.map(async (harness): Promise<QuotaState> => {
        try { return { harnessId: harness.capabilities.harness_id, quota: await getAccountQuota(harness.capabilities.harness_id), reason: "" }; }
        catch (error) { return { harnessId: harness.capabilities.harness_id, quota: null, reason: error instanceof Error ? error.message : String(error) }; }
      }));
      const gh = await checkGitHubStatus().catch((error: unknown): GhStatus => ({ installed: false, authenticated: false, message: error instanceof Error ? error.message : String(error) }));
      if (current && request === generation) { setHarnesses(states); setHarnessError(detectionError); setQuotaStates(quotas); setGithub(gh); setStatusLoading(false); }
      for (const harness of detected.filter(needsCatalog)) {
        void agentListModels(harness.capabilities.harness_id).then((catalog): AuthStatus => ({
          state: catalog.status === "ready" || catalog.status === "unadvertised" ? "authenticated" : catalog.status === "auth_required" ? "unauthenticated" : "unknown",
          auth_method: null,
        })).then((auth) => {
          if (current && request === generation) setHarnesses((previous) => previous.map((state) => (state.harness === harness ? { ...state, auth } : state)));
        }).catch((error: unknown) => {
          if (current && request === generation) setHarnesses((previous) => previous.map((state) => (state.harness === harness ? { ...state, reason: error instanceof Error ? error.message : String(error) } : state)));
        });
      }
    };
    void refresh();
    window.addEventListener("bentobox-harnesses-changed", refresh);
    return () => { current = false; window.removeEventListener("bentobox-harnesses-changed", refresh); };
  }, []);

  useEffect(() => {
    let current = true;
    let generation = 0;
    setUsage(null);
    if (selectedSessionId == null) { setUsageLoading(false); setUsageReason("No session selected"); return () => { current = false; }; }
    setUsageLoading(true);
    setUsageReason("");
    const refresh = () => {
      const request = ++generation;
      void getSessionUsage(selectedSessionId).then((result) => {
        if (current && request === generation) { setUsage(result); setUsageReason(""); setUsageLoading(false); }
      }).catch((error: unknown) => {
        if (current && request === generation) { setUsage(null); setUsageReason(error instanceof Error ? error.message : String(error)); setUsageLoading(false); }
      });
    };
    refresh();
    let unlisten: (() => void) | undefined;
    void onRunnerEvent(({ sessionId }) => { if (sessionId === selectedSessionId) refresh(); }).then((cleanup) => { if (current) unlisten = cleanup; else cleanup(); }).catch(() => {});
    return () => { current = false; unlisten?.(); };
  }, [selectedSessionId]);



  return <TooltipProvider><footer data-region="status" aria-label="Workspace status" tabIndex={0} className="flex h-7 shrink-0 items-center gap-4 overflow-x-auto whitespace-nowrap border-t px-3 text-[11px] text-muted-foreground">
    {statusLoading ? <span role="status" className="shrink-0">Loading harnesses…</span> : harnesses.length === 0 ? <Tooltip><TooltipTrigger asChild><span role={harnessError ? "alert" : undefined} title={harnessError ?? "No harnesses detected"} className="truncate">{harnessError ? "Harness detection failed" : "Harnesses unavailable"}</span></TooltipTrigger><TooltipContent>{harnessError ?? "No harnesses detected"}</TooltipContent></Tooltip> : harnesses.map(({ harness, auth, reason }) => {
      const state = auth?.state;
      const tone: Tone = !harness.runnable ? "warning" : state === "authenticated" ? "success" : state === "unauthenticated" ? "warning" : "muted";
      const detail = !harness.runnable ? harness.launch_note ?? "Harness unavailable" : reason || (state === "authenticated" ? "Signed in" : state === "unauthenticated" ? "Not signed in" : "Authentication status unavailable");
      const readiness = !harness.runnable ? "unavailable" : state === "authenticated" ? "ready" : state === "unauthenticated" ? "not signed in" : "authentication unavailable";
      return <StatusItem key={harness.capabilities.harness_id} tone={tone} name={harness.capabilities.display_name} status={readiness} detail={detail} />;
    })}
    <span className="flex-1" />
    {selectedSessionId != null && !usageLoading && usage?.session_id === selectedSessionId && (usage.reported_events > 0 || usage.context != null) ? (() => {
      const tasksByPlan = usage.tasksByPlanId ?? usage.tasks_by_plan_id;
      const unreported = (totals: object) => (totals as { tokens_reported?: boolean }).tokens_reported === false;
      const money = (amount: number) => amount > 0 && amount < 0.01 ? "<0.01" : amount.toFixed(2);
      const tokensUnavailable = unreported(usage.total);
      const tokenSummary = tokensUnavailable ? "Tokens unavailable" : `${(usage.total.input_tokens + usage.total.output_tokens).toLocaleString()} tokens`;
      const costs = Object.entries(usage.total.costs ?? {});
      const costSummary = costs.length > 0 ? ` · ${costs.map(([curr, val]) => `${curr} ${money(val)}`).join(", ")}` : "";
      const context = usage.context;
      const contextSummary = context && Number.isFinite(context.used) && Number.isFinite(context.size) && context.used >= 0 && context.size > 0
        ? `Context ${context.used.toLocaleString()} / ${context.size.toLocaleString()} (${Math.round(context.used / context.size * 100)}%) · latest snapshot${context.plan_task_id ? ` · task ${context.plan_task_id}` : " · task unknown"}`
        : "Context unavailable";
      return (
        <details className="relative shrink-0" data-feature="CHAT2-11">
          <summary className="cursor-pointer select-none">
            {tokenSummary}{costSummary} · {contextSummary} ⌃
          </summary>
          <div className="absolute right-0 bottom-6 z-20 w-72 rounded-lg border border-border bg-popover p-3 text-xs text-popover-foreground shadow-lg">
            <h2 className="mb-2 font-medium">Usage</h2>
            <div className="flex justify-between py-1 text-muted-foreground">
              <span>Input</span>
              <span className="text-foreground tabular-nums">{tokensUnavailable ? "Unavailable" : `${usage.total.input_tokens.toLocaleString()} tokens`}</span>
            </div>
            <div className="flex justify-between py-1 text-muted-foreground">
              <span>Output</span>
              <span className="text-foreground tabular-nums">{tokensUnavailable ? "Unavailable" : `${usage.total.output_tokens.toLocaleString()} tokens`}</span>
            </div>
            {costs.map(([curr, amt]) => (
              <div key={curr} className="flex justify-between py-1 text-muted-foreground">
                <span>Cost · {curr}</span>
                <span className="text-foreground tabular-nums">{money(amt)}</span>
              </div>
            ))}
            {tasksByPlan && Object.keys(tasksByPlan).length > 0 && (
              <div className="mt-2 border-t pt-2">
                <h3 className="mb-1 font-medium text-[11px] text-muted-foreground">Per-Task Breakdown</h3>
                {Object.entries(tasksByPlan).map(([taskId, totals]) => (
                  <div key={taskId} className="py-0.5 text-[11px]">
                    <div className="flex justify-between font-mono text-muted-foreground">
                      <span>{taskId}</span>
                      <span className="tabular-nums">{unreported(totals) ? "Unavailable" : `${(totals.input_tokens + totals.output_tokens).toLocaleString()} tokens`}</span>
                    </div>
                    {Object.entries(totals.costs ?? {}).map(([curr, amt]) => (
                      <div key={curr} className="flex justify-between pl-2 text-[10px] text-muted-foreground">
                        <span>{curr}</span>
                        <span className="tabular-nums">{money(amt)}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        </details>
      );
    })() : (
    <Tooltip><TooltipTrigger asChild><span aria-label={selectedSessionId != null && usageReason ? `Usage unavailable: ${usageReason}` : undefined} title={selectedSessionId != null && usageReason ? usageReason : undefined} className="shrink-0">{selectedSessionId == null ? "No session · Context unavailable" : usageLoading ? "Loading usage… · Context unavailable" : "Usage unavailable · Context unavailable"}</span></TooltipTrigger><TooltipContent>{selectedSessionId == null ? "No session selected" : usageReason || "Context window size is not reported"}</TooltipContent></Tooltip>
    )}
    {statusLoading ? <span role="status" className="shrink-0">Loading quota…</span> : <QuotaIndicators states={quotaStates} />}
    {statusLoading ? <span role="status" className="shrink-0">Checking gh…</span> : <StatusItem tone={github?.authenticated ? "success" : "muted"} name="gh" status={github?.authenticated ? `@${github.username ?? "signed in"}` : "unavailable"} detail={github?.message ?? "GitHub status unavailable"} />}
  </footer></TooltipProvider>;
}
