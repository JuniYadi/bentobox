import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { HandoffModal as HandoffModalType, HandoffSelection } from "./HandoffModal";
import type { createRoot as CreateRootType } from "react-dom/client";
import type { PlanTask } from "@/features/session/types";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
mock.module("@tauri-apps/api/core", () => ({
  transformCallback: () => 1,
  invoke: (cmd: string, args: { handoff: { goal: string; files: { path: string }[]; constraints: string[] } }) => cmd === "handoff_preview" ? Promise.resolve(`${args.handoff.goal}\n${args.handoff.files.map((f) => f.path).join("\n") || "No files selected"}\n${args.handoff.constraints.join("\n")}`) : Promise.resolve(),
}));
let root: Root | undefined;
let container: HTMLDivElement;
let HandoffModal: typeof HandoffModalType;
let createRoot: typeof CreateRootType;
// Load React DOM and the modal after DOM registration and IPC mocking.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ HandoffModal } = await import("./HandoffModal")); });
afterEach(async () => { if (root) await act(async () => root?.unmount()); root = undefined; container?.remove(); });
afterAll(async () => { await GlobalRegistrator.unregister(); });
const task: PlanTask = { id: "task-1", title: "Detect agent binaries", team: "Core", harness: "omp", worktree: true, files: ["src/runner.ts"], dependencies: [], estimated_tokens: 1500, status: "completed" };
const harnesses = [{ executable_path: "omp", runnable: true, launch_note: null, capabilities: { harness_id: "omp", display_name: "Omp", executable: "omp", transport: "acp" as const, transport_args: [], binary_version: null, models: [], effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] } }];
async function mount(onSubmit: (data: HandoffSelection) => Promise<void>, onClose = () => {}) {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(<HandoffModal task={task} sourceSessionId={1} isOpen onClose={onClose} sessions={[{ id: 1, title: "Source" }, { id: 2, title: "Target" }]} harnesses={harnesses} onSubmit={onSubmit} />));
}
async function fill() {
  const areas = container.querySelectorAll("textarea");
  const values = ["No redesign", "Keep focused", "bun test"];
  const inputs = [areas[0], areas[1], container.querySelector<HTMLInputElement>("#acceptance")!];
  for (let i = 0; i < inputs.length; i++) await act(async () => { const proto = inputs[i] instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(inputs[i], values[i]); inputs[i].dispatchEvent(new Event("input", { bubbles: true })); });
}
test("[ADR-0038.D5] preview reacts to file selection and constraints", async () => {
  await mount(async () => {});
  expect(container.querySelector("#preview")?.textContent).toContain("src/runner.ts");
  await act(async () => (container.querySelector('#files-list input') as HTMLInputElement).click());
  expect(container.querySelector("#preview")?.textContent).toContain("No files selected");
  await act(async () => { const area = container.querySelector<HTMLTextAreaElement>("#constraints")!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "Strict testing"); area.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(container.querySelector("#preview")?.textContent).toContain("Strict testing");
});
test("[ADR-0038.D5] submits selected target and structured context then closes", async () => {
  const submit = mock(async (_data: HandoffSelection) => {}); let closed = false;
  await mount(submit, () => { closed = true; });
  const target = container.querySelector<HTMLSelectElement>('[aria-label="Target session"]')!;
  expect(target.textContent).not.toContain("Source");
  expect(target.textContent).toContain("New session");
  await act(async () => { target.value = "2"; target.dispatchEvent(new Event("change", { bubbles: true })); });
  await fill();
  await act(async () => container.querySelector<HTMLButtonElement>("#handoff-submit")!.click());
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit.mock.calls[0][0]).toMatchObject({ targetSessionId: 2, harness: "omp", model: null, handoff: { non_goals: ["No redesign"], constraints: ["Keep focused"], acceptance_commands: ["bun test"], files: [{ path: "src/runner.ts" }] } });
  expect(closed).toBe(true);
});
test("[ADR-0038.D5] backend failure remains visible inside open modal", async () => {
  let closed = false;
  await mount(async () => { throw new Error("source has uncommitted changes"); }, () => { closed = true; });
  await fill();
  await act(async () => container.querySelector<HTMLButtonElement>("#handoff-submit")!.click());
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("source has uncommitted changes");
  expect(closed).toBe(false);
});
