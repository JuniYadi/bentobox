import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";
import type { TeamsSection as SectionType, TeamsSectionController } from "./TeamsSection";
import { ipc } from "../settings/test-ipc";

GlobalRegistrator.register();
let Section: typeof SectionType;
let createRoot: typeof CreateRoot;
// Install the IPC fixture before loading the component.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ TeamsSection: Section } = await import("./TeamsSection")); });
afterEach(() => { ipc.handler = async () => null; });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0030.D2] an empty preview cannot be applied", async () => {
  const calls: string[] = [];
  ipc.handler = async (command) => { calls.push(command); return []; };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  let controller: TeamsSectionController | undefined;
  await act(async () => { root.render(<Section initialTeams={[]} initialSubscriptions={[]} initialPreview={[]} initialDefaultEffort="medium" initialUnavailableAction="ask" onStateReady={(value) => { controller = value; }} />); });
  const apply = Array.from(node.querySelectorAll("button")).find((button) => button.textContent === "Apply")!;
  expect(node.textContent).toContain("No suggested changes."); expect(apply.disabled).toBe(true);
  await act(async () => { await controller!.applyPreview(); });
  expect(calls).not.toContain("teams_apply_generated");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D2] an out-of-range fallback depth cannot generate a preview", async () => {
  const calls: string[] = []; ipc.handler = async (command) => { calls.push(command); return []; };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section initialTeams={[]} initialSubscriptions={[]} initialDefaultEffort="medium" initialUnavailableAction="ask" />); });
  const depth = node.querySelector('input[aria-label="Max fallback depth"]') as HTMLInputElement;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(depth, "11"); depth.dispatchEvent(new Event("input", { bubbles: true })); });
  const generate = Array.from(node.querySelectorAll("button")).find((button) => button.textContent === "Generate teams")!;
  expect(generate.disabled).toBe(true);
  expect(node.textContent).toContain("Fallback depth must be an integer from 1 to 10.");
  await act(async () => { generate.click(); });
  expect(calls).not.toContain("teams_generate_preview");
  await act(async () => root.unmount()); node.remove();
});
