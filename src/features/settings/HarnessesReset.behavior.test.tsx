import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";
import type { HarnessesSection as SectionType } from "./HarnessesSection";
import type { HarnessSettingsEntry } from "../harness-paths/api";
import { ipc } from "./test-ipc";

GlobalRegistrator.register();
const entry: HarnessSettingsEntry = { harnessId: "claude", displayName: "Claude Code", transport: "acp", detected: true, runnable: true, version: "1", launchNote: null, executable: { effective: "/custom", auto: "/auto", override: "/custom" }, launcher: null };
let probes = 0;
let Section: typeof SectionType;
let createRoot: typeof CreateRoot;
// Module mocks must be installed before loading the component.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ HarnessesSection: Section } = await import("./HarnessesSection")); });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => { ipc.handler = async () => null; });

test("[ADR-0033.D2] reset restores auto detection and invalidates catalogs while refreshing auth", async () => {
  ipc.handler = async (command) => {
    if (command === "settings_get_all") return {};
    if (command === "harness_settings_list") return [entry];
    if (command === "harness_path_clear") return { ...entry, executable: { effective: "/auto", auto: "/auto", override: null } };
    if (command === "auth_status") { probes++; return { state: "authenticated" }; }
    return null;
  };
  const node = document.createElement("div"); document.body.appendChild(node);
  const root = createRoot(node); let invalidations = 0;
  await act(async () => { root.render(<Section onHarnessesChanged={() => { invalidations++; }} />); });
  const before = probes;
  await act(async () => { Array.from(node.querySelectorAll("button")).find((button) => button.textContent === "Reset")!.click(); });
  expect(invalidations).toBe(1);
  expect(probes).toBeGreaterThan(before);
  expect(node.textContent).toContain("Auto");
  expect((node.querySelector("#claude-executable") as HTMLInputElement).value).toBe("/auto");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0033.D2] resetting a path rejects an in-flight old model catalog", async () => {
  const gate = Promise.withResolvers<unknown>();
  ipc.handler = async (command) => {
    if (command === "settings_get_all") return {};
    if (command === "harness_settings_list") return [entry];
    if (command === "agent_list_models") return gate.promise;
    if (command === "harness_path_clear") return { ...entry, executable: { effective: "/auto", auto: "/auto", override: null } };
    if (command === "auth_status") return { state: "authenticated" };
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  await act(async () => { Array.from(node.querySelectorAll("button")).find((button) => button.textContent === "List models")!.click(); });
  await act(async () => { Array.from(node.querySelectorAll("button")).find((button) => button.textContent === "Reset")!.click(); });
  await act(async () => { gate.resolve({ models: [{ id: "stale", name: "Old model" }], currentModel: null, status: "ready", note: null, effort: null }); await gate.promise; });
  expect(node.textContent).not.toContain("Old model");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0033.D2] Browse cancellation preserves the path while dialog failures are displayed", async () => {
  let dialogResult: "cancel" | "error" | "selected" = "cancel";
  const saved: unknown[] = [];
  ipc.handler = async (command, args) => {
    if (command === "settings_get_all") return {};
    if (command === "harness_settings_list") return [entry];
    if (command === "plugin:dialog|open") {
      if (dialogResult === "error") throw new Error("Dialog unavailable");
      return dialogResult === "cancel" ? null : "/chosen";
    }
    if (command === "harness_path_set") { saved.push(args); return { ...entry, executable: { ...entry.executable, effective: "/chosen", override: "/chosen" } }; }
    if (command === "auth_status") return { state: "authenticated" };
    return null;
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  const browse = Array.from(node.querySelectorAll("button")).find((button) => button.textContent === "Browse…")!;
  const input = node.querySelector<HTMLInputElement>("#claude-executable")!;
  await act(async () => { browse.click(); });
  expect(input.value).toBe("/custom");
  expect(saved).toHaveLength(0);
  expect(node.textContent).not.toContain("Unable to open file browser");
  dialogResult = "error";
  await act(async () => { browse.click(); });
  expect(node.textContent).toContain("Unable to open file browser: Dialog unavailable");
  expect(input.value).toBe("/custom");
  expect(saved).toHaveLength(0);
  dialogResult = "selected";
  await act(async () => { browse.click(); });
  expect(saved).toHaveLength(1);
  expect(input.value).toBe("/chosen");
  expect(node.textContent).not.toContain("Dialog unavailable");
  await act(async () => root.unmount()); node.remove();
});
