import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
// @ts-expect-error React act testing environment flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
import { describe, test, expect, beforeAll, afterAll, mock } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { AgentRightPanel as AgentRightPanelType } from "./AgentRightPanel";
import type { SubAgentCard as SubAgentCardType } from "./SubAgentCard";
import type { createRoot as CreateRootFn } from "react-dom/client";
import type { DbEvent, JsonValue } from "../../../src-tauri/src/db/api";
import type { Plan, PlanTask, Session } from "../session/types";
import type { SessionUsage } from "../usage/api";
import { deriveDiffStats } from "./timeline";

let createRoot: typeof CreateRootFn;
let AgentRightPanel: typeof AgentRightPanelType;
let SubAgentCard: typeof SubAgentCardType;

beforeAll(async () => {
  // React DOM and app components must load after HappyDOM registration for native window bindings
  ({ createRoot } = await import("react-dom/client"));
  ({ AgentRightPanel } = await import("./AgentRightPanel"));
  ({ SubAgentCard } = await import("./SubAgentCard"));
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const sampleSession: Session = {
  id: 1,
  title: "Test session",
  workspacePath: "/tmp/test",
  optInWorktree: false,
  conciseReplies: false,
  model: null,
  team: null,
  effort: null,
  subAgents: [],
};

const samplePlan: Plan = {
  session_id: 1,
  revision: 1,
  phase: "Build",
  approved: true,
  tasks: [],
  tasks_started: true,
  estimated_tokens: 0,
};

const sampleTask: PlanTask = {
  id: "task-prog-1",
  title: "Implement ACP plan updates",
  harness: "claude-code",
  model: "claude-sonnet-4-5",
  effort: "high",
  team: "orchestrator",
  status: "running",
  worktree: true,
  files: [],
  dependencies: [],
  estimated_tokens: 0,
};

/** Opens every changed-file section the way a click on its summary does. */
async function openAll(container: HTMLElement) {
  await act(async () => {
    for (const details of container.querySelectorAll("details")) {
      details.open = true;
      details.dispatchEvent(new Event("toggle"));
    }
  });
}

describe("[ADR-0035.D1] Agent progress panel and card identity and plan", () => {
  test("[ADR-0035.D1] renders plan checklist k of n and shows current work Now", async () => {
    const events: DbEvent[] = [
      {
        id: 1,
        session_id: 1,
        task_id: null,
        kind: "plan_update",
        payload: {
          plan_task_id: "task-prog-1",
          entries: [
            { content: "Inspect session updates", status: "completed" },
            { content: "Trace runner event handling", status: "completed" },
            { content: "Capture plan updates", status: "in_progress" },
            { content: "Verify checklist", status: "pending" },
          ],
        },
        created_at: "2026-11-30T10:00:00Z",
      },
      {
        id: 2,
        session_id: 1,
        task_id: null,
        kind: "tool_call",
        payload: {
          plan_task_id: "task-prog-1",
          tool_call_id: "tool-1",
          tool: "Edit",
          target: "src-tauri/src/runner/events.rs",
          status: "in_progress",
        },
        created_at: "2026-11-30T10:01:00Z",
      },
    ];

    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root | null = createRoot(container);

    await act(async () => {
      root!.render(
        <AgentRightPanel
          session={sampleSession}
          plan={samplePlan}
          task={sampleTask}
          events={events}
        />
      );
    });

    expect(container.textContent).toContain("Implement ACP plan updates");
    expect(container.textContent).toContain("Now: Edit src-tauri/src/runner/events.rs");
    expect(container.textContent).toContain("2 of 4");
    expect(container.textContent).toContain("Inspect session updates");
    expect(container.textContent).toContain("Capture plan updates");

    // Test SubAgentCard shows progress summary and does not expose raw task ID
    await act(async () => {
      root!.render(
        <SubAgentCard
          task={sampleTask}
          events={events}
          onOpen={() => {}}
        />
      );
    });

    expect(container.textContent).toContain("Implement ACP plan updates");
    expect(container.textContent).toContain("2 of 4");
    expect(container.querySelector('progress[aria-label="Plan progress"]')?.getAttribute("value")).toBe("2");
    expect(container.querySelector('progress[aria-label="Plan progress"]')?.getAttribute("max")).toBe("4");
    expect(container.textContent).toContain("Now: Edit src-tauri/src/runner/events.rs");
    expect(container.textContent).not.toContain("task-prog-1");

    await act(async () => {
      root?.unmount();
    });
    root = null;
    container.remove();
  });
  test("[ADR-0035.D1] completed tool updates are not current work in panel or card", async () => {
    const events: DbEvent[] = ["in_progress", "completed"].map((status, index) => ({
      id: index + 1, session_id: 1, task_id: null, kind: "tool_call",
      payload: { plan_task_id: sampleTask.id, tool_call_id: "same", tool: "Edit", status },
      created_at: "2026-11-30T10:00:00Z",
    }));
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={sampleTask} events={events} usage={null} />); });
    expect(container.textContent).toContain("None in progress");
    await act(async () => { root.render(<SubAgentCard task={sampleTask} events={events} onOpen={() => {}} />); });
    expect(container.textContent).not.toContain("Now: Edit");
    await act(async () => { root.unmount(); });
    container.remove();
  });
  test("[ADR-0035.D1] an empty latest plan does not show zero progress or revive an older plan on the card", async () => {
    const events: DbEvent[] = [
      { id: 1, session_id: 1, task_id: null, kind: "plan_update", payload: { plan_task_id: sampleTask.id, entries: [{ content: "Old plan", status: "completed" }] }, created_at: "2026-11-30T10:00:00Z" },
      { id: 2, session_id: 1, task_id: null, kind: "plan_update", payload: { plan_task_id: sampleTask.id, entries: [] }, created_at: "2026-11-30T10:00:01Z" },
    ];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<SubAgentCard task={sampleTask} events={events} onOpen={() => {}} />); });
    expect(container.textContent).not.toContain("Plan progress");
    expect(container.textContent).not.toContain("0 of 0");
    expect(container.textContent).not.toContain("1 of 1");
    expect(container.querySelector('progress[aria-label="Plan progress"]')).toBeNull();
    await act(async () => { root.unmount(); });
    container.remove();
  });
});

