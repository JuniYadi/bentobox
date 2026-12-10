import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type AppType from "./App";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const mkHarness = (id: string, transport = "acp", runnable = true) => ({ runnable, executable_path: `/bin/${id}`, launch_note: null, capabilities: { harness_id: id, display_name: id, transport, transport_args: [], executable: id, binary_version: "1", models: null, effort_levels: null, features: {}, known_limitations: [] } });
const harnesses = [mkHarness("omp"), mkHarness("codex"), mkHarness("opencode"), mkHarness("cli-only", "cli"), mkHarness("broken", "acp", false)];
const nowSecs = () => Math.floor(Date.now() / 1000);
const cat = (cachedAt: number, id: string) => ({ cachedAt, models: [{ id, name: id }], currentModel: null, effort: null, status: "ready", note: null });
let probes: { harness: string; refresh: boolean | undefined }[] = [];
let probeGate = Promise.withResolvers<void>();
Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { transformCallback: () => 1, invoke: async (command: string, args?: { harness?: string; refresh?: boolean }) => {
  switch (command) {
    case "project_tree": case "project_unassigned_sessions": case "teams_list": case "favorites_list": case "harness_settings_list": case "session_list": return [];
    case "list_detected_harnesses": return harnesses;
    // codex: expired but still shown; opencode: fresh; omp: missing.
    case "agent_cached_models": return { codex: cat(nowSecs() - 3 * 24 * 3600, "old-codex"), opencode: cat(nowSecs() - 60, "fresh-opencode") };
    case "agent_list_models":
      probes.push({ harness: args!.harness!, refresh: args!.refresh });
      await probeGate.promise;
      return cat(nowSecs(), `new-${args!.harness}`);
    case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
    case "plugin:event|listen": return 1;
    default: return null;
  }
} } });
let root: Root | undefined;
let container: HTMLDivElement;
let createRoot: typeof CreateRootType;
let App: typeof AppType;
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ default: App } = await import("./App")); });
afterEach(async () => { if (root) await act(async () => root?.unmount()); root = undefined; container?.remove(); });
afterAll(async () => { await GlobalRegistrator.unregister(); });

test("[ADR-0021.D1] startup refreshes missing and expired catalogs of runnable ACP harnesses without duplicate probes", async () => {
  probes = []; probeGate = Promise.withResolvers<void>();
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(<App />));
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  // Probing is sequential and gated, so only the first probe is in flight; the rest must not have started.
  expect(probes.length).toBe(1);
  await act(async () => { probeGate.resolve(); await new Promise((r) => setTimeout(r, 100)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
  const byHarness = Object.fromEntries(probes.map((p) => [p.harness, p.refresh]));
  expect(Object.keys(byHarness).sort()).toEqual(["codex", "omp"]);
  expect(probes.filter((p) => p.harness === "omp").length).toBe(1);
  expect(probes.filter((p) => p.harness === "codex").length).toBe(1);
  expect(Boolean(byHarness.codex)).toBe(true);
  expect(Boolean(byHarness.omp)).toBe(false);
});
