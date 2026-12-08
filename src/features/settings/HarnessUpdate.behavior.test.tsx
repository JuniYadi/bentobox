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
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ HarnessesSection: Section } = await import("./HarnessesSection")); });
afterEach(() => { ipc.handler = async () => null; });
afterAll(() => GlobalRegistrator.unregister());

const field = { effective: "/usr/bin/tool", auto: "/usr/bin/tool", override: null };
const missing = { effective: null, auto: null, override: null };
const entry = (id: string, detected: boolean): HarnessSettingsEntry => ({ harnessId: id, displayName: id, transport: "acp", detected, runnable: detected, version: detected ? "2.1.334" : null, launchNote: null, executable: detected ? field : missing, launcher: null });
const entries = [entry("claude", true), entry("codex", false), entry("agy", false)];
const info = [{ harnessId: "claude", installed: "2.1.334", latest: "2.1.340", updateAvailable: true }];
const npm = { manager: "npm", command: "npm install -g @openai/codex@latest", available: true, recommended: true };
const bun = { manager: "bun", command: "bun add -g @openai/codex@latest", available: true, recommended: false };

async function mount(settings: Record<string, unknown>, plans: Record<string, unknown>, calls: Array<[string, unknown]> = []) {
  ipc.handler = async (command, args) => {
    calls.push([command, args]);
    if (command === "settings_get_all") return settings;
    if (command === "harness_settings_list") return entries;
    if (command === "auth_status") return { state: "authenticated" };
    if (command === "harness_check_updates") return info;
    if (command === "harness_install_options") { const plan = plans[String(args?.harnessId)]; if (!plan) throw new Error("No install command is known for this harness"); return plan; }
    if (command === "harness_install_run" || command === "settings_set") return null;
    throw new Error(`Unexpected command ${command}`);
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section />); });
  return { node, root, calls };
}
const cleanup = async (root: { unmount(): void }, node: HTMLElement) => { await act(async () => root.unmount()); node.remove(); };

test("[ADR-0055.D3] no update request is made while the setting is off", async () => {
  const { node, root, calls } = await mount({}, {});
  expect(calls.some(([command]) => command === "harness_check_updates")).toBe(false);
  expect(node.textContent).not.toContain("Update available");
  expect((node.querySelector('input[aria-label="Check for harness updates"]') as HTMLInputElement).checked).toBe(false);
  await cleanup(root, node);
});

test("[ADR-0055.D1] an opted-in check shows the version change and Update runs the registry command", async () => {
  const plan = { update: true, options: [{ manager: "native", command: "claude update", available: true, recommended: true }, { manager: "npm", command: "npm install -g @anthropic-ai/claude-code@latest", available: true, recommended: false }] };
  const { node, root, calls } = await mount({ "harness.update_check": true }, { claude: plan });
  expect(node.textContent).toContain("v2.1.334 → v2.1.340");
  expect(node.textContent).toContain("claude update");
  expect(node.textContent).not.toContain("npm install -g @anthropic-ai/claude-code");
  const button = Array.from(node.querySelectorAll("button")).find((b) => b.textContent === "Update")!;
  await act(async () => { button.click(); });
  expect(calls).toContainEqual(["harness_install_run", { harnessId: "claude", manager: "native" }]);
  expect(node.textContent).toContain("Terminal opened");
  await cleanup(root, node);
});

test("[ADR-0055.D2] a harness that was not found offers Install with npm preselected, and unknown ones offer nothing", async () => {
  const { node, root, calls } = await mount({}, { codex: { update: false, options: [npm, bun] } });
  await act(async () => { node.querySelector<HTMLButtonElement>('button[aria-label="Select codex"]')!.click(); });
  expect(node.textContent).toContain("npm install -g @openai/codex@latest");
  expect((node.querySelector('input[name="manager-codex"][type="radio"]:checked') as HTMLInputElement | null)).not.toBeNull();
  await act(async () => { (node.querySelector('input[name="manager-codex"]:not(:checked)') as HTMLInputElement).click(); });
  await act(async () => { Array.from(node.querySelectorAll("button")).find((b) => b.textContent === "Install")!.click(); });
  expect(calls).toContainEqual(["harness_install_run", { harnessId: "codex", manager: "bun" }]);
  await act(async () => { node.querySelector<HTMLButtonElement>('button[aria-label="Select agy"]')!.click(); });
  expect(node.querySelector('[aria-label="Install agy"]')).toBeNull();
  await cleanup(root, node);
});

test("[ADR-0055.D2] an unknown package manager shows the command with Copy and no Update button", async () => {
  const plan = { update: true, options: [{ ...npm, command: "npm install -g @anthropic-ai/claude-code@latest", recommended: false }] };
  const { node, root } = await mount({ "harness.update_check": true }, { claude: plan });
  expect(node.textContent).toContain("Run this yourself:");
  const labels = Array.from(node.querySelectorAll("button")).map((b) => b.textContent);
  expect(labels).toContain("Copy");
  expect(labels).not.toContain("Update");
  await cleanup(root, node);
});

test("[ADR-0055.D3] turning the setting on saves it and runs the check", async () => {
  const { node, root, calls } = await mount({}, {});
  await act(async () => { (node.querySelector('input[aria-label="Check for harness updates"]') as HTMLInputElement).click(); });
  expect(calls).toContainEqual(["settings_set", { key: "harness.update_check", value: true }]);
  expect(calls.some(([command]) => command === "harness_check_updates")).toBe(true);
  await cleanup(root, node);
});