describe("[ADR-0035.D2] Grouped steps and per-file unified diffs", () => {
  test("[ADR-0029.D3] inspector retains status across partial updates and displays the latest tool name", async () => {
    const event = (id: number, payload: Record<string, JsonValue>): DbEvent => ({ id, session_id: 1, task_id: null, kind: "tool_call", payload: { plan_task_id: sampleTask.id, tool_call_id: "one", ...payload }, created_at: "2026-11-30T10:00:00Z" });
    const events = [event(1, { tool: "Read", status: "in_progress", target: "a.ts" }), event(2, { tool: "Edit" })];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={sampleTask} events={events} usage={null} />); });
    expect(container.textContent).toContain("Now: Edit a.ts");
    const steps = container.querySelector('[aria-label="Tool steps"]')!;
    expect(steps.querySelectorAll("details")).toHaveLength(1);
    expect(steps.textContent).toContain("Edit");
    await act(async () => { root.unmount(); });
    container.remove();
  });

  test("[ADR-0029.D3] missing tool IDs do not collide with a call ID equal to an event ID", async () => {
    const events: DbEvent[] = [
      { id: 1, session_id: 1, task_id: null, kind: "tool_call", payload: { plan_task_id: sampleTask.id, tool_call_id: "2", tool: "Read", status: "in_progress" }, created_at: "2026-11-30T10:00:00Z" },
      { id: 2, session_id: 1, task_id: null, kind: "tool_call", payload: { plan_task_id: sampleTask.id, tool: "Edit", status: "completed" }, created_at: "2026-11-30T10:00:01Z" },
    ];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={sampleTask} events={events} usage={null} />); });
    expect(container.textContent).toContain("Now: Read");
    expect(container.querySelectorAll('[aria-label="Tool steps"] details')).toHaveLength(2);
    await act(async () => { root.unmount(); });
    container.remove();
  });

  test("[ADR-0035.D2] pending tool values are not unavailable until the call finishes", async () => {
    const event = (id: number, status: string): DbEvent => ({ id, session_id: 1, task_id: null, kind: "tool_call", payload: { plan_task_id: sampleTask.id, tool_call_id: "one", tool: "Read", status }, created_at: "2026-11-30T10:00:00Z" });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={sampleTask} events={[event(1, "in_progress")]} usage={null} />); });
    let step = container.querySelector('[aria-label="Tool steps"] details')!;
    expect(step.textContent).not.toContain("Duration unavailable");
    expect(step.textContent).not.toContain("Output unavailable");
    await act(async () => { root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={sampleTask} events={[event(1, "in_progress"), event(2, "completed")]} usage={null} />); });
    step = container.querySelector('[aria-label="Tool steps"] details')!;
    expect(step.textContent).toContain("Duration unavailable");
    expect(step.textContent).toContain("Output unavailable");
    await act(async () => { root.unmount(); });
    container.remove();
  });
  test("[ADR-0035.D2] distinguishes unavailable tool data from reported zero duration and partial grouped output", async () => {
    const payloads: Record<string, JsonValue>[] = [
      { tool_call_id: "one", tool: "Read", status: "completed", started_at_ms: 0, finished_at_ms: 1000, output: "First output" },
      { tool_call_id: "two", tool: "Read", status: "completed", started_at_ms: 1000, finished_at_ms: 3000 },
      { tool_call_id: "three", tool: "Edit", status: "failed" },
      { tool_call_id: "four", tool: "Test", status: "completed", started_at_ms: 0, finished_at_ms: 0, output: "" },
    ];
    const events: DbEvent[] = payloads.map((payload, index) => ({ id: index + 1, session_id: 1, task_id: null, kind: "tool_call", payload: { ...payload, plan_task_id: sampleTask.id }, created_at: "2026-11-30T10:00:00Z" }));
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={sampleTask} events={events} usage={null} />); });
    const steps = [...container.querySelectorAll('[aria-label="Tool steps"] details')];
    expect(steps).toHaveLength(3);
    expect(steps[0].querySelector("summary")!.textContent).toContain("00:03");
    expect(steps[0].textContent).toContain("First output");
    expect(steps[0].textContent).toContain("Output unavailable");
    expect(steps[1].textContent).toContain("Duration unavailable");
    expect(steps[1].textContent).toContain("Output unavailable");
    expect(steps[2].querySelector("summary")!.textContent).toContain("00:00");
    expect(steps[2].textContent).not.toContain("Output unavailable");
    await act(async () => { root.unmount(); });
    container.remove();
  });
  test("[ADR-0035.D2] a grouped step does not invent duration when one call lacks timing", async () => {
    const events: DbEvent[] = [
      { id: 1, session_id: 1, task_id: null, kind: "tool_call", payload: { plan_task_id: sampleTask.id, tool_call_id: "one", tool: "Read", status: "completed", started_at_ms: 1000, finished_at_ms: 3000, output: "First" }, created_at: "2026-11-30T10:00:00Z" },
      { id: 2, session_id: 1, task_id: null, kind: "tool_call", payload: { plan_task_id: sampleTask.id, tool_call_id: "two", tool: "Read", status: "completed", output: "Second" }, created_at: "2026-11-30T10:00:01Z" },
    ];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={sampleTask} events={events} usage={null} />); });
    const step = container.querySelector('[aria-label="Tool steps"] details')!;
    expect(step.querySelector("summary")!.textContent).toContain("Duration unavailable");
    expect(step.textContent).toContain("First");
    expect(step.textContent).toContain("Second");
    expect(step.textContent).not.toContain("Output unavailable");
    await act(async () => { root.unmount(); });
    container.remove();
  });
  test("[ADR-0035.D2] distinguishes missing diffs while retaining available file changes", async () => {
    const events: DbEvent[] = [
      { id: 1, session_id: 1, task_id: null, kind: "file_changed", payload: { plan_task_id: sampleTask.id, path: "partial.ts", diff: "@@ -1 +1 @@\n-old\n+new", additions: 1, deletions: 1 }, created_at: "2026-11-30T10:00:00Z" },
      { id: 2, session_id: 1, task_id: null, kind: "file_changed", payload: { plan_task_id: sampleTask.id, path: "partial.ts" }, created_at: "2026-11-30T10:00:01Z" },
      { id: 3, session_id: 1, task_id: null, kind: "file_changed", payload: { plan_task_id: sampleTask.id, path: "empty.ts", diff: "", additions: 0, deletions: 0 }, created_at: "2026-11-30T10:00:02Z" },
    ];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={sampleTask} events={events} usage={null} />); });
    await openAll(container);
    const files = [...container.querySelectorAll('[aria-label="Changed files"] details')];
    expect(files[0].textContent).toContain("Diff unavailable");
    expect(files[0].textContent).toContain("+new");
    expect(files[0].textContent).toContain("Counts unavailable");
    expect(files[1].textContent).toContain("No diff content");
    expect(files[1].textContent).not.toContain("Diff unavailable");
    await act(async () => { root.unmount(); });
    container.remove();
  });
  test("[ADR-0035.D2] expands tool output and renders unified diffs with line counts", async () => {
    const events: DbEvent[] = [
      {
        id: 10,
        session_id: 1,
        task_id: null,
        kind: "tool_call",
        payload: {
          plan_task_id: "task-prog-1",
          tool_call_id: "tool-test-1",
          tool: "Ran cargo test",
          status: "failed",
          started_at_ms: 1000,
          finished_at_ms: 37000,
          output: "failures: 2; passed: 10",
        },
        created_at: "2026-11-30T10:00:00Z",
      },
      {
        id: 11,
        session_id: 1,
        task_id: null,
        kind: "file_changed",
        payload: {
          plan_task_id: "task-prog-1",
          path: "src-tauri/src/runner/events.rs",
          diff: "@@ -10,3 +10,4 @@\n+line 4",
          additions: 1,
          deletions: 0,
        },
        created_at: "2026-11-30T10:02:00Z",
      },
    ];

    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root | null = createRoot(container);

    await act(async () => {
      root!.render(
        <AgentRightPanel
          session={sampleSession}
          plan={samplePlan}
          task={sampleTask}
          events={events}
        />
      );
    });
    expect(container.textContent).not.toContain("+line 4");
    await openAll(container);

    expect(container.textContent).toContain("Ran cargo test");
    expect(container.textContent).toContain("failures: 2; passed: 10");
    expect(container.textContent).toContain("src-tauri/src/runner/events.rs");
    expect(container.textContent).toContain("+1 −0");
    expect(container.textContent).toContain("+line 4");

    await act(async () => {
      root?.unmount();
    });
    root = null;
    container.remove();
  });
  test("[ADR-0035.D2] aggregates multiple edits to same file and renders line numbers", async () => {
    const events: DbEvent[] = [
      {
        id: 20,
        session_id: 1,
        task_id: null,
        kind: "file_changed",
        payload: {
          plan_task_id: sampleTask.id,
          path: "src/file.rs",
          diff: "@@ -1,2 +1,3 @@\n line 1\n+line 1.5\n line 2",
          additions: 1,
          deletions: 0,
        },
        created_at: "2026-11-30T10:00:00Z",
      },
      {
        id: 21,
        session_id: 1,
        task_id: null,
        kind: "file_changed",
        payload: {
          plan_task_id: sampleTask.id,
          path: "src/file.rs",
          diff: "@@ -2,2 +3,2 @@\n-line 2\n+line 2 mod",
          additions: 1,
          deletions: 1,
        },
        created_at: "2026-11-30T10:01:00Z",
      },
    ];
    // [ADR-0035.D2] Header counts include both recorded edits.
    expect(deriveDiffStats(events, sampleTask)).toEqual({ additions: 2, deletions: 1 });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <AgentRightPanel
          session={sampleSession}
          plan={samplePlan}
          task={sampleTask}
          events={events}
        />
      );
    });
    // Diffs render only for opened files; a collapsed file keeps its counts but not its diff.
    expect(container.querySelector("pre")).toBeNull();
    await openAll(container);

    expect(container.textContent).toContain("src/file.rs");
    // Aggregated counts: +2 −1
    expect(container.textContent).toContain("+2 −1");
    // Rendered with line numbers
    const pre = container.querySelector("pre");
    expect(pre).not.toBeNull();
    expect(pre!.textContent).toMatch(/\b1\s+1\s+line 1/);
    expect(pre!.textContent).toMatch(/\+\s*line 1\.5/);
    await act(async () => { root.unmount(); });
    container.remove();
  });
});

