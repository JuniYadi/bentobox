import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { ComposerPicker as PickerType } from "./ComposerPicker";
import type { ModelCatalog } from "../agent/api";
import type { Favorite } from "../favorites/api";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const setting = (harnessId: string, displayName: string, detected: boolean, runnable: boolean) => ({ harnessId, displayName, detected, runnable, transport: "acp", version: null, launchNote: null, executable: { effective: null, auto: null, override: null }, launcher: null });
const settings = [setting("a", "Ready Agent", true, true), setting("b", "Missing Agent", false, false), setting("c", "Offline Agent", true, false), setting("d", "Auth Agent", true, true)];
let storedFavorites: Favorite[] = [];
const tauriInvoke = mock(async (command: string, _args?: unknown): Promise<unknown> => command === "harness_settings_list" ? settings : command === "favorites_list" ? storedFavorites : []);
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
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); storedFavorites = []; });
afterAll(async () => { await GlobalRegistrator.unregister(); });

test("[ADR-0032.D1] harness status follows detection settings and authentication results", async () => {
  const ready: ModelCatalog = { status: "ready", note: null, currentModel: null, models: [], effort: null };
  const auth: ModelCatalog = { ...ready, status: "auth_required" };
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<ComposerPicker harnesses={[]} selectedHarness="a" model={null} effort={null} catalogs={{ a: ready, b: ready, c: ready, d: auth }} onProbe={() => {}} onSelect={() => {}} onEffort={() => {}} onSettings={() => {}} />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
  const status = (name: string) => [...container.querySelectorAll("nav button")].find((button) => button.textContent?.includes(name))?.querySelector("span[aria-label]");
  expect(status("Ready Agent")?.getAttribute("aria-label")).toBe("ready");
  expect(status("Missing Agent")?.getAttribute("aria-label")).toBe("not found");
  expect(status("Missing Agent")?.className).toContain("bg-destructive");
  expect(status("Offline Agent")?.getAttribute("aria-label")).toBe("offline");
  expect(status("Auth Agent")?.getAttribute("aria-label")).toBe("auth needed");
});

test("[ADR-0032.D1] search probes runnable harnesses but not missing or offline ones", async () => {
  const probe = mock((_id: string, _refresh?: boolean) => {});
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<ComposerPicker harnesses={[]} selectedHarness="a" model={null} effort={null} catalogs={{}} onProbe={probe} onSelect={() => {}} onEffort={() => {}} onSettings={() => {}} />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
  probe.mockClear();
  const search = container.querySelector<HTMLInputElement>('input[aria-label="Search models"]')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => { setValue.call(search, "model"); search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(new Set(probe.mock.calls.map(([id]) => id))).toEqual(new Set(["a", "d"]));
  probe.mockClear();
  await act(async () => root.render(<ComposerPicker harnesses={[]} selectedHarness="a" model={null} effort={null} catalogs={{}} onProbe={probe} onSelect={() => {}} onEffort={() => {}} onSettings={() => {}} />));
  expect(probe.mock.calls.map(([id]) => id).sort()).toEqual(["a", "d"]);
});

test("[ADR-0032.D1] favorites and search do not duplicate probes for one harness", async () => {
  storedFavorites = [{ id: 1, harness: "a", model: "one", effort: null, name: "One" }, { id: 2, harness: "a", model: "two", effort: null, name: "Two" }];
  const probe = mock((_id: string, _refresh?: boolean) => {});
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<ComposerPicker harnesses={[]} selectedHarness={null} model={null} effort={null} catalogs={{}} onProbe={probe} onSelect={() => {}} onEffort={() => {}} onSettings={() => {}} />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
  expect(probe.mock.calls.map(([id]) => id)).toEqual(["a"]);
  probe.mockClear();
  const search = container.querySelector<HTMLInputElement>('input[aria-label="Search models"]')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => { setValue.call(search, "model"); search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(probe.mock.calls.map(([id]) => id).sort()).toEqual(["a", "d"]);
});

test("[ADR-0032.D1] unavailable harnesses do not expose a refresh action", async () => {
  const ready: ModelCatalog = { status: "ready", note: null, currentModel: null, models: [], effort: null };
  const auth: ModelCatalog = { ...ready, status: "auth_required" };
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<ComposerPicker harnesses={[]} selectedHarness="a" model={null} effort={null} catalogs={{ a: ready, b: ready, c: ready, d: auth }} onProbe={() => {}} onSelect={() => {}} onEffort={() => {}} onSettings={() => {}} />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
  expect([...container.querySelectorAll("button")].some((button) => button.textContent === "Refresh")).toBe(true);
  for (const name of ["Missing Agent", "Offline Agent", "Auth Agent"]) {
    const category = [...container.querySelectorAll<HTMLButtonElement>("nav button")].find((button) => button.textContent?.includes(name))!;
    await act(async () => category.click());
    expect([...container.querySelectorAll("button")].some((button) => button.textContent === "Refresh")).toBe(false);
  }
  expect([...container.querySelectorAll("button")].some((button) => button.textContent === "Retry")).toBe(true);
});
