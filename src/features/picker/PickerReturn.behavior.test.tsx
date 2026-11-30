import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";
import type { ComposerPicker as PickerType } from "./ComposerPicker";
import { ipc } from "../settings/test-ipc";

GlobalRegistrator.register();
let Picker: typeof PickerType;
let createRoot: typeof CreateRoot;
// Install mocks before loading the picker.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ ComposerPicker: Picker } = await import("./ComposerPicker")); });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => { ipc.handler = async () => null; });

test("[ADR-0033.D4] returning from harness settings opens and focuses the picker", async () => {
  ipc.handler = async () => [];
  const node = document.createElement("div"); document.body.appendChild(node);
  const root = createRoot(node);
  const props = { harnesses: [], selectedHarness: null, model: null, effort: null, catalogs: {}, onProbe: () => {}, onSelect: () => {}, onEffort: () => {}, onSettings: () => {} };
  let handled = 0;
  await act(async () => { root.render(<Picker {...props} openPickerSignal={1} onPickerSignalHandled={() => { handled++; }} />); });
  expect(node.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.activeElement).toBe(node.querySelector('input[aria-label="Search models"]'));
  expect(handled).toBe(1);
  await act(async () => { root.render(<Picker {...props} openPickerSignal={0} />); });
  expect(node.querySelector('[role="dialog"]')).not.toBeNull();
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D3] selecting a model applies its saved effort default", async () => {
  ipc.handler = async (command) => command === "settings_get_all" ? { "harness.model_efforts": '{"claude":{"model-b":"high"}}' } : [];
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  const capabilities = { harness_id: "claude", display_name: "Claude", executable: "claude", transport: "acp" as const, transport_args: [], binary_version: "1", models: null, effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] };
  const effort = { configId: "effort", kind: "select" as const, current: null, options: ["low", "high"].map((id) => ({ id, name: id, description: null })) };
  let selection: unknown[] = [];
  const props = { harnesses: [{ capabilities, executable_path: "/claude", runnable: true, launch_note: null }], selectedHarness: "claude", model: "model-a", effort: "low", catalogs: { claude: { models: [{ id: "model-a", name: "Model A" }, { id: "model-b", name: "Model B" }], currentModel: "model-a", status: "ready" as const, note: null, effort } }, onProbe: () => {}, onSelect: (...args: unknown[]) => { selection = args; }, onEffort: () => {}, onSettings: () => {} };
  await act(async () => { root.render(<Picker {...props} openPickerSignal={1} />); });
  const model = Array.from(node.querySelectorAll('[role="option"]')).find((item) => item.textContent?.includes("Model B")) as HTMLElement;
  await act(async () => { model.click(); });
  expect(selection).toEqual(["claude", "model-b", "high"]);
  await act(async () => { node.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click(); });
  await act(async () => { (Array.from(node.querySelectorAll('[role="option"]')).find((item) => item.textContent?.includes("Model A")) as HTMLElement).click(); });
  expect(selection).toEqual(["claude", "model-a", "low"]);
  const unsupported = { ...props, catalogs: { claude: { ...props.catalogs.claude, effort: { ...effort, options: [effort.options[0]] } } } };
  await act(async () => { root.render(<Picker {...unsupported} />); });
  await act(async () => { node.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click(); });
  await act(async () => { (Array.from(node.querySelectorAll('[role="option"]')).find((item) => item.textContent?.includes("Model B")) as HTMLElement).click(); });
  expect(selection).toEqual(["claude", "model-b", null]);
  await act(async () => root.unmount()); node.remove();
});
