import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, mock, test } from "bun:test";
import { act } from "react";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0037.D4] favorite controls announce the full model name before and after toggling", async () => {
  const invoke = mock(async (command: string) => {
    if (command === "favorites_list" || command === "harness_settings_list") return [];
    if (command === "favorite_add") return { id: 1, harness: "claude", model: "opus", effort: null, name: "Claude Opus" };
    return null;
  });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke } });
  // React DOM must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { ComposerPicker } = await import("./ComposerPicker");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const harness = { runnable: true, executable_path: "/claude", launch_note: null, capabilities: { harness_id: "claude", display_name: "Claude Code", executable: "claude", transport: "acp" as const, transport_args: [], binary_version: null, models: null, effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] } };
  const catalog = { models: [{ id: "opus", name: "Claude Opus" }], currentModel: null, status: "ready" as const, note: null, effort: null };
  await act(async () => root.render(<ComposerPicker harnesses={[harness]} selectedHarness="claude" model={null} effort={null} catalogs={{ claude: catalog }} onProbe={() => {}} onSelect={() => {}} onEffort={() => {}} onSettings={() => {}} />));
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
  const add = container.querySelector<HTMLButtonElement>('button[aria-label="Add Claude Opus to favorites"]');
  expect(add).not.toBeNull();
  await act(async () => add!.click());
  expect(container.querySelector('button[aria-label="Remove Claude Opus from favorites"]')).not.toBeNull();
  expect(invoke.mock.calls.some(([command]) => command === "favorite_add")).toBe(true);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Remove Claude Opus from favorites"]')!.click());
  expect(container.querySelector('button[aria-label="Add Claude Opus to favorites"]')).not.toBeNull();
  expect(invoke.mock.calls.some(([command]) => command === "favorite_remove")).toBe(true);
  await act(async () => root.unmount());
  container.remove();
});
