import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { ComposerPicker as PickerType } from "./ComposerPicker";
import type { DetectedHarness, ModelCatalog } from "../agent/api";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const tauriInvoke = mock(async (command: string, _args?: unknown): Promise<unknown> => command === "favorites_list" ? [{ id: 1, harness: "a", model: null, effort: "low", name: "Default favorite" }] : []);
Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke: tauriInvoke } });
// Other test files mock this module process-wide; keep every other export and bind invoke to this file's mock.
const tauriCore = await import("@tauri-apps/api/core");
mock.module("@tauri-apps/api/core", () => ({ ...tauriCore, invoke: tauriInvoke }));
let createRoot: typeof CreateRootType;
let ComposerPicker: typeof PickerType;
let root: Root;
let container: HTMLDivElement;
// React DOM must load after registering the test document.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ ComposerPicker } = await import("./ComposerPicker")); });
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); });
afterAll(async () => { await GlobalRegistrator.unregister(); });

test("[ADR-0032.D3] a live default-model favorite selects the agent default with its effort", async () => {
  const harness: DetectedHarness = { capabilities: { harness_id: "a", display_name: "Alpha", executable: "a", transport: "acp", transport_args: [], binary_version: null, models: null, effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] }, executable_path: "a", runnable: true, launch_note: null };
  const catalog: ModelCatalog = { status: "ready", note: null, currentModel: "one", models: [{ id: "one", name: "First" }], effort: { configId: "effort", kind: "select", current: null, options: [{ id: "low", name: "Low", description: null }] } };
  const select = mock(() => {});
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<ComposerPicker harnesses={[harness]} selectedHarness="a" model="one" effort={null} catalogs={{ a: catalog }} live onProbe={() => {}} onSelect={select} onEffort={() => {}} onSettings={() => {}} />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
  const favorite = [...container.querySelectorAll<HTMLElement>('[role="option"]')].find((row) => row.textContent?.includes("Default favorite"))!;
  await act(async () => favorite.click());
  expect(select).toHaveBeenCalledWith("a", { kind: "agent-default" }, "low");
});