describe("[ADR-0035.D3] Task usage and raw events modal", () => {
  test("[ADR-0035.D3] displays task-scoped usage from tasksByPlanId and opens/dismisses raw log", async () => {
    const usage: SessionUsage = {
      session_id: 1,
      total: { input_tokens: 2000, output_tokens: 500, costs: {} },
      tasks: {},
      tasksByPlanId: {
        "task-prog-1": { input_tokens: 800, output_tokens: 150, costs: { USD: 0.12 } },
      },
      skipped_events: 0,
      reported_events: 1,
    };

    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root | null = createRoot(container);

    await act(async () => {
      root!.render(
        <AgentRightPanel
          session={sampleSession}
          plan={samplePlan}
          task={sampleTask}
          events={[]}
          usage={usage}
        />
      );
    });

    expect(container.textContent).toContain("Task usage");
    expect(container.textContent).toContain("800");
    expect(container.textContent).toContain("150");
    expect(container.textContent).toContain("USD 0.12");

    // Open raw log dialog
    const rawLogTrigger = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Raw log"));
    expect(rawLogTrigger).toBeDefined();

    await act(async () => {
      rawLogTrigger!.click();
    });

    const dialog = container.querySelector("div[role='dialog']");
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Raw log");
    expect(dialog?.contains(document.activeElement)).toBe(true);

    // Dismiss dialog via Escape key
    await act(async () => {
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(container.querySelector("div[role='dialog']")).toBeNull();
    expect(document.activeElement).toBe(rawLogTrigger!);

    await act(async () => {
      root?.unmount();
    });
    root = null;
    container.remove();
  });
});

test("[ADR-0035.D3] raw log discloses its event bound", async () => {
  const events: DbEvent[] = Array.from({ length: 1001 }, (_, index) => ({ id: index + 1, session_id: 1, task_id: null, kind: "agent_log", payload: { plan_task_id: sampleTask.id, text: String(index) }, created_at: "2026-11-30T10:00:00Z" }));
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={sampleTask} events={events} usage={null} />); });
  await act(async () => { Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Raw log")!.click(); });
  expect(container.textContent).toContain("Showing the first 1,000 events.");
  await act(async () => { root.unmount(); });
  container.remove();
});

test("[ADR-0035.D3] raw log distinguishes loading, errors and empty results", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = (events: DbEvent[] | null, eventsError?: string) => root.render(
    <AgentRightPanel session={sampleSession} plan={samplePlan} task={sampleTask} events={events} eventsError={eventsError} usage={null} />
  );
  await act(async () => { render(null); });
  await act(async () => { Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Raw log")!.click(); });
  const dialog = container.querySelector("[role='dialog']")!;
  expect(dialog.textContent).toContain("Loading events");
  expect(dialog.textContent).not.toContain("No recorded events");
  await act(async () => { render(null, "Network unavailable"); });
  expect(dialog.textContent).toContain("Failed to load events: Network unavailable");
  expect(dialog.textContent).not.toContain("No recorded events");
  await act(async () => { render([], "Network unavailable"); });
  expect(dialog.textContent).toContain("Failed to load events: Network unavailable");
  expect(dialog.textContent).not.toContain("No recorded events");
  await act(async () => { render([]); });
  expect(dialog.textContent).toContain("No recorded events");
  await act(async () => { root.unmount(); });
  container.remove();
});

test("[ADR-0035.D3] raw log keeps loaded events visible when refresh fails", async () => {
  const events: DbEvent[] = [{ id: 1, session_id: 1, task_id: null, kind: "agent_log", payload: { plan_task_id: sampleTask.id, text: "Previously recorded" }, created_at: "2026-11-30T10:00:00Z" }];
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = (eventsError?: string) => root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={sampleTask} events={events} eventsError={eventsError} usage={null} />);
  await act(async () => { render(); });
  await act(async () => { Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Raw log")!.click(); });
  await act(async () => { render("Network unavailable"); });
  const dialog = container.querySelector("[role='dialog']")!;
  expect(dialog.querySelector("[role='alert']")?.textContent).toContain("Failed to load events: Network unavailable");
  expect(dialog.querySelector("pre")?.textContent).toContain("Previously recorded");
  await act(async () => { root.unmount(); });
  container.remove();
});

test("[ADR-0035.D4] stop remains pending across running to review", async () => {
  const request = Promise.withResolvers<void>();
  const stop = mock(() => request.promise);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = (task: PlanTask) => root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={task} events={[]} usage={null} onStopAgent={stop} />);
  const button = (label: string) => Array.from(container.querySelectorAll("button")).find((item) => item.textContent === label)!;
  await act(async () => { render(sampleTask); });
  await act(async () => { button("Stop").click(); });
  await act(async () => { button("Stop agent").click(); });
  const dialog = container.querySelector("[role='dialog']");
  await act(async () => { render({ ...sampleTask, status: "review" }); });
  expect(container.querySelector("[role='dialog']")).toBe(dialog);
  expect(button("Stopping…").disabled).toBe(true);
  expect(button("Stop").disabled).toBe(true);
  await act(async () => { button("Stop").click(); });
  expect(stop).toHaveBeenCalledTimes(1);
  await act(async () => { request.resolve(); });
  expect(container.querySelector("[role='dialog']")).toBeNull();
  expect(button("Stop").disabled).toBe(true);
  await act(async () => { render({ ...sampleTask, status: "completed" }); });
  await act(async () => { render({ ...sampleTask, status: "review" }); });
  expect(button("Stop").disabled).toBe(false);
  await act(async () => { root.unmount(); });
  container.remove();
});

test("[ADR-0035.D4] stop remains locked until status changes and resets for another task", async () => {
  let request = Promise.withResolvers<void>();
  const stop = mock(() => { request = Promise.withResolvers<void>(); return request.promise; });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = (task: PlanTask) => root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={task} events={[]} usage={null} onStopAgent={stop} />);
  const button = (label: string) => Array.from(container.querySelectorAll("button")).find((item) => item.textContent === label)!;
  await act(async () => { render(sampleTask); });
  await act(async () => { button("Stop").click(); });
  await act(async () => { button("Stop agent").click(); });
  expect(button("Stopping…").disabled).toBe(true);
  expect(button("Stop").disabled).toBe(true);
  await act(async () => { request.resolve(); });
  expect(container.querySelector("[role='dialog']")).toBeNull();
  expect(button("Stop").disabled).toBe(true);
  await act(async () => { button("Stop").click(); });
  expect(stop).toHaveBeenCalledTimes(1);
  await act(async () => { render({ ...sampleTask, status: "completed" }); });
  expect(button("Stop").disabled).toBe(true);
  await act(async () => { render(sampleTask); });
  expect(button("Stop").disabled).toBe(false);
  await act(async () => { button("Stop").click(); });
  await act(async () => { button("Stop agent").click(); });
  await act(async () => { request.resolve(); });
  expect(button("Stop").disabled).toBe(true);
  await act(async () => { render({ ...sampleTask, id: "other-task" }); });
  expect(button("Stop").disabled).toBe(false);
  await act(async () => { root.unmount(); });
  container.remove();
});

test("[ADR-0035.D4] stop failure allows retry and an old request cannot close another task's dialog", async () => {
  let request = Promise.withResolvers<void>();
  const stop = mock(() => { request = Promise.withResolvers<void>(); return request.promise; });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = (task: PlanTask) => root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={task} events={[]} usage={null} onStopAgent={stop} />);
  const button = (label: string) => Array.from(container.querySelectorAll("button")).find((item) => item.textContent === label)!;
  await act(async () => { render(sampleTask); });
  await act(async () => { button("Stop").click(); });
  await act(async () => { button("Stop agent").click(); });
  await act(async () => { request.reject(new Error("Stop failed")); });
  expect(container.querySelector("[role='dialog']")?.textContent).toContain("Stop failed");
  expect(button("Stop agent").disabled).toBe(false);
  await act(async () => { button("Stop agent").click(); });
  expect(stop).toHaveBeenCalledTimes(2);
  await act(async () => { render({ ...sampleTask, id: "other-task" }); });
  expect(button("Stop").disabled).toBe(false);
  await act(async () => { button("Stop").click(); });
  await act(async () => { request.resolve(); });
  expect(container.querySelector("[role='dialog']")?.textContent).toContain("Stop this agent?");
  expect(button("Stop agent").disabled).toBe(false);
  await act(async () => { root.unmount(); });
  container.remove();
});

