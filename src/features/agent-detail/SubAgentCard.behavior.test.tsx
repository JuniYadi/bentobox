import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { SubAgentCard as SubAgentCardType } from "./SubAgentCard";
import type { createRoot as CreateRootType } from "react-dom/client";
import type { PlanTask } from "@/features/session/types";
import type { DbEvent } from "../../../src-tauri/src/db/api";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const changedFileRequests: { sourceSessionId: number; taskId: string }[] = [];
mock.module("@tauri-apps/api/core", () => ({
  transformCallback: () => 1,
  invoke: (command: string, args: { sourceSessionId: number; taskId: string }) => {
    if (command === "handoff_changed_files") {
      changedFileRequests.push({ sourceSessionId: args.sourceSessionId, taskId: args.taskId });
      return Promise.resolve([`session-${args.sourceSessionId}.ts`]);
    }
    return Promise.resolve("preview");
  },
}));

let root: Root | undefined;
let container: HTMLDivElement;
let SubAgentCard: typeof SubAgentCardType;
let createRoot: typeof CreateRootType;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ SubAgentCard } = await import("./SubAgentCard"));
});

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
  }
  root = undefined;
  container?.remove();
  changedFileRequests.length = 0;
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const completedTask: PlanTask = {
  id: "task-1",
  title: "Detect agent binaries",
  team: "Core",
  harness: "omp",
  model: null,
  effort: null,
  worktree: true,
  files: ["src-tauri/src/runner/mod.rs"],
  dependencies: [],
  estimated_tokens: 1500,
  pinned: false,
  status: "completed",
};

test("[ADR-0038.D1] Open agent button on completed task card triggers onOpen without losing session context", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  let opened = false;
  await act(async () => {
    root!.render(
      <SubAgentCard
        task={completedTask}
        onOpen={() => {
          opened = true;
        }}
      />
    );
  });

  const openBtn = [...container.querySelectorAll("button")].find((button) => button.textContent === "Open agent")!;
  expect(openBtn.textContent).toContain("Open agent");

  await act(async () => {
    openBtn.click();
  });

  expect(opened).toBe(true);

  // Check Hand off button is present on completed task
  const handoffBtn = container.querySelector('[data-feature="WT-11"]') as HTMLButtonElement;
  expect(handoffBtn).not.toBeNull();
  expect(handoffBtn.textContent).toContain("Hand off…");
});

test("[ADR-0038.D5] SubAgentCard displays Hand off button for review and completed, but not running or queued", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  for (const status of ["review" as const, "completed" as const]) {
    await act(async () => {
      root!.render(<SubAgentCard task={{ ...completedTask, status }} onOpen={() => {}} />);
    });
    const btn = container.querySelector('[data-feature="WT-11"]') as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    expect(btn?.textContent).toContain("Hand off…");
  }

  for (const status of ["running" as const, "queued" as const]) {
    await act(async () => {
      root!.render(<SubAgentCard task={{ ...completedTask, status }} onOpen={() => {}} />);
    });
    const btn = container.querySelector('[data-feature="WT-11"]');
    expect(btn).toBeNull();
  }
});

