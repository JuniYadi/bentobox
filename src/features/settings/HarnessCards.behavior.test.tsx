import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";
import type { HarnessesSection as SectionType } from "./HarnessesSection";
import type { HarnessSettingsEntry } from "../harness-paths/api";
import { ipc } from "./test-ipc";

GlobalRegistrator.register();
let createRoot: typeof CreateRoot;
let Section: typeof SectionType;
// Load React DOM and the component after installing the DOM and IPC fixture.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ HarnessesSection: Section } = await import("./HarnessesSection")); });
afterEach(() => { ipc.handler = async () => null; });
afterAll(() => GlobalRegistrator.unregister());
const field = { effective: "/usr/bin/tool", auto: "/usr/bin/tool", override: null };
const entries: HarnessSettingsEntry[] = ["claude", "codex", "omp", "opencode", "pi", "agy"].map((id) => ({ harnessId: id, displayName: id, transport: id === "pi" ? "native_process" : "acp", detected: id !== "opencode", runnable: id !== "opencode" && id !== "pi", version: "1", launchNote: null, executable: field, launcher: id === "claude" || id === "codex" ? field : null }));

test("[ADR-0033.D1] harness card skeletons are shown until inventory loads", async () => {
  const { promise, resolve } = Promise.withResolvers<HarnessSettingsEntry[]>();
  ipc.handler = async (command) => {
    if (command === "harness_settings_list") return promise;
    if (command === "settings_get_all") return {};
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  const loading = node.querySelector('[role="status"][aria-label="Loading harnesses"]');
  expect(loading?.getAttribute("aria-busy")).toBe("true");
  expect(loading?.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
  await act(async () => { resolve([]); });
  expect(node.querySelector('[aria-label="Loading harnesses"]')).toBeNull();
  expect(node.textContent).toContain("No harnesses detected.");
  await act(async () => root.unmount()); node.remove();
});

async function mount(onChanged?: () => void) {
  const probes: string[] = [];
  ipc.handler = async (command, args) => {
    if (command === "settings_get_all") return {};
    if (command === "harness_settings_list") return entries;
    if (command === "auth_status") { probes.push(String(args?.harnessId)); return { state: "authenticated" }; }
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section onHarnessesChanged={onChanged} />); });
  return { node, root, probes };
}

