import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { DbEvent } from "../../../src-tauri/src/db/api";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | undefined;
let container: HTMLDivElement;
let createRoot: typeof CreateRootType;
let Chat: typeof import("./ChatView").Chat;
let TooltipProvider: typeof import("../../components/ui/tooltip").TooltipProvider;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ TooltipProvider } = await import("../../components/ui/tooltip"));
  ({ Chat } = await import("./ChatView"));
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

test("[ADR-0034.D2] renders assistant and user text with Markdown formatting", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "user_message", payload: { plan_task_id: "t1", text: "Look at [site](https://example.com) and `inline code`" }, created_at: "2026-11-28" },
    { id: 2, session_id: 1, task_id: null, kind: "agent_message", payload: { plan_task_id: "t1", text: "<script>window.compromised = true</script>\n\n![tracking](https://evil.example/secret)\n\n```js\nconst x = 42;\n```" }, created_at: "2026-11-28" },
  ];

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root!.render(
      <TooltipProvider>
        <Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} />
      </TooltipProvider>
    );
  });

  expect(container.querySelector("a")?.getAttribute("href")).toBe("https://example.com");
  expect(container.querySelector("pre code")?.textContent).toContain("const x = 42;");
  expect(container.querySelector("script, img")).toBeNull();
});

test("[ADR-0034.D2] code copy reports an unavailable clipboard", async () => {
  const { Markdown } = await import("../../components/markdown/Markdown");
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  try {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => { root!.render(<Markdown source={"```js\nconst x = 42;\n```"} />); });
    await act(async () => { container.querySelector<HTMLButtonElement>("button")!.click(); });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Copy unavailable");
  } finally {
    if (descriptor) Object.defineProperty(navigator, "clipboard", descriptor);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

test("[ADR-0034.D3] active turn activity updates its elapsed time", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "user_message", payload: { plan_task_id: "t1", text: "Inspect" }, created_at: "2026-11-28T00:00:00Z" },
    { id: 2, session_id: 1, task_id: null, kind: "tool_call", payload: { plan_task_id: "t1", tool: "Read" }, created_at: "2026-11-28T00:00:01Z" },
  ];
  const originalNow = Date.now;
  const originalInterval = window.setInterval;
  const originalClear = window.clearInterval;
  let now = Date.parse("2026-11-28T00:00:06Z");
  let tick = () => {};
  Date.now = () => now;
  window.setInterval = ((callback: TimerHandler) => { tick = callback as () => void; return 1; }) as typeof window.setInterval;
  window.clearInterval = (() => {}) as typeof window.clearInterval;
  try {
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => { root!.render(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
    expect(container.querySelector("summary")?.textContent).toContain("5s");
    now += 2000;
    await act(async () => tick());
    expect(container.querySelector("summary")?.textContent).toContain("7s");
  } finally {
    Date.now = originalNow;
    window.setInterval = originalInterval;
    window.clearInterval = originalClear;
  }
});

test("[ADR-0034.D3] raw event kinds are not exposed in quiet activity", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "user_message", payload: { plan_task_id: "t1", text: "Start" }, created_at: "2026-11-28" },
    { id: 2, session_id: 1, task_id: null, kind: "tool_call", payload: { plan_task_id: "t1", tool: "read", target: "src/App.tsx" }, created_at: "2026-11-28" },
    { id: 3, session_id: 1, task_id: null, kind: "agent_thought", payload: { plan_task_id: "t1", text: "Thinking deep" }, created_at: "2026-11-28" },
  ];

  const originalNow = Date.now;
  Date.now = () => Date.parse("2026-11-28");
  try {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <TooltipProvider>
          <Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} />
        </TooltipProvider>
      );
    });

    const text = container.textContent ?? "";
    expect(text).not.toContain("tool_call");
    expect(text).not.toContain("agent_thought");
    expect(text).toContain("Used 1 tool · 0s");
  } finally {
    Date.now = originalNow;
  }
});

test("[ADR-0034.D5] in-flight permissions disable all decision buttons", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "permission_request", payload: { plan_task_id: "t1", request_id: "r1", operation: "Write", allow_always: true }, created_at: "2026-11-28" },
  ];

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root!.render(
      <TooltipProvider>
        <Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} permissionsInFlight={new Set(["1:t1:r1"])} />
      </TooltipProvider>
    );
  });

  const buttons = [...container.querySelectorAll<HTMLButtonElement>("#permission-actions button")];
  expect(buttons.length).toBe(3);
  for (const btn of buttons) {
    expect(btn.disabled).toBe(true);
  }
  expect(container.textContent).toContain("Answering…");
});