describe("[ADR-0035.D4] Stop confirmation and editor actions", () => {
  test("[ADR-0035.D4] requires confirmation before stopping agent and supports cancel/escape", async () => {
    const stopMock = mock(() => Promise.resolve());

    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root | null = createRoot(container);

    await act(async () => {
      root!.render(
        <AgentRightPanel
          session={sampleSession}
          plan={samplePlan}
          task={sampleTask}
          events={[]}
          onStopAgent={stopMock}
        />
      );
    });

    const stopButton = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Stop");
    expect(stopButton).toBeDefined();

    // Click Stop opens confirmation dialog, does not stop immediately
    await act(async () => {
      stopButton!.click();
    });

    expect(stopMock).not.toHaveBeenCalled();
    const dialog = container.querySelector("div[role='dialog']");
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Stop this agent?");
    expect(dialog?.contains(document.activeElement)).toBe(true);
    // [ADR-0035.D3] Shift-Tab from the first control wraps to the last control.
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true })); });
    expect(document.activeElement?.textContent).toBe("Stop agent");
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(stopMock).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(stopButton!);
    await act(async () => { stopButton!.click(); });

    // Cancel closes dialog without stopping
    const cancelBtn = Array.from(container.querySelector("div[role='dialog']")!.querySelectorAll("button")).find((b) => b.textContent === "Cancel");
    expect(cancelBtn).toBeDefined();
    await act(async () => {
      cancelBtn!.click();
    });
    expect(stopMock).not.toHaveBeenCalled();
    expect(container.querySelector("div[role='dialog']")).toBeNull();

    // Reopen and confirm stop
    await act(async () => {
      stopButton!.click();
    });
    const confirmBtn = Array.from(container.querySelector("div[role='dialog']")!.querySelectorAll("button")).find(
      (b) => b.textContent === "Stop agent"
    );
    await act(async () => {
      confirmBtn!.click();
    });

    expect(stopMock).toHaveBeenCalledTimes(1);
    expect(stopMock).toHaveBeenCalledWith("task-prog-1");

    await act(async () => {
      root?.unmount();
    });
    root = null;
    container.remove();
  });

  test("[ADR-0035.D4] disables Open in editor and says why when no editor is configured", async () => {
    // Per-test Tauri internals instead of a process-wide module mock.
    const invoke = mock(async (cmd: string) => (cmd === "worktree_editor_available" ? { available: false, reason: "no_editor" } : undefined));
    Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, writable: true, value: { invoke } });
    const events: DbEvent[] = [{ id: 1, session_id: 1, task_id: null, kind: "handoff", payload: { plan_task_id: "task-prog-1", worktree_path: "/tmp/test/.bentobox-worktrees/t1" }, created_at: "2026-11-30" }];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={sampleTask} events={events} />); });
    const open = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Open worktree in editor"));
    expect(open).toBeDefined();
    expect(open!.disabled).toBe(true);
    expect(container.querySelector("#editor-reason")?.textContent).toContain("Set an editor");
    expect(open!.getAttribute("aria-describedby")).toBe("editor-reason");
    expect(invoke).toHaveBeenCalledWith("worktree_editor_available", { sessionId: sampleSession.id, taskId: sampleTask.id }, undefined);
    await act(async () => { root.unmount(); });
    container.remove();
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  });

  test("[ADR-0035.D4] opens the registered worktree without a handoff event", async () => {
    const invoke = mock(async (cmd: string) => cmd === "worktree_editor_available" ? { available: true, reason: null } : undefined);
    Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, writable: true, value: { invoke } });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={sampleTask} events={[]} usage={null} />); });
    const open = Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes("Open worktree in editor"))!;
    expect(open.disabled).toBe(false);
    await act(async () => { open.click(); });
    expect(invoke).toHaveBeenCalledWith("open_worktree_in_editor", { sessionId: sampleSession.id, taskId: sampleTask.id }, undefined);
    await act(async () => { root.unmount(); });
    container.remove();
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  });

  test("[ADR-0035.D4] explains editor unavailability without a handoff event", async () => {
    const invoke = mock(async (cmd: string) => cmd === "worktree_editor_available" ? { available: false, reason: "invalid_worktree" } : undefined);
    Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, writable: true, value: { invoke } });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={sampleTask} events={[]} usage={null} />); });
    const open = Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes("Open worktree in editor"))!;
    expect(open.disabled).toBe(true);
    expect(container.querySelector("#editor-reason")?.textContent).toContain("worktree can no longer be opened");
    await act(async () => { root.unmount(); });
    container.remove();
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  });
});