test("[ADR-0038.D5] SubAgentCard handoff button opens modal and forwards submission", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  let submittedSelection: unknown = null;
  await act(async () => {
    root!.render(
      <SubAgentCard
        task={{ ...completedTask, status: "review" }}
        onOpen={() => {}}
        sourceSessionId={1}
        sessions={[{ id: 1, title: "S1" }, { id: 2, title: "S2" }]}
        harnesses={[{ executable_path: "omp", runnable: true, launch_note: null, capabilities: { harness_id: "omp", display_name: "Omp", executable: "omp", transport: "acp", transport_args: [], binary_version: null, models: [], effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] } }]}
        onSubmitHandoff={async (sel) => {
          submittedSelection = sel;
        }}
      />
    );
  });

  expect(container.querySelector('[role="dialog"]')).toBeNull();
  const handoffBtn = container.querySelector('[data-feature="WT-11"]') as HTMLButtonElement;
  await act(async () => {
    handoffBtn.click();
  });

  expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  const target = container.querySelector<HTMLSelectElement>('[aria-label="Target session"]')!;
  await act(async () => { target.value = "2"; target.dispatchEvent(new Event("change", { bubbles: true })); });
  const inputs = [container.querySelectorAll<HTMLTextAreaElement>("textarea")[0], container.querySelector<HTMLTextAreaElement>("#constraints")!, container.querySelector<HTMLInputElement>("#acceptance")!];
  const values = ["No redesign", "Keep focused", "bun test"];
  for (let i = 0; i < inputs.length; i++) {
    await act(async () => {
      const prototype = inputs[i] instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(inputs[i], values[i]);
      inputs[i].dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  await act(async () => container.querySelector<HTMLButtonElement>("#handoff-submit")!.click());
  expect(submittedSelection).toEqual({
    targetSessionId: 2,
    harness: "omp",
    model: null,
    handoff: {
      goal: "Continue from completed task: Detect agent binaries",
      non_goals: ["No redesign"],
      files: [{ path: "session-1.ts", lines: null }],
      constraints: ["Keep focused"],
      acceptance_commands: ["bun test"],
      worktree_path: ".",
    },
  });
  expect(container.querySelector('[role="dialog"]')).toBeNull();
});

test("[ADR-0038.D5] switching sessions with the same task ID closes the handoff and reopening uses the new source", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const task = { ...completedTask, status: "review" as const };
  await act(async () => root!.render(<SubAgentCard task={task} onOpen={() => {}} sourceSessionId={1} />));
  await act(async () => container.querySelector<HTMLButtonElement>('button[data-feature="WT-11"]')!.click());
  expect(container.querySelector("#files-list")?.textContent).toContain("session-1.ts");

  await act(async () => root!.render(<SubAgentCard task={task} onOpen={() => {}} sourceSessionId={2} />));
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('button[data-feature="WT-11"]')!.click());
  expect(container.querySelector("#files-list")?.textContent).toContain("session-2.ts");
  expect(container.querySelector("#files-list")?.textContent).not.toContain("session-1.ts");
  expect(changedFileRequests).toEqual([{ sourceSessionId: 1, taskId: task.id }, { sourceSessionId: 2, taskId: task.id }]);
});

test("[ADR-0038.D5] task and status changes close the handoff without reopening it later", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const review = { ...completedTask, status: "review" as const };
  const render = (task: PlanTask) => root!.render(<SubAgentCard task={task} onOpen={() => {}} sourceSessionId={1} />);
  const open = async () => act(async () => container.querySelector<HTMLButtonElement>('button[data-feature="WT-11"]')!.click());
  await act(async () => render(review));
  await open();
  await act(async () => render({ ...review, status: "running" }));
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => render(review));
  expect(container.querySelector('[role="dialog"]')).toBeNull();

  await open();
  await act(async () => render({ ...review, status: "completed" }));
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  await open();
  await act(async () => render({ ...review, id: "task-2" }));
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => render(review));
  expect(container.querySelector('[role="dialog"]')).toBeNull();
});

test("[ADR-0070.D4] the card expands and its actions retain their behavior", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  let opens = 0;
  await act(async () => { root!.render(<SubAgentCard task={completedTask} onOpen={() => { opens += 1; }} />); });
  const trigger = container.querySelector<HTMLButtonElement>('[data-slot="trace-collapsible-trigger"]')!;
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  await act(async () => trigger.click());
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(opens).toBe(0);
  const openBtn = [...container.querySelectorAll("button")].find((b) => b.textContent === "Open agent")!;
  await act(async () => openBtn.click());
  expect(opens).toBe(1);
  await act(async () => (container.querySelector('[data-feature="WT-11"]') as HTMLButtonElement).click());
  expect(opens).toBe(1);
});

test("[ADR-0070.D4] the expanded trace includes tool calls and final result", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "tool_call", payload: { plan_task_id: "task-1", tool: "Read" }, created_at: "2026-12-01" },
    { id: 2, session_id: 1, task_id: null, kind: "subagent_result", payload: { plan_task_id: "task-1", reply: "Finished work" }, created_at: "2026-12-01" },
  ];
  await act(async () => root!.render(<SubAgentCard task={completedTask} events={events} onOpen={() => {}} />));
  await act(async () => container.querySelector<HTMLButtonElement>('[data-slot="trace-collapsible-trigger"]')!.click());
  expect(container.textContent).toContain("Read");
  expect(container.textContent).toContain("Finished work");
});