test("[ADR-0033.D1] cards include all supported adapters and only probe detected authentication", async () => {
  const { node, root, probes } = await mount();
  for (const entry of entries) expect(node.textContent).toContain(entry.displayName);
  expect(node.textContent).toContain("Not found");
  await act(async () => { node.querySelector<HTMLButtonElement>('button[aria-label="Select pi"]')!.click(); });
  expect(node.textContent).toContain("Native process");
  expect(node.querySelector('input[aria-label="Model ID for pi"]')!.closest("fieldset")!.disabled).toBe(true);
  expect(probes).not.toContain("opencode"); expect(probes).toContain("claude");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0033.D3] launcher controls are disclosed only for wrapped adapters", async () => {
  const { node, root } = await mount();
  const findLauncherDisclosure = () =>
    Array.from(node.querySelectorAll("details")).find((item) => item.querySelector("summary")?.textContent?.includes("adapter launcher"));
  const claudeDisclosure = findLauncherDisclosure()!;
  expect(claudeDisclosure).toBeTruthy();
  expect(claudeDisclosure.open).toBe(false);
  await act(async () => { claudeDisclosure.querySelector("summary")!.click(); });
  expect(claudeDisclosure.open).toBe(true);
  expect(claudeDisclosure.textContent).toContain("Launcher");
  await act(async () => { node.querySelector<HTMLButtonElement>('button[aria-label="Select opencode"]')!.click(); });
  expect(findLauncherDisclosure()).toBeUndefined();
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0033.D3] a failed launcher probe preserves the previous path", async () => {
  let changed = 0;
  const { node, root } = await mount(() => { changed++; });
  let checked = "";
  ipc.handler = async (command, args) => {
    if (command === "harness_path_set") { checked = String(args?.path); throw new Error("Version probe failed. Nothing was saved."); }
    throw new Error(`Unexpected command ${command}`);
  };
  const details = Array.from(node.querySelectorAll("details")).find((item) => item.querySelector("summary")?.textContent?.includes("adapter launcher"))!;
  await act(async () => { details.querySelector("summary")!.click(); });
  const input = node.querySelector("#claude-launcher") as HTMLInputElement;
  await act(async () => { input.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "/bad/launcher"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { input.blur(); });
  expect(checked).toBe("/bad/launcher"); expect(input.value).toBe("/usr/bin/tool");
  expect(details.textContent).toContain("Version probe failed"); expect(changed).toBe(0);
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D3] model effort defaults are saved and removable", async () => {
  const { node, root } = await mount();
  const writes: unknown[] = [];
  ipc.handler = async (command, args) => { if (command === "settings_set") { writes.push(args); return null; } throw new Error(`Unexpected command ${command}`); };
  const input = node.querySelector('input[aria-label="Model ID for claude"]') as HTMLInputElement;
  const details = input.closest("details")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "model-a"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { Array.from(details.querySelectorAll("button")).find((button) => button.textContent === "Save model default")!.click(); });
  expect(writes[0]).toEqual({ key: "harness.model_efforts", value: '{"claude":{"model-a":"medium"}}' });
  expect(details.textContent).toContain("model-a: medium");
  await act(async () => { details.querySelector<HTMLButtonElement>('button[aria-label="Remove effort default for model-a"]')!.click(); });
  expect(writes[1]).toEqual({ key: "harness.model_efforts", value: "{}" });
  expect(details.textContent).not.toContain("model-a: medium");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D3] a failed preference load cannot overwrite model defaults", async () => {
  const gate = Promise.withResolvers<never>();
  const writes: string[] = []; let reads = 0;
  ipc.handler = async (command) => {
    if (command === "settings_get_all") return ++reads === 1 ? gate.promise : { "harness.claude.effort": "high" };
    if (command === "harness_settings_list") return entries;
    if (command === "auth_status") return { state: "authenticated" };
    writes.push(command); return null;
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  const input = node.querySelector<HTMLInputElement>('input[aria-label="Model ID for claude"]')!;
  expect(input.disabled).toBe(true);
  await act(async () => { gate.reject(new Error("settings unavailable")); await gate.promise.catch(() => {}); });
  expect(input.disabled).toBe(true); expect(node.textContent).toContain("settings unavailable"); expect(writes).not.toContain("settings_set");
  await act(async () => { Array.from(node.querySelectorAll("button")).find((button) => button.textContent === "Retry loading harness settings")!.click(); });
  expect(input.disabled).toBe(false); expect(node.querySelector<HTMLSelectElement>('select[aria-label="Default effort for claude"]')!.value).toBe("high");
  expect(node.textContent).not.toContain("settings unavailable"); expect(writes).not.toContain("settings_set");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D3] a detected harness lists its real models for configuration", async () => {
  const { node, root } = await mount();
  ipc.handler = async (command, args) => {
    if (command === "agent_list_models") { expect(args).toEqual({ harness: "claude", refresh: true }); return { models: [{ id: "model-a", name: "Model A" }], currentModel: null, status: "ready", note: null, effort: null }; }
    throw new Error(`Unexpected command ${command}`);
  };
  const input = node.querySelector<HTMLInputElement>('input[aria-label="Model ID for claude"]')!;
  const card = input.closest("fieldset")!;
  await act(async () => { Array.from(card.querySelectorAll("button")).find((button) => button.textContent === "List models")!.click(); });
  await act(async () => { Array.from(card.querySelectorAll("button")).find((button) => button.textContent === "Model A")!.click(); });
  expect(input.value).toBe("model-a");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D3] model discovery distinguishes authentication and timeout from an empty catalog", async () => {
  const { node, root } = await mount();
  let status = "auth_required";
  ipc.handler = async (command) => {
    if (command === "agent_list_models") return { models: [], currentModel: null, status, note: null, effort: null };
    throw new Error(`Unexpected command ${command}`);
  };
  const card = node.querySelector<HTMLInputElement>('input[aria-label="Model ID for claude"]')!.closest("fieldset")!;
  const list = Array.from(card.querySelectorAll("button")).find((button) => button.textContent === "List models")!;
  await act(async () => { list.click(); });
  expect(card.textContent).toContain("Sign in to list models.");
  status = "timeout";
  await act(async () => { list.click(); });
  expect(card.textContent).toContain("Model discovery timed out.");
  expect(card.textContent).not.toContain("No models advertised.");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D3] rechecking detection clears the previous model list", async () => {
  const { node, root } = await mount();
  ipc.handler = async (command) => {
    if (command === "agent_list_models") return { models: [{ id: "old", name: "Old model" }], currentModel: null, status: "ready", note: null, effort: null };
    if (command === "harness_settings_list") return entries;
    if (command === "auth_status") return { state: "authenticated" };
    throw new Error(`Unexpected command ${command}`);
  };
  const input = node.querySelector<HTMLInputElement>('input[aria-label="Model ID for claude"]')!;
  const fieldset = input.closest("fieldset")!;
  await act(async () => { Array.from(fieldset.querySelectorAll("button")).find((button) => button.textContent === "List models")!.click(); });
  expect(fieldset.textContent).toContain("Old model");
  const recheck = Array.from(node.querySelectorAll("button")).find((button) => button.textContent === "Re-check detection and authentication")!;
  await act(async () => { recheck.click(); });
  expect(fieldset.textContent).not.toContain("Old model");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0033.D1] failed harness detection can be retried", async () => {
  let detections = 0;
  ipc.handler = async (command) => {
    if (command === "settings_get_all") return {};
    if (command === "harness_settings_list") { if (++detections === 1) throw new Error("detection failed"); return entries; }
    if (command === "auth_status") return { state: "authenticated" };
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  expect(node.textContent).toContain("detection failed");
  await act(async () => { Array.from(node.querySelectorAll("button")).find((button) => button.textContent === "Retry detection")!.click(); });
  expect(node.textContent).toContain("claude"); expect(node.textContent).not.toContain("detection failed");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0045.D4] an advertised effort becomes a storable default and model default", async () => {
  const { node, root } = await mount();
  const writes: unknown[] = [];
  ipc.handler = async (command, args) => {
    if (command === "agent_list_models") return { models: [{ id: "gemini-4-neon-low", name: "Gemini 4 Neon Low" }], currentModel: null, status: "ready", note: null, effort: { configId: "thought_level", kind: "select", current: "xhigh", options: [{ id: "low", name: "Low", description: null }, { id: "xhigh", name: "Extra high", description: null }] } };
    if (command === "settings_set") { writes.push(args); return null; }
    throw new Error(`Unexpected command ${command}`);
  };
  await act(async () => { node.querySelector<HTMLButtonElement>('button[aria-label="Select agy"]')!.click(); });
  const card = node.querySelector('input[aria-label="Model ID for agy"]')!.closest("fieldset")!;
  const listModels = Array.from(card.querySelectorAll("button")).find((button) => button.textContent === "List models")!;
  await act(async () => { listModels.click(); });
  const select = node.querySelector<HTMLSelectElement>('select[aria-label="Default effort for agy"]')!;
  expect(Array.from(select.options).map((option) => option.value)).toContain("xhigh");
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, "xhigh"); select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(writes).toEqual([{ key: "harness.agy.effort", value: "xhigh" }]);
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0045.D4] a stored per-model effort above high is accepted on load", async () => {
  ipc.handler = async (command) => {
    if (command === "settings_get_all") return { "harness.model_efforts": '{"agy":{"gemini-4-neon-low":"xhigh"}}' };
    if (command === "harness_settings_list") return entries;
    if (command === "auth_status") return { state: "authenticated" };
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  await act(async () => { node.querySelector<HTMLButtonElement>('button[aria-label="Select agy"]')!.click(); });
  expect(node.textContent).toContain("gemini-4-neon-low: xhigh");
  expect(node.textContent).not.toContain("Invalid model effort preferences");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0077.D1] master-detail rail switches the active harness detail pane", async () => {
  const { node, root } = await mount();
  expect(node.querySelector('button[aria-label="Select claude"]')?.getAttribute("aria-pressed")).toBe("true");
  expect(node.querySelector('select[aria-label="Default effort for claude"]')).not.toBeNull();
  expect(node.querySelector('select[aria-label="Default effort for codex"]')).toBeNull();
  await act(async () => { node.querySelector<HTMLButtonElement>('button[aria-label="Select codex"]')!.click(); });
  expect(node.querySelector('button[aria-label="Select codex"]')?.getAttribute("aria-pressed")).toBe("true");
  expect(node.querySelector('select[aria-label="Default effort for codex"]')).not.toBeNull();
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0077.D2] models and connection disclosures start collapsed by default", async () => {
  const { node, root } = await mount();
  const details = Array.from(node.querySelectorAll("details"));
  const modelsDetails = details.find((d) => d.querySelector("summary")?.textContent?.includes("Models & per-model effort"));
  const connectionDetails = details.find((d) => d.querySelector("summary")?.textContent?.includes("Connection & paths"));
  expect(modelsDetails?.open).toBe(false);
  expect(connectionDetails?.open).toBe(false);
  await act(async () => root.unmount()); node.remove();
});