describe("[ADR-0035.D2, ADR-0035.D3] diff headers, small costs and usage refresh", () => {
  async function mountPanel(events: DbEvent[], usage?: SessionUsage | null) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const render = (next: DbEvent[]) => act(async () => {
      root.render(<AgentRightPanel session={sampleSession} plan={samplePlan} task={sampleTask} events={next} {...(usage === undefined ? {} : { usage })} />);
    });
    await render(events);
    return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
  }
  const fileEvent = (id: number, diff: string, additions: number, deletions: number): DbEvent => ({
    id, session_id: 1, task_id: null, kind: "file_changed", created_at: "2026-11-30T10:00:00Z",
    payload: { plan_task_id: sampleTask.id, path: "src/a.ts", diff, additions, deletions },
  });

  test("[ADR-0035.D2] file headers are not numbered and a deleted line starting with -- keeps its number", async () => {
    const diff = "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -5,3 +5,2 @@\n ctx\n--- old comment\n+new";
    const view = await mountPanel([fileEvent(1, diff, 1, 1)]);
    await openAll(view.container);
    const lines = view.container.querySelector("pre")!.textContent!.split("\n");
    expect(lines[0]).toBe("      --- a/src/a.ts");
    expect(lines[1]).toBe("      +++ b/src/a.ts");
    expect(lines[3]).toMatch(/^\s+5\s+5 {1}\s?ctx$/);
    expect(lines[4]).toMatch(/^\s+6\s+--- old comment$/);
    expect(lines[5]).toMatch(/^\s+6 \+new$/);
    await view.unmount();
  });

  test("[ADR-0035.D3] a cost below one cent is not shown as 0.00", async () => {
    const usage: SessionUsage = { session_id: 1, total: { input_tokens: 1, output_tokens: 1, costs: {} }, tasks: {}, skipped_events: 0, reported_events: 1,
      tasksByPlanId: { [sampleTask.id]: { input_tokens: 10, output_tokens: 5, costs: { USD: 0.0042, EUR: 1.5 } } } };
    const view = await mountPanel([], usage);
    expect(view.container.textContent).toContain("USD 0.0042");
    expect(view.container.textContent).toContain("EUR 1.50");
    await view.unmount();
  });

  test("[ADR-0035.D3] usage refetch is debounced and the previous value stays visible while it loads", async () => {
    const snapshot: SessionUsage = { session_id: 1, total: { input_tokens: 1, output_tokens: 1, costs: {} }, tasks: {}, skipped_events: 0, reported_events: 1,
      tasksByPlanId: { [sampleTask.id]: { input_tokens: 1234, output_tokens: 5, costs: {} } } };
    const second = Promise.withResolvers<SessionUsage>();
    let fetches = 0;
    const invoke = mock((cmd: string) => {
      if (cmd !== "get_session_usage") return Promise.resolve(undefined);
      fetches++;
      return fetches === 1 ? Promise.resolve(snapshot) : second.promise;
    });
    Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, writable: true, value: { invoke } });
    const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
    const event = (id: number) => fileEvent(id, "@@ -1 +1 @@\n+x", 1, 0);
    const view = await mountPanel([event(1)]);
    expect(view.container.textContent).toContain("Loading usage");
    expect(fetches).toBe(0);
    await wait(650);
    expect(fetches).toBe(1);
    expect(view.container.textContent).toContain("1,234");

    // A burst of events produces one refetch, and the old numbers stay on screen until it answers.
    await view.render([event(1), event(2)]);
    await view.render([event(1), event(2), event(3)]);
    await view.render([event(1), event(2), event(3), event(4)]);
    expect(fetches).toBe(1);
    await wait(650);
    expect(fetches).toBe(2);
    expect(view.container.textContent).toContain("1,234");
    expect(view.container.textContent).not.toContain("Loading usage");
    await view.unmount();
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  });
});
