import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
// @ts-expect-error React act testing environment flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import type { createRoot as CreateRootFn } from "react-dom/client";
import type { AgentDetailView as AgentDetailViewType } from "./AgentDetailView";
import type { Plan, PlanTask, Session } from "../session/types";
import type { DbEvent } from "../../../src-tauri/src/db/api";

type Call = { cmd: string; args: Record<string, unknown> };
const calls: Call[] = [];
let respond: (call: Call) => Promise<unknown> = () => Promise.resolve();

// Per-file Tauri internals instead of process-wide module mocks, so other test files keep the real modules.
Object.defineProperty(window, "__TAURI_INTERNALS__", {
  configurable: true,
  writable: true,
  value: {
    invoke: (cmd: string, args: Record<string, unknown> = {}) => {
      const call = { cmd, args };
      calls.push(call);
      return respond(call);
    },
    transformCallback: () => 1,
  },
});
Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, writable: true, value: { unregisterListener: () => {} } });

interface StopRequest {
  promise: Promise<void>;
  resolve: () => void;
  reject: (reason: Error) => void;
}

let createRoot: typeof CreateRootFn;
let AgentDetailView: typeof AgentDetailViewType;

beforeAll(async () => {
  // Exception: components must load after HappyDOM registration and after the Tauri mocks, so static imports cannot work.
  ({ createRoot } = await import("react-dom/client"));
  ({ AgentDetailView } = await import("./AgentDetailView"));
});

afterAll(async () => {
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  Reflect.deleteProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__");
  await GlobalRegistrator.unregister();
});

beforeEach(() => {
  calls.length = 0;
  respond = () => Promise.resolve();
});

const session: Session = {
  id: 7,
  title: "Session",
  workspacePath: "/tmp/project",
  optInWorktree: true,
  conciseReplies: false,
  model: null,
  team: null,
  effort: null,
  subAgents: [],
};
const plan: Plan = { session_id: 7, revision: 1, phase: "Build", approved: true, tasks: [], tasks_started: true, estimated_tokens: 0 };
const task: PlanTask = {
  id: "task-header",
  title: "Header agent",
  harness: "codex",
  team: "orchestrator",
  status: "running",
  worktree: true,
  files: [],
  dependencies: [],
  estimated_tokens: 0,
};

