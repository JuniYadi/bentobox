import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";
import type { TeamsSection as SectionType, TeamsSectionController } from "./TeamsSection";
import { ipc } from "../settings/test-ipc";

GlobalRegistrator.register();
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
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

test("[ADR-0030.D2] a successful retry clears the previous team operation error", async () => {
  let attempts = 0;
  ipc.handler = async (command) => {
    if (command === "teams_generate_preview" && ++attempts === 1) throw new Error("Generation failed");
    return [];
  };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  let controller: TeamsSectionController | undefined;
  await act(async () => { root.render(<Section initialTeams={[]} initialSubscriptions={[]} initialDefaultEffort="medium" initialUnavailableAction="ask" onStateReady={(value) => { controller = value; }} />); });
  await act(async () => { await controller!.generatePreview(); });
  expect(node.querySelector('[role="alert"]')?.textContent).toContain("Generation failed");
  await act(async () => { await controller!.generatePreview(); });
  expect(node.textContent).not.toContain("Generation failed");
  expect(node.textContent).toContain("No suggested changes.");
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D2] saved missing harness and model stay selected without inventing catalog entries", async () => {
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  const team = { id: "one", name: "one", role: "orchestrator" as const, isDefault: false, steps: [
    { harness: "missing-harness", model: "saved-model", effort: null },
    { harness: "present", model: "missing-model", effort: null },
  ] };
  const harness = { capabilities: { harness_id: "present", display_name: "Present", executable: "present", transport: "acp" as const, transport_args: [], binary_version: null, models: null, effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] }, executable_path: "present", runnable: true, launch_note: null };
  await act(async () => { root.render(<Section initialTeams={[team]} initialSubscriptions={[{ harness, auth: null, models: ["available-model"] }]} initialDefaultEffort="medium" initialUnavailableAction="ask" />); });
  const harnessSelect = node.querySelector('select[aria-label="Step 1 harness"]') as HTMLSelectElement;
  const unknownModel = node.querySelector('select[aria-label="Step 1 model"]') as HTMLSelectElement;
  const missingModel = node.querySelector('select[aria-label="Step 2 model"]') as HTMLSelectElement;
  expect(harnessSelect.value).toBe("missing-harness");
  expect(harnessSelect.selectedOptions[0].textContent).toContain("not detected");
  expect(unknownModel.value).toBe("saved-model");
  expect(unknownModel.selectedOptions[0].textContent).toContain("availability unknown");
  expect(missingModel.value).toBe("missing-model");
  expect(missingModel.selectedOptions[0].textContent).toContain("unavailable");
  expect(Array.from(missingModel.options).some((option) => option.value === "available-model")).toBe(true);
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0030.D2] failed model probes leave saved model availability unknown", async () => {
  const harness = (id: string) => ({ capabilities: { harness_id: id, display_name: id, executable: id, transport: "acp" as const, transport_args: [], binary_version: null, models: null, effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] }, executable_path: id, runnable: true, launch_note: null });
  const calls: string[] = [];
  ipc.handler = async (command, args) => {
    if (command === "list_detected_harnesses") return [harness("failed"), harness("empty")];
    if (command === "agent_list_models") {
      calls.push(args!.harness as string);
      if (args!.harness === "failed") throw new Error("Catalog fetch failed");
      return { models: [], currentModel: null, status: "ready", note: null, effort: null };
    }
    return null;
  };
  const team = { id: "one", name: "one", role: "orchestrator" as const, isDefault: false, steps: [
    { harness: "failed", model: "saved-model", effort: null },
    { harness: "empty", model: "other-model", effort: null },
  ] };
  const node = document.createElement("div"); document.body.appendChild(node); const root = createRoot(node);
  await act(async () => { root.render(<Section initialTeams={[team]} initialDefaultEffort="medium" initialUnavailableAction="ask" />); });
  const failedModel = node.querySelector('select[aria-label="Step 1 model"]') as HTMLSelectElement;
  const emptyModel = node.querySelector('select[aria-label="Step 2 model"]') as HTMLSelectElement;
  expect(calls.sort()).toEqual(["empty", "failed"]);
  expect(failedModel.value).toBe("saved-model");
  expect(failedModel.selectedOptions[0].textContent).toBe("saved-model (availability unknown)");
  expect(emptyModel.value).toBe("other-model");
  expect(emptyModel.selectedOptions[0].textContent).toBe("other-model (unavailable)");
  await act(async () => root.unmount()); node.remove();
});
