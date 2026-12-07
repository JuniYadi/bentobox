import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { GitHubPanel as PanelType } from "./GitHubPanel";
import type { SettingsView as SettingsType } from "../settings/SettingsView";
import type { GhStatus } from "./api";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// Load original module exports before mock.module replaces the IPC boundary for test isolation.
const core = await import("@tauri-apps/api/core");
mock.module("@tauri-apps/api/core", () => ({
  ...core,
  invoke: async (command: string) => {
    if (command === "settings_get_all") return {};
    return null;
  },
}));
let createRoot: typeof CreateRootType;
let GitHubPanel: typeof PanelType;
let SettingsView: typeof SettingsType;
beforeAll(async () => {
  // Load React DOM only after registering the test document.
  ({ createRoot } = await import("react-dom/client"));
  ({ GitHubPanel } = await import("./GitHubPanel"));
  ({ SettingsView } = await import("../settings/SettingsView"));
});
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(async () => { if (root) await act(async () => root?.unmount()); root = undefined; container?.remove(); });
afterAll(async () => { await GlobalRegistrator.unregister(); });

test("[ADR-0026.D1] GitHub panel replaces loading with a rejected status error", async () => {
  localStorage.clear();
  const status = Promise.withResolvers<GhStatus>();
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<GitHubPanel sessionId={1} checkStatus={() => status.promise} />); });
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="New GitHub tab"]')!.click(); });
  expect(container.querySelector('[aria-label="Loading GitHub items"]')).not.toBeNull();
  await act(async () => { status.reject(new Error("status failed")); await status.promise.catch(() => {}); });
  expect(container.textContent).toContain("status failed");
  expect(container.querySelector('[aria-label="Loading GitHub items"]')).toBeNull();
});

test("[ADR-0026.D1] settings displays a rejected GitHub status", async () => {
  const status = Promise.withResolvers<GhStatus>();
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<SettingsView onClose={() => {}} checkStatus={() => status.promise} />); });
  const button = [...container.querySelectorAll("button")].find((element) => element.textContent === "GitHub");
  expect(button).toBeDefined();
  expect(button!.disabled).toBe(true);
  expect(button!.title).toBe("Checking GitHub CLI");
  await act(async () => { status.reject(new Error("status failed")); await status.promise.catch(() => {}); });
  await act(async () => { button!.click(); });
  expect(container.textContent).toContain("GitHub status unavailable: status failed");
  expect(container.textContent).not.toContain("Checking GitHub CLI");
});
