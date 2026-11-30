import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
// @ts-expect-error React act testing environment flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import type { createRoot as CreateRootFn } from "react-dom/client";
import type { AgentDetailView as AgentDetailViewType } from "./AgentDetailView";
import type { Plan, PlanTask, Session } from "../session/types";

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

async function mount(status: PlanTask["status"] = "running") {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<AgentDetailView session={session} plan={plan} task={{ ...task, status }} events={[]} onBack={() => {}} />);
  });
  return {
    container,
    byLabel: (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!,
    byText: (scope: ParentNode, text: string) => Array.from(scope.querySelectorAll("button")).find((button) => button.textContent === text)!,
    dialog: () => container.querySelector("div[role='dialog']"),
    stops: () => calls.filter((call) => call.cmd === "runner_stop"),
    sends: () => calls.filter((call) => call.cmd === "runner_send"),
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

  test("[ADR-0017.D2] a failed steer keeps the text and reports the error", async () => {
    respond = (call) => (call.cmd === "runner_send" ? Promise.reject(new Error("not accepting input")) : Promise.resolve());
    const view = await mount();
    const field = view.container.querySelector<HTMLTextAreaElement>("textarea[aria-label='Steer this agent']")!;

    await type(field, "try this");
    await submit(view.container);
    expect(view.container.querySelector("[role='alert']")!.textContent).toContain("not accepting input");
    expect(field.value).toBe("try this");
    await view.unmount();
  });

  test("[ADR-0017.D2] steering is disabled when the task is not running or in review", async () => {
    const view = await mount("completed");
    expect(view.container.querySelector<HTMLTextAreaElement>("textarea[aria-label='Steer this agent']")!.disabled).toBe(true);
    await view.unmount();
  });
});
