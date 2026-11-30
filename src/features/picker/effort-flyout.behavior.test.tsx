import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { ComposerPicker as PickerType } from "./ComposerPicker";
import type { DetectedHarness, ModelCatalog } from "../agent/api";
import type { ModelTarget } from "./selection";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const tauriInvoke = mock(async (_command: string, _args?: unknown): Promise<unknown> => []);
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

const harness: DetectedHarness = { capabilities: { harness_id: "a", display_name: "Alpha", executable: "a", transport: "acp", transport_args: [], binary_version: null, models: null, effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] }, executable_path: "a", runnable: true, launch_note: null };
const catalog: ModelCatalog = { status: "ready", note: null, currentModel: "one", models: [{ id: "one", name: "First" }], effort: { configId: "thought", kind: "select", current: null, options: [{ id: "deep", name: "Deep", description: "More reasoning" }] } };

test("[ADR-0032.D2] effort flyout flips, shows advertised choices, commits, and dismisses", async () => {
  const effort = mock((_harness: string, _model: ModelTarget, _effort: string | null) => {});
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<ComposerPicker harnesses={[harness]} selectedHarness="a" model="one" effort={null} catalogs={{ a: catalog }} onProbe={() => {}} onSelect={() => {}} onEffort={effort} onSettings={() => {}} />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
  const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
  const list = container.querySelector<HTMLElement>('[aria-label="Models"]')!;
  const row = [...list.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent?.includes("First"))!;
  dialog.getBoundingClientRect = () => DOMRect.fromRect({ x: 500, y: 50, width: 400, height: 300 });
  list.getBoundingClientRect = () => DOMRect.fromRect({ x: 600, y: 80, width: 300, height: 200 });
  row.getBoundingClientRect = () => DOMRect.fromRect({ x: 600, y: 100, width: 300, height: 28 });
  const width = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1000 });
  try {
    await act(async () => row.focus());
    const flyout = document.querySelector<HTMLElement>('[aria-label="Effort"]')!;
    expect(flyout).toBeTruthy();
    expect(flyout.style.getPropertyValue("--fly-x")).toBe("284px");
    expect(flyout.textContent).toContain("More reasoning");
    row.getBoundingClientRect = () => DOMRect.fromRect({ x: 600, y: 10, width: 300, height: 28 });
    await act(async () => list.dispatchEvent(new Event("scroll")));
    expect(document.querySelector('[aria-label="Effort"]')).toBeNull();
    row.getBoundingClientRect = () => DOMRect.fromRect({ x: 600, y: 100, width: 300, height: 28 });
    await act(async () => row.dispatchEvent(new FocusEvent("focusin", { bubbles: true })));
    const reopened = document.querySelector<HTMLElement>('[aria-label="Effort"]')!;
    await act(async () => [...reopened.querySelectorAll("button")].find((button) => button.textContent?.includes("Deep"))!.click());
    expect(effort).toHaveBeenCalledWith("a", "one", "deep");
    expect(document.querySelector('[aria-label="Effort"]')).toBeNull();
  } finally { Object.defineProperty(window, "innerWidth", { configurable: true, value: width }); }
});

test("[ADR-0032.D2] effort chosen for the default model carries an explicit default target", async () => {
  const effort = mock(() => {});
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<ComposerPicker harnesses={[harness]} selectedHarness="a" model="one" effort={null} catalogs={{ a: catalog }} live onProbe={() => {}} onSelect={() => {}} onEffort={effort} onSettings={() => {}} />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
  const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
  const list = container.querySelector<HTMLElement>('[aria-label="Models"]')!;
  const row = [...list.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent?.includes("Default model"))!;
  dialog.getBoundingClientRect = () => DOMRect.fromRect({ x: 500, y: 50, width: 400, height: 300 });
  list.getBoundingClientRect = () => DOMRect.fromRect({ x: 600, y: 80, width: 300, height: 200 });
  row.getBoundingClientRect = () => DOMRect.fromRect({ x: 600, y: 100, width: 300, height: 28 });
  await act(async () => row.focus());
  const flyout = document.querySelector<HTMLElement>('[aria-label="Effort"]')!;
  await act(async () => [...flyout.querySelectorAll("button")].find((button) => button.textContent?.includes("Deep"))!.click());
  expect(effort).toHaveBeenCalledWith("a", { kind: "agent-default" }, "deep");
});

test("[ADR-0032.D2] arrow keys enter effort choices and return focus to the model", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<ComposerPicker harnesses={[harness]} selectedHarness="a" model="one" effort={null} catalogs={{ a: catalog }} onProbe={() => {}} onSelect={() => {}} onEffort={() => {}} onSettings={() => {}} />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
  const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
  const list = container.querySelector<HTMLElement>('[aria-label="Models"]')!;
  const row = [...list.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent?.includes("First"))!;
  dialog.getBoundingClientRect = () => DOMRect.fromRect({ x: 500, y: 50, width: 400, height: 300 });
  list.getBoundingClientRect = () => DOMRect.fromRect({ x: 600, y: 80, width: 300, height: 200 });
  row.getBoundingClientRect = () => DOMRect.fromRect({ x: 600, y: 100, width: 300, height: 28 });
  await act(async () => row.focus());
  await act(async () => row.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
  expect(document.activeElement?.textContent).toContain("Default");
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
  expect(document.activeElement?.textContent).toContain("Deep");
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
  expect(document.activeElement).toBe(row);
  expect(document.querySelector('[aria-label="Effort"]')).toBeNull();
});