async function mount(status: PlanTask["status"] = "running", events: DbEvent[] = []) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<AgentDetailView session={session} plan={plan} task={{ ...task, status }} events={events} onBack={() => {}} />);
  });
  return {
    container,
    byLabel: (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!,
    byText: (scope: ParentNode, text: string) => Array.from(scope.querySelectorAll("button")).find((button) => button.textContent === text)!,
    dialog: () => container.querySelector("div[role='dialog']"),
    stops: () => calls.filter((call) => call.cmd === "runner_stop"),
    sends: () => calls.filter((call) => call.cmd === "runner_send"),
    async updateEvents(nextEvents: DbEvent[]) {
      await act(async () => root.render(<AgentDetailView session={session} plan={plan} task={{ ...task, status }} events={nextEvents} onBack={() => {}} />));
    },
    async unmount() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

function escape() {
  return act(async () => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
}

describe("[ADR-0035.D4] header Stop uses the confirmed single-flight dialog", () => {
  test("[ADR-0035.D4] opens a focused dialog, does not stop before confirmation, and Escape restores focus", async () => {
    const view = await mount();
    const trigger = view.byLabel("Stop");

    await act(async () => trigger.click());
    expect(view.stops()).toHaveLength(0);
    expect(view.dialog()).not.toBeNull();
    expect(view.dialog()!.contains(document.activeElement)).toBe(true);

    await escape();
    expect(view.dialog()).toBeNull();
    expect(view.stops()).toHaveLength(0);
    expect(document.activeElement).toBe(trigger);

    await act(async () => trigger.click());
    await act(async () => view.byText(view.dialog()!, "Cancel").click());
    expect(view.dialog()).toBeNull();
    expect(view.stops()).toHaveLength(0);

    await view.unmount();
  });

  test("[ADR-0035.D4] a double click sends one stop; a failure is shown and can be retried", async () => {
    const stopRequests: StopRequest[] = [];
    respond = (call) => {
      if (call.cmd !== "runner_stop") return Promise.resolve();
      const request = Promise.withResolvers<void>();
      stopRequests.push(request);
      return request.promise;
    };
    const view = await mount();

    await act(async () => view.byLabel("Stop").click());
    const confirm = view.byText(view.dialog()!, "Stop agent");
    await act(async () => {
      confirm.click();
      confirm.click();
    });
    expect(view.stops()).toHaveLength(1);
    expect(view.stops()[0].args).toEqual({ sessionId: 7, taskId: "task-header" });

    // Escape is ignored while the stop is in flight.
    await escape();
    expect(view.dialog()).not.toBeNull();

    await act(async () => stopRequests[0].reject(new Error("agent refused")));
    expect(view.dialog()!.textContent).toContain("agent refused");
    expect(view.dialog()!.querySelector("[role='alert']")).not.toBeNull();

    await act(async () => view.byText(view.dialog()!, "Stop agent").click());
    expect(view.stops()).toHaveLength(2);
    await act(async () => stopRequests[1].resolve());
    expect(view.dialog()).toBeNull();

    await view.unmount();
  });

  test("[ADR-0035.D4] Stop is unavailable once the task has finished", async () => {
    const view = await mount("completed");
    expect(view.byLabel("Stop").disabled).toBe(true);
    await view.unmount();
  });
});

test("[ADR-0029.D2] an answered permission disappears when its resolution event arrives", async () => {
  const request: DbEvent = { id: 30, session_id: session.id, task_id: null, kind: "permission_request", payload: { plan_task_id: task.id, request_id: "request-1", operation: "Write" }, created_at: "2026-11-30T10:00:00Z" };
  const view = await mount("running", [request]);
  expect(view.container.textContent).toContain("PERMISSION REQUIRED");
  await act(async () => view.byLabel("Allow").click());
  expect(calls.find((call) => call.cmd === "runner_respond_permission")?.args).toEqual({ sessionId: session.id, taskId: task.id, requestId: "request-1", decision: "allow" });
  await view.updateEvents([request, { id: 31, session_id: session.id, task_id: null, kind: "permission_resolved", payload: { plan_task_id: task.id, request_id: "request-1", decision: "allow" }, created_at: "2026-11-30T10:00:01Z" }]);
  expect(view.container.textContent).not.toContain("PERMISSION REQUIRED");
  expect(view.container.textContent).not.toContain("PERMISSION RESOLVED");
  await view.unmount();
});

test("[ADR-0029.D3] timeline renders tool activity with live status and recorded diff", async () => {
  const event = (id: number, kind: string, payload: DbEvent["payload"]): DbEvent => ({ id, session_id: session.id, task_id: null, kind, payload, created_at: "2026-11-30T10:00:00Z" });
  const view = await mount("running", [
    event(1, "tool_call", { plan_task_id: task.id, tool_call_id: "a", tool: "Check", status: "in_progress" }),
    event(2, "tool_call", { plan_task_id: task.id, tool_call_id: "b", tool: "Read", status: "completed" }),
    event(3, "file_changed", { plan_task_id: task.id, path: "src/a.ts", diff: "@@ -1 +1 @@\n-old\n+new" }),
    event(4, "queued_message", { plan_task_id: task.id, message_id: "queued", text: "next instruction" }),
  ]);
  expect(view.container.querySelector('[data-feature="CHAT2-3"]')?.getAttribute("data-activity-state")).toBe("running");
  expect(view.container.textContent).toContain("Check");
  expect(view.container.textContent).toContain("Read");
  expect(view.container.textContent).toContain("next instruction");
  expect(view.container.querySelector("details summary")?.textContent).toBe("src/a.ts");
  expect(view.container.querySelector("[class~='bg-success/10']")?.textContent).toBe("+new");
  expect(view.container.querySelector("[class~='bg-danger/10']")?.textContent).toBe("-old");
  await view.unmount();
});

describe("[ADR-0017.D2] steering a running agent from its detail view", () => {
  function type(field: HTMLTextAreaElement, value: string) {
    return act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  const submit = (container: HTMLElement) =>
    act(async () => {
      container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

  test("[ADR-0017.D2] sends the trimmed text once and clears the box", async () => {
    const sendRequest = Promise.withResolvers<void>();
    respond = (call) => (call.cmd === "runner_send" ? sendRequest.promise : Promise.resolve());
    const view = await mount();
    const field = view.container.querySelector<HTMLTextAreaElement>("textarea[aria-label='Steer this agent']")!;

    await type(field, "  focus on edge cases  ");
    await submit(view.container);
    await submit(view.container);
    expect(view.sends()).toHaveLength(1);
    expect(view.sends()[0].args).toEqual({ sessionId: 7, taskId: "task-header", text: "focus on edge cases" });

    await act(async () => sendRequest.resolve());
    expect(field.value).toBe("");
    await view.unmount();
  });

  test("[ADR-0029.D2] Enter sends while Shift+Enter and IME composition do not", async () => {
    const view = await mount();
    const field = view.container.querySelector<HTMLTextAreaElement>("textarea[aria-label='Steer this agent']")!;
    await type(field, "steer");
    const shiftEnter = new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true });
    await act(async () => { field.dispatchEvent(shiftEnter); });
    expect(shiftEnter.defaultPrevented).toBe(false);
    const composing = new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true });
    await act(async () => { field.dispatchEvent(composing); });
    expect(composing.defaultPrevented).toBe(false);
    const webkitComposition = new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, isComposing: false, bubbles: true, cancelable: true });
    await act(async () => { field.dispatchEvent(webkitComposition); });
    expect(webkitComposition.defaultPrevented).toBe(false);
    expect(view.sends()).toHaveLength(0);
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => { field.dispatchEvent(enter); });
    expect(enter.defaultPrevented).toBe(true);
    expect(view.sends()).toHaveLength(1);
    await view.unmount();
  });

  test("[ADR-0029.D2] queued steers remain visible once sent or undelivered", async () => {
    const event = (id: number, kind: string, messageId: string, text: string): DbEvent => ({ id, session_id: session.id, task_id: null, kind, payload: { plan_task_id: task.id, message_id: messageId, text }, created_at: "2026-11-30T10:00:00Z" });
    const queuedSent = event(1, "queued_message", "sent", "first instruction");
    const queuedFailed = event(2, "queued_message", "failed", "second instruction");
    const view = await mount("running", [queuedSent, queuedFailed]);
    expect(view.container.textContent).toContain("Queued: first instruction");
    expect(view.container.textContent).toContain("Queued: second instruction");

    const sent = event(3, "user_message", "sent", "first instruction");
    await view.updateEvents([queuedSent, queuedFailed, sent]);
    expect(view.container.textContent).toContain("Sent: first instruction");
    expect(view.container.textContent).not.toContain("Queued: first instruction");
    expect(view.container.textContent).toContain("Queued: second instruction");
    expect(view.container.textContent!.split("first instruction")).toHaveLength(2);

    const failed = event(4, "undelivered_message", "failed", "second instruction");
    await view.updateEvents([queuedSent, queuedFailed, sent, failed]);
    expect(view.container.textContent).toContain("Undelivered: second instruction");
    expect(view.container.textContent).not.toContain("Queued: second instruction");
    expect(view.container.textContent!.split("second instruction")).toHaveLength(2);
    await view.unmount();
  });

  test("[ADR-0029.D2] a rejected steer preserves the draft for retry and reports the error", async () => {
    respond = (call) => (call.cmd === "runner_send" ? Promise.reject(new Error("not accepting input")) : Promise.resolve());
    const view = await mount();
    const field = view.container.querySelector<HTMLTextAreaElement>("textarea[aria-label='Steer this agent']")!;

    await type(field, "  try this  ");
    await submit(view.container);
    expect(view.container.querySelector("[role='alert']")!.textContent).toContain("not accepting input");
    expect(field.value).toBe("  try this  ");
    respond = () => Promise.resolve();
    await submit(view.container);
    expect(view.sends()).toHaveLength(2);
    expect(view.sends()[1].args).toEqual({ sessionId: 7, taskId: "task-header", text: "try this" });
    expect(field.value).toBe("");
    await view.unmount();
  });

  test("[ADR-0017.D2] steering is disabled when the task is not running or in review", async () => {
    const view = await mount("completed");
    expect(view.container.querySelector<HTMLTextAreaElement>("textarea[aria-label='Steer this agent']")!.disabled).toBe(true);
    await view.unmount();
  });
});

