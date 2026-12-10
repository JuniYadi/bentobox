import { invoke } from "@tauri-apps/api/core";

/** @adr ADR-0001.D1 */
export type TransportKind = "acp" | "native_process";

/** @adr ADR-0001.D1 */
export interface AgentFeatures {
  session_lifecycle: boolean | null;
  events: boolean | null;
  tool_permissions: boolean | null;
  cancellation: boolean | null;
  resume_history: boolean | null;
  usage_context: boolean | null;
}

/** @adr ADR-0001.D1 */
export interface CapabilityDescriptor {
  harness_id: string;
  display_name: string;
  executable: string;
  transport: TransportKind;
  transport_args: string[];
  binary_version: string | null;
  models: string[] | null;
  effort_levels: string[] | null;
  features: AgentFeatures;
  known_limitations: string[];
}

/** @adr ADR-0001.D1 */
export interface DetectedHarness {
  capabilities: CapabilityDescriptor;
  executable_path: string;
  runnable: boolean;
  launch_note: string | null;
}

/** @adr ADR-0001.D1 */
export function listDetectedHarnesses(): Promise<DetectedHarness[]> {
  return invoke<DetectedHarness[]>("list_detected_harnesses");
}

/** @adr ADR-0021.D1 */
export interface ModelOption { id: string; name: string }

/** @adr ADR-0022.D1 */
export interface EffortOption { id: string; name: string; description: string | null }

/** @adr ADR-0022.D1 */
export interface EffortCatalog {
  configId: string;
  kind: "select" | "boolean";
  options: EffortOption[];
  current: string | null;
}

/** @adr ADR-0021.D1 */
export interface ModelCatalog {
  cachedAt?: number | null;
  models: ModelOption[];
  currentModel: string | null;
  status: "ready" | "unadvertised" | "auth_required" | "unavailable" | "timeout";
  note: string | null;
  effort: EffortCatalog | null;
}

/** @adr ADR-0021.D1 */
export function agentListModels(harness: string, refresh?: boolean): Promise<ModelCatalog> {
  return invoke("agent_list_models", { harness, refresh });
}

/** @adr ADR-0021.D1 */
export function agentCachedModels(): Promise<Record<string, ModelCatalog>> {
  return invoke("agent_cached_models");
}

/** Mirrors the backend `MODEL_CACHE_TTL_SECS` (24h). @adr ADR-0021.D1 */
export const MODEL_CACHE_TTL_SECS = 24 * 60 * 60;

/** True for a usable (`ready`/`unadvertised`) catalog whose cache entry has expired or has no timestamp. @adr ADR-0021.D1 */
export function isCatalogStale(catalog: ModelCatalog, nowMs: number = Date.now()): boolean {
  if (catalog.status !== "ready" && catalog.status !== "unadvertised") return false;
  return catalog.cachedAt == null || nowMs / 1000 - catalog.cachedAt >= MODEL_CACHE_TTL_SECS;
}

/**
 * Detected runnable ACP harnesses that need a background probe: no catalog yet, or an expired usable one.
 * Catalogs in other states (loading, error, auth_required, ...) are left alone so a failing harness is not retried in a loop.
 * @adr ADR-0021.D1
 */
export function harnessesNeedingCatalogRefresh(
  harnesses: DetectedHarness[],
  catalogs: Record<string, ModelCatalog | "loading" | "error">,
  nowMs: number = Date.now(),
): { harnessId: string; refresh: boolean }[] {
  const out: { harnessId: string; refresh: boolean }[] = [];
  for (const harness of harnesses) {
    if (!harness.runnable || harness.capabilities.transport.toLowerCase() !== "acp") continue;
    const harnessId = harness.capabilities.harness_id;
    const catalog = catalogs[harnessId];
    if (catalog === undefined) out.push({ harnessId, refresh: false });
    else if (typeof catalog === "object" && isCatalogStale(catalog, nowMs)) out.push({ harnessId, refresh: true });
  }
  return out;
}
