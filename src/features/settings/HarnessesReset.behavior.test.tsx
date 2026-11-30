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