describe("[ADR-0070.D3] agent view scroll navigation", () => {
  test("[ADR-0070.D3] jump to top and jump to latest move the agent conversation", async () => {
    const events: DbEvent[] = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, session_id: 7, task_id: null, kind: i % 2 === 0 ? "user_message" : "agent_message", payload: { plan_task_id: "task-header", text: `message ${i}` }, created_at: "2026-12-01" }));
    const original = HTMLElement.prototype.getBoundingClientRect;
    const rect = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: 0, width: 0, height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const viewport = this.closest<HTMLElement>('[aria-label="Agent conversation"]') ?? (this.getAttribute("aria-label") === "Agent conversation" ? this : null);
      if (this.getAttribute("aria-label") === "Agent conversation") return rect(0, 200);
      if (this.dataset.messageId && viewport) return rect([...this.parentElement!.children].indexOf(this) * 300 - viewport.scrollTop, 300);
      return original.call(this);
    };
    try {
    const view = await mount("running", events);
    const viewport = view.container.querySelector<HTMLElement>('[aria-label="Agent conversation"]')!;
    expect(viewport).not.toBeNull();
    Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 200 });
    Object.defineProperty(viewport, "scrollHeight", { configurable: true, value: 2000 });
    await act(async () => { viewport.scrollTop = 800; viewport.dispatchEvent(new Event("scroll")); await new Promise((resolve) => setTimeout(resolve, 40)); });
    const top = view.byText(view.container, "↑ Jump to top");
    const latest = view.byText(view.container, "↓ Jump to latest");
    expect(top).toBeDefined();
    expect(latest).toBeDefined();
    await act(async () => { top.click(); await new Promise((resolve) => setTimeout(resolve, 40)); });
    expect(viewport.scrollTop).toBe(0);
    await act(async () => { latest.click(); await new Promise((resolve) => setTimeout(resolve, 40)); });
    expect(viewport.scrollTop).toBeGreaterThan(0);
    expect(view.container.querySelector('nav[aria-label="Conversation turns"]')!.querySelectorAll("button")).toHaveLength(3);
    await view.unmount();
    } finally { HTMLElement.prototype.getBoundingClientRect = original; }
  });
});
