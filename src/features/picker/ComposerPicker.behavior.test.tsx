import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { ComposerPicker as PickerType } from "./ComposerPicker";
import type { DetectedHarness, ModelCatalog } from "../agent/api";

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
// React DOM must load after the test document is registered.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ ComposerPicker } = await import("./ComposerPicker")); });
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); });
afterAll(async () => { await GlobalRegistrator.unregister(); });

const harness = (id: string, name: string): DetectedHarness => ({ capabilities: { harness_id: id, display_name: name, executable: id, transport: "acp", transport_args: [], binary_version: null, models: null, effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] }, executable_path: id, runnable: true, launch_note: null });
const catalog = (id: string, name: string): ModelCatalog => ({ status: "ready", note: null, currentModel: null, models: [{ id, name }], effort: null });

test("[ADR-0032.D1] trigger shows settings monograms for known and custom harnesses", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const harnesses = [harness("claude", "Claude"), harness("codex", "Codex"), harness("omp", "OMP"), harness("opencode", "OpenCode"), harness("pi", "Pi"), harness("custom-agent", "Custom Agent"), harness("CLAUDE", "Renamed Claude")];
  for (const [id, monogram] of [["claude", "Cl"], ["codex", "Cx"], ["omp", "om"], ["opencode", "Op"], ["pi", "pi"], ["custom-agent", "cu"], ["CLAUDE", "Cl"]]) {
    await act(async () => root.render(<ComposerPicker harnesses={harnesses} selectedHarness={id} model={null} effort={null} catalogs={{}} onProbe={() => {}} onSelect={() => {}} onEffort={() => {}} onSettings={() => {}} />));
    expect(container.querySelector('[aria-haspopup="dialog"] span[aria-hidden="true"]')?.textContent).toBe(monogram);
  }
  await act(async () => root.render(<ComposerPicker harnesses={harnesses} selectedHarness={null} model={null} effort={null} catalogs={{}} onProbe={() => {}} onSelect={() => {}} onEffort={() => {}} onSettings={() => {}} />));
  expect(container.querySelector('[aria-haspopup="dialog"]')?.textContent).toContain("Select harness");
  expect(container.querySelector('[aria-haspopup="dialog"] span[aria-hidden="true"]')).toBeNull();
  await act(async () => root.render(<ComposerPicker harnesses={harnesses} selectedHarness="unknown" model={null} effort={null} catalogs={{}} onProbe={() => {}} onSelect={() => {}} onEffort={() => {}} onSettings={() => {}} />));
  expect(container.querySelector('[aria-haspopup="dialog"]')?.textContent).toContain("Select harness");
  expect(container.querySelector('[aria-haspopup="dialog"] span[aria-hidden="true"]')).toBeNull();
});

test("[ADR-0032.D1] picker focuses search, navigates results and restores trigger focus on Escape", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const select = mock(() => {});
  await act(async () => root.render(<ComposerPicker harnesses={[harness("a", "Alpha"), harness("b", "Beta")]} selectedHarness="a" model={null} effort={null} catalogs={{ a: catalog("one", "First"), b: catalog("two", "Second") }} onProbe={() => {}} onSelect={select} onEffort={() => {}} onSettings={() => {}} />));
  const trigger = container.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!;
  await act(async () => trigger.click());
  const search = container.querySelector<HTMLInputElement>('input[aria-label="Search models"]')!;
  expect(document.activeElement).toBe(search);
  await act(async () => search.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
  expect(document.activeElement?.getAttribute("role")).toBe("option");
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(select).not.toHaveBeenCalled();
});

test("[ADR-0032.D1] keyboard activation on a favorite button does not select its model", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const select = mock(() => {});
  await act(async () => root.render(<ComposerPicker harnesses={[harness("a", "Alpha")]} selectedHarness="a" model={null} effort={null} catalogs={{ a: catalog("one", "First") }} onProbe={() => {}} onSelect={select} onEffort={() => {}} onSettings={() => {}} />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
  const star = container.querySelector<HTMLButtonElement>('[aria-label="Add First to favorites"]')!;
  const key = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
  await act(async () => { star.focus(); star.dispatchEvent(key); });
  expect(key.defaultPrevented).toBe(false);
  expect(select).not.toHaveBeenCalled();
});

test("[ADR-0032.D1] search groups matching models across ready harnesses", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<ComposerPicker harnesses={[harness("a", "Alpha"), harness("b", "Beta")]} selectedHarness="a" model={null} effort={null} catalogs={{ a: catalog("one", "Shared One"), b: catalog("two", "Shared Two") }} onProbe={() => {}} onSelect={() => {}} onEffort={() => {}} onSettings={() => {}} />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
  const search = container.querySelector<HTMLInputElement>('input[aria-label="Search models"]')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => { setValue.call(search, "SHARED"); search.dispatchEvent(new Event("input", { bubbles: true })); });
  const list = container.querySelector('[aria-label="Models"]')!;
  expect(list.textContent).toContain("Alpha");
  expect(list.textContent).toContain("Beta");
  expect([...list.querySelectorAll('[role="option"]')].map((row) => row.textContent)).toEqual([expect.stringContaining("Shared One"), expect.stringContaining("Shared Two")]);
  await act(async () => search.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
  await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
  expect(document.activeElement?.textContent).toContain("Alpha");
});

test("[ADR-0032.D4] harness settings closes the picker and invokes navigation", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const settings = mock(() => {});
  await act(async () => root.render(<ComposerPicker harnesses={[harness("a", "Alpha")]} selectedHarness="a" model={null} effort={null} catalogs={{ a: catalog("one", "First") }} onProbe={() => {}} onSelect={() => {}} onEffort={() => {}} onSettings={settings} />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
  const shortcut = [...container.querySelectorAll("button")].find((button) => button.textContent === "Harness settings…")!;
  await act(async () => shortcut.click());
  expect(settings).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[role="dialog"]')).toBeNull();
});

test("[ADR-0032.D1] arrow navigation browses harness categories without committing a model", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const select = mock(() => {});
  await act(async () => root.render(<ComposerPicker harnesses={[harness("a", "Alpha"), harness("b", "Beta")]} selectedHarness="a" model={null} effort={null} catalogs={{ a: catalog("one", "First"), b: catalog("two", "Second") }} onProbe={() => {}} onSelect={select} onEffort={() => {}} onSettings={() => {}} />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
  const alpha = [...container.querySelectorAll<HTMLButtonElement>('nav button')].find((button) => button.textContent?.includes("Alpha"))!;
  await act(async () => { alpha.focus(); alpha.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
  const beta = [...container.querySelectorAll<HTMLButtonElement>('nav button')].find((button) => button.textContent?.includes("Beta"))!;
  expect(document.activeElement).toBe(beta);
  expect(beta.getAttribute("aria-current")).toBe("true");
  expect(container.querySelector('[aria-label="Models"]')?.textContent).toContain("Second");
  await act(async () => beta.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
  expect(document.activeElement?.getAttribute("role")).toBe("option");
  expect(select).not.toHaveBeenCalled();
});
