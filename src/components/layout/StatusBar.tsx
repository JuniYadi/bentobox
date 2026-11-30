import { useEffect, useState } from "react";
import { getAuthStatus, type AuthStatus } from "../../features/auth/api";
import { listDetectedHarnesses, type DetectedHarness } from "../../features/agent/api";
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

/** @adr ADR-0016.D2 */
export function QuotaIndicators({ states }: { states: QuotaState[] }) {
  if (states.length === 0) return <Tooltip><TooltipTrigger asChild><span className="shrink-0">quota Unavailable</span></TooltipTrigger><TooltipContent>No harness quota available</TooltipContent></Tooltip>;

  const describe = (state: QuotaState) => {
    const remaining = state.quota?.remaining;
    if (!remaining) return { status: "error", text: "quota Unavailable", detail: state.reason };
    if (remaining.status === "available") return { status: remaining.status, text: `quota ${remaining.value} remaining`, detail: "Account quota" };
    return { status: remaining.status, text: "quota Unavailable", detail: remaining.reason };
  };
  const descriptions = states.map(describe);
  const first = descriptions[0];
  const identical = descriptions.every((item) => item.status === first.status && item.text === first.text && item.detail === first.detail);
  const shown = identical ? states.slice(0, 1) : states;
  return <>{shown.map((state, index) => {
    const { text, detail } = descriptions[index];
    return <Tooltip key={state.harnessId}><TooltipTrigger asChild><span className="shrink-0" title={detail}>{identical ? text : `${state.harnessId} ${text}`}</span></TooltipTrigger><TooltipContent>{detail}</TooltipContent></Tooltip>;
  })}</>;
}

/** @adr ADR-0016.D2 */
/** @adr ADR-0027.D5 */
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
      const states = await Promise.all(detected.map(async (harness): Promise<HarnessState> => {
        try { return { harness, auth: await getAuthStatus(harness.capabilities.harness_id), reason: "" }; }
        catch (error) { return { harness, auth: null, reason: error instanceof Error ? error.message : String(error) }; }
      }));
      const quotas = await Promise.all(detected.map(async (harness): Promise<QuotaState> => {
        try { return { harnessId: harness.capabilities.harness_id, quota: await getAccountQuota(harness.capabilities.harness_id), reason: "" }; }
        catch (error) { return { harnessId: harness.capabilities.harness_id, quota: null, reason: error instanceof Error ? error.message : String(error) }; }
      }));
      const gh = await checkGitHubStatus().catch((error: unknown): GhStatus => ({ installed: false, authenticated: false, message: error instanceof Error ? error.message : String(error) }));
      if (current && request === generation) { setHarnesses(states); setHarnessError(detectionError); setQuotaStates(quotas); setGithub(gh); setStatusLoading(false); }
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
      const dot = !harness.runnable ? "bg-warning" : state === "authenticated" ? "bg-success" : state === "unauthenticated" ? "bg-warning" : "bg-muted-foreground";
      const message = !harness.runnable ? harness.launch_note ?? "Harness unavailable" : reason || (state === "authenticated" ? "Ready · signed in" : state === "unauthenticated" ? "Not signed in" : "Authentication status unavailable");
      const readiness = !harness.runnable ? "unavailable" : state === "authenticated" ? "ready" : state === "unauthenticated" ? "not signed in" : "authentication unavailable";
      return <Tooltip key={harness.capabilities.harness_id}><TooltipTrigger asChild><span className="flex shrink-0 items-center gap-1.5"><span aria-hidden="true" className={`size-1.5 rounded-full ${dot}`} />{harness.capabilities.display_name} {readiness}</span></TooltipTrigger><TooltipContent>{message}</TooltipContent></Tooltip>;
    })}
    <span className="flex-1" />
    <Tooltip><TooltipTrigger asChild><span aria-label={selectedSessionId != null && usageReason ? `Usage unavailable: ${usageReason}` : undefined} title={selectedSessionId != null && usageReason ? usageReason : undefined} className="shrink-0">{selectedSessionId == null ? "No session · Context unavailable" : usageLoading ? "Loading usage… · Context unavailable" : usage?.session_id === selectedSessionId && usage.reported_events > 0 && usage.total.tokens_reported !== false ? `${usage.total.input_tokens + usage.total.output_tokens} tokens · Context unavailable` : "Usage unavailable · Context unavailable"}</span></TooltipTrigger><TooltipContent>{selectedSessionId == null ? "No session selected" : usageReason || "Context window size is not reported"}</TooltipContent></Tooltip>
    {statusLoading ? <span role="status" className="shrink-0">Loading quota…</span> : <QuotaIndicators states={quotaStates} />}
    {statusLoading ? <span role="status" className="shrink-0">Checking gh…</span> : <Tooltip><TooltipTrigger asChild><span aria-label={!github?.authenticated && github?.message ? `gh unavailable: ${github.message}` : undefined} title={github?.message ?? "GitHub status unavailable"} className="shrink-0">{github?.authenticated ? `gh @${github.username ?? "signed in"}` : "gh Unavailable"}</span></TooltipTrigger><TooltipContent>{github?.message ?? "GitHub status unavailable"}</TooltipContent></Tooltip>}
  </footer></TooltipProvider>;
}
