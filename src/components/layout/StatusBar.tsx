import { useEffect, useState } from "react";
import { getAuthStatus, type AuthStatus } from "../../features/auth/api";
import { agentListModels, listDetectedHarnesses, type DetectedHarness } from "../../features/agent/api";
import { checkGitHubStatus, type GhStatus } from "../../features/github/api";
import { getAccountQuota, type AccountQuota } from "../../features/usage/api";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip";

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
export function StatusBar() {
  const [harnesses, setHarnesses] = useState<HarnessState[]>([]);
  const [harnessError, setHarnessError] = useState<string | null>(null);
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

  return <TooltipProvider><footer data-region="status" aria-label="Workspace status" tabIndex={0} className="flex h-7 shrink-0 items-center gap-4 overflow-x-auto whitespace-nowrap border-t px-3 text-[11px] text-muted-foreground">
    {statusLoading ? <span role="status" className="shrink-0">Loading harnesses…</span> : harnesses.length === 0 ? <Tooltip><TooltipTrigger asChild><span role={harnessError ? "alert" : undefined} title={harnessError ?? "No harnesses detected"} className="truncate">{harnessError ? "Harness detection failed" : "Harnesses unavailable"}</span></TooltipTrigger><TooltipContent>{harnessError ?? "No harnesses detected"}</TooltipContent></Tooltip> : harnesses.map(({ harness, auth, reason }) => {
      const state = auth?.state;
      const tone: Tone = !harness.runnable ? "warning" : state === "authenticated" ? "success" : state === "unauthenticated" ? "warning" : "muted";
      const detail = !harness.runnable ? harness.launch_note ?? "Harness unavailable" : reason || (state === "authenticated" ? "Signed in" : state === "unauthenticated" ? "Not signed in" : "Authentication status unavailable");
      const readiness = !harness.runnable ? "unavailable" : state === "authenticated" ? "ready" : state === "unauthenticated" ? "not signed in" : "authentication unavailable";
      return <StatusItem key={harness.capabilities.harness_id} tone={tone} name={harness.capabilities.display_name} status={readiness} detail={detail} />;
    })}
    <span className="flex-1" />
    {statusLoading ? <span role="status" className="shrink-0">Loading quota…</span> : <QuotaIndicators states={quotaStates} />}
    {statusLoading ? <span role="status" className="shrink-0">Checking gh…</span> : <StatusItem tone={github?.authenticated ? "success" : "muted"} name="gh" status={github?.authenticated ? `@${github.username ?? "signed in"}` : "unavailable"} detail={github?.message ?? "GitHub status unavailable"} />}
  </footer></TooltipProvider>;
}
