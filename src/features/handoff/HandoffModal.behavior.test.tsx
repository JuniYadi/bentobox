import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { HandoffModal as HandoffModalType, HandoffSelection } from "./HandoffModal";
import type { createRoot as CreateRootType } from "react-dom/client";
import type { PlanTask } from "@/features/session/types";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let changedFiles = Promise.resolve(["src/changed.ts", "src/extra.ts"]);
const changedFileRequests: { sourceSessionId: number; taskId: string }[] = [];
mock.module("@tauri-apps/api/core", () => ({
  transformCallback: () => 1,
  invoke: (cmd: string, args: { sourceSessionId: number; taskId: string; handoff: { goal: string; files: { path: string }[]; constraints: string[] } }) => {
    if (cmd === "handoff_changed_files") { changedFileRequests.push({ sourceSessionId: args.sourceSessionId, taskId: args.taskId }); return changedFiles; }
    return cmd === "handoff_preview" ? Promise.resolve(`${args.handoff.goal}\n${args.handoff.files.map((f) => f.path).join("\n") || "No files selected"}\n${args.handoff.constraints.join("\n")}`) : Promise.resolve();
  },
}));
let root: Root | undefined;
let container: HTMLDivElement;
let HandoffModal: typeof HandoffModalType;
let createRoot: typeof CreateRootType;
// Load React DOM and the modal after DOM registration and IPC mocking.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ HandoffModal } = await import("./HandoffModal")); });
afterEach(async () => { if (root) await act(async () => root?.unmount()); root = undefined; container?.remove(); changedFiles = Promise.resolve(["src/changed.ts", "src/extra.ts"]); changedFileRequests.length = 0; });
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
  expect(changedFileRequests).toEqual([{ sourceSessionId: 1, taskId: "task-1" }]);
  expect(container.querySelector("#preview")?.textContent).toContain("src/changed.ts");
  expect(container.querySelector("#files-list")?.textContent).not.toContain("src/runner.ts");
  for (const checkbox of container.querySelectorAll<HTMLInputElement>('#files-list input')) await act(async () => checkbox.click());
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
  await act(async () => container.querySelectorAll<HTMLInputElement>('#files-list input')[1].click());
  await fill();
  await act(async () => container.querySelector<HTMLButtonElement>("#handoff-submit")!.click());
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit.mock.calls[0][0]).toMatchObject({ targetSessionId: 2, harness: "omp", model: null, handoff: { non_goals: ["No redesign"], constraints: ["Keep focused"], acceptance_commands: ["bun test"], files: [{ path: "src/changed.ts" }] } });
  expect(submit.mock.calls[0][0].handoff.files).toEqual([{ path: "src/changed.ts", lines: null }]);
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

test("[ADR-0038.D5] loading and failed changed-file requests prevent submission", async () => {
  const gate = Promise.withResolvers<string[]>();
  changedFiles = gate.promise;
  await mount(async () => {});
  await fill();
  expect(container.textContent).toContain("Loading changed files");
  expect(container.querySelector<HTMLButtonElement>("#handoff-submit")!.disabled).toBe(true);
  await act(async () => { gate.reject(new Error("diff unavailable")); await gate.promise.catch(() => {}); });
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("diff unavailable");
  expect(container.querySelector<HTMLButtonElement>("#handoff-submit")!.disabled).toBe(true);
  expect(container.querySelectorAll('#files-list input')).toHaveLength(0);
});

test("[ADR-0038.D5] stale file results cannot replace the reopened modal list", async () => {
  const gate = Promise.withResolvers<string[]>();
  changedFiles = gate.promise;
  await mount(async () => {});
  await act(async () => root!.render(<HandoffModal task={task} sourceSessionId={1} isOpen={false} onClose={() => {}} />));
  changedFiles = Promise.resolve(["src/fresh.ts"]);
  await act(async () => root!.render(<HandoffModal task={task} sourceSessionId={1} isOpen onClose={() => {}} />));
  await act(async () => { gate.resolve(["src/stale.ts"]); await gate.promise; });
  expect(container.querySelector("#files-list")?.textContent).toContain("src/fresh.ts");
  expect(container.querySelector("#files-list")?.textContent).not.toContain("src/stale.ts");
});

test("[ADR-0038.D5] reopening a handoff resets the user's selections and input", async () => {
  await mount(async () => {});
  await fill();
  const target = container.querySelector<HTMLSelectElement>('[aria-label="Target session"]')!;
  await act(async () => { target.value = "2"; target.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => container.querySelector<HTMLInputElement>('#files-list input')!.click());
  await act(async () => root!.render(<HandoffModal task={task} sourceSessionId={1} isOpen={false} onClose={() => {}} />));
  await act(async () => root!.render(<HandoffModal task={task} sourceSessionId={1} isOpen onClose={() => {}} sessions={[{ id: 1, title: "Source" }, { id: 2, title: "Target" }]} harnesses={harnesses} onSubmit={async () => {}} />));
  expect(container.querySelector<HTMLSelectElement>('[aria-label="Target session"]')!.value).toBe("");
  expect(container.querySelectorAll("textarea")[0].value).toBe("");
  expect(container.querySelector<HTMLTextAreaElement>("#constraints")!.value).toBe("");
  expect(container.querySelector<HTMLInputElement>("#acceptance")!.value).toBe("");
  expect(Array.from(container.querySelectorAll<HTMLInputElement>('#files-list input')).every((input) => input.checked)).toBe(true);
  expect(container.querySelectorAll('#files-list input')).toHaveLength(2);
});

test("[ADR-0038.D5] handoff participates in the global dialog guard and traps and restores focus", async () => {
  const opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
  let closed = false;
  try {
    await mount(async () => {}, () => { closed = true; });
    const dialog = container.querySelector<HTMLElement>('[role="dialog"][data-state="open"]')!;
    expect(dialog).not.toBeNull();
    expect(document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')).toBe(dialog);
    const close = dialog.querySelector<HTMLButtonElement>('[aria-label="Close handoff"]')!;
    const cancel = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent === "Cancel")!;
    expect(document.activeElement).toBe(close);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(cancel);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(close);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(closed).toBe(true);
    await act(async () => root!.render(<HandoffModal task={task} sourceSessionId={1} isOpen={false} onClose={() => {}} />));
    expect(document.querySelector('[role="dialog"][data-state="open"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  } finally {
    opener.remove();
  }
});

test("[ADR-0038.D5] an earlier submission cannot close a reopened handoff", async () => {
  const gate = Promise.withResolvers<void>();
  let closed = false;
  await mount(() => gate.promise, () => { closed = true; });
  await fill();
  await act(async () => container.querySelector<HTMLButtonElement>("#handoff-submit")!.click());
  await act(async () => root!.render(<HandoffModal task={task} sourceSessionId={1} isOpen={false} onClose={() => { closed = true; }} />));
  await act(async () => root!.render(<HandoffModal task={task} sourceSessionId={1} isOpen onClose={() => { closed = true; }} />));
  await act(async () => { gate.resolve(); await gate.promise; });
  expect(closed).toBe(false);
  expect(container.querySelector('[role="dialog"]')).not.toBeNull();
});
