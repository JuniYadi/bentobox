import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { DbEvent } from "../../../src-tauri/src/db/api";
import type { PlanTask } from "./types";
import { agentElapsed } from "./AgentRail";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const originalResizeObserver = globalThis.ResizeObserver;

let root: Root | undefined;
let container: HTMLDivElement;
let createRoot: typeof CreateRootType;
let Chat: typeof import("./ChatView").Chat;
let RoutingContext: typeof import("./ChatView").RoutingContext;
let TooltipProvider: typeof import("../../components/ui/tooltip").TooltipProvider;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ TooltipProvider } = await import("../../components/ui/tooltip"));
  ({ Chat, RoutingContext } = await import("./ChatView"));
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
  globalThis.ResizeObserver = originalResizeObserver;
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

test("[ADR-0034.D4] route chip displays and can be removed with the × action", async () => {
  let promptText = "@codex/gpt-5:high please inspect";
  const setPrompt = (next: string) => { promptText = next; };
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [] };

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root!.render(
      <TooltipProvider>
        <Chat session={session} plan={plan} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt={promptText} onPromptChange={setPrompt} error={null} loading={false} />
      </TooltipProvider>
    );
  });

  const chip = container.querySelector("[data-route-chip]");
  expect(chip?.textContent).toContain("@codex/gpt-5:high");
  const removeBtn = container.querySelector<HTMLButtonElement>('button[aria-label^="Remove route"]');
  expect(removeBtn).toBeTruthy();
  await act(async () => { removeBtn!.click(); });
  expect(promptText).toBe(" please inspect");
});

test("[ADR-0027.D3] inline route explains its per-message override", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<TooltipProvider><Chat session={session} plan={null} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="@codex/gpt-5 inspect" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>);
  });
  expect(container.textContent).toContain("Overrides the session choice for this message.");
});

test("[ADR-0034.D4] route chip removes the active token rather than its fenced example", async () => {
  let promptText = "```\n@codex/gpt-5:high\n```\n@codex/gpt-5:high please inspect";
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [] };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<TooltipProvider><Chat session={session} plan={plan} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt={promptText} onPromptChange={(next) => { promptText = next; }} error={null} loading={false} /></TooltipProvider>);
  });
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label^="Remove route"]')!.click(); });
  expect(promptText).toBe("```\n@codex/gpt-5:high\n```\n please inspect");
});

test("[ADR-0020.D1] route chip removal preserves paragraph whitespace and indentation", async () => {
  let promptText = "  First paragraph.\n\n    @codex/gpt-5:high  indented text\n\n  Last paragraph.\n\t";
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [] };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<TooltipProvider><Chat session={session} plan={plan} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt={promptText} onPromptChange={(next) => { promptText = next; }} error={null} loading={false} /></TooltipProvider>);
  });
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label^="Remove route"]')!.click(); });
  expect(promptText).toBe("  First paragraph.\n\n      indented text\n\n  Last paragraph.\n\t");
});

test("[ADR-0034.D1] dismissible error banner and retry action appear on failure", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "failed" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "user_message", payload: { plan_task_id: "t1", text: "Do something" }, created_at: "2026-11-28" },
    { id: 2, session_id: 1, task_id: null, kind: "task_state", payload: { plan_task_id: "t1", status: "failed" }, created_at: "2026-11-28" },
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

  const banner = container.querySelector("#error-banner");
  expect(banner).toBeTruthy();
  const retryBtn = container.querySelector<HTMLButtonElement>("#retry");
  const dismissBtn = container.querySelector<HTMLButtonElement>("#dismiss");
  expect(retryBtn && dismissBtn).toBeTruthy();
  await act(async () => { dismissBtn!.click(); });
  expect(container.querySelector("#error-banner")).toBeNull();
});

test("[ADR-0034.D1] streaming preserves a reader above the 24px threshold", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const render = (events: DbEvent[]) => <TooltipProvider><Chat session={session} plan={null} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>;
  await act(async () => root!.render(render([])));
  const scroll = container.querySelector<HTMLElement>("#chat")!;
  Object.defineProperty(scroll, "scrollHeight", { configurable: true, value: 1000 });
  Object.defineProperty(scroll, "clientHeight", { configurable: true, value: 200 });
  scroll.scrollTop = 775;
  await act(async () => { scroll.dispatchEvent(new Event("scroll")); });
  expect(container.querySelector("#jump")).not.toBeNull();
  await act(async () => root!.render(render([{ id: 1, session_id: 1, task_id: null, kind: "agent_message", payload: {}, created_at: "2026-11-30" }])));
  expect(scroll.scrollTop).toBe(775);
  scroll.scrollTop = 776;
  await act(async () => { scroll.dispatchEvent(new Event("scroll")); });
  expect(container.querySelector("#jump")).toBeNull();
});

test("[ADR-0034.D1] a dismissed failure does not hide another session's failure", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "failed" as const };
  const plan = { session_id: 1, revision: 1, phase: "Review" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [{ id: 1, session_id: 1, task_id: null, kind: "task_state", payload: { plan_task_id: "t1", status: "failed" }, created_at: "2026-11-30" }, { id: 2, session_id: 1, task_id: null, kind: "usage", payload: {}, created_at: "2026-11-30" }];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const render = (id: number) => <TooltipProvider><Chat session={{ ...session, id }} plan={{ ...plan, session_id: id }} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>;
  await act(async () => root!.render(render(1)));
  expect(container.querySelector("#error-banner")).not.toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>("#dismiss")!.click());
  expect(container.querySelector("#error-banner")).toBeNull();
  await act(async () => root!.render(render(2)));
  expect(container.querySelector("#error-banner")).not.toBeNull();
});

test("[ADR-0034.D1] Enter sends while Shift+Enter and WebKit IME confirmation do not", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  let sends = 0;
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(<TooltipProvider><Chat session={session} plan={null} selectedHarness="omp" prompt="Inspect the files" onSend={() => { sends++; }} onPromptChange={() => {}} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} error={null} loading={false} /></TooltipProvider>));
  const input = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Prompt"]')!;
  for (const options of [{ keyCode: 229, isComposing: false }, { keyCode: 13, isComposing: true }, { keyCode: 13, shiftKey: true }]) {
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...options });
    await act(async () => { input.dispatchEvent(event); });
    expect(sends).toBe(0);
    expect(event.defaultPrevented).toBe(false);
  }
  const enter = new KeyboardEvent("keydown", { key: "Enter", keyCode: 13, bubbles: true, cancelable: true });
  await act(async () => { input.dispatchEvent(enter); });
  expect(sends).toBe(1);
  expect(enter.defaultPrevented).toBe(true);
});

const retrySession = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
const retryTask = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "failed" as const };
const retryPlan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [retryTask] };
const retryEvents: DbEvent[] = [
  { id: 1, session_id: 1, task_id: null, kind: "user_message", payload: { plan_task_id: "t1", text: "Do something" }, created_at: "2026-11-28" },
  { id: 2, session_id: 1, task_id: null, kind: "task_state", payload: { plan_task_id: "t1", status: "failed" }, created_at: "2026-11-28" },
];

interface RetryGate { promise: Promise<void>; resolve: () => void; reject: (reason?: unknown) => void }

async function renderRetry(gate: RetryGate, calls: unknown[]) {
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke: async (cmd: string, args: unknown) => {
    if (cmd === "runner_retry") { calls.push(args); return gate.promise; }
    return null;
  } } });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(<TooltipProvider><Chat session={retrySession} plan={retryPlan} events={retryEvents} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>));
  return () => container.querySelector<HTMLButtonElement>("#retry")!;
}

test("[ADR-0034.D1] clicking Retry calls runner_retry once, locks the button, and clears the banner when it succeeds", async () => {
  const gate = Promise.withResolvers<void>();
  const calls: unknown[] = [];
  const retry = await renderRetry(gate, calls);
  try {
    await act(async () => { retry().click(); });
    expect(calls).toEqual([{ sessionId: 1, taskId: "t1" }]);
    expect(retry().disabled).toBe(true);
    expect(container.querySelector("#error-message")?.textContent).toBe("Retrying the last response…");
    await act(async () => { retry().click(); });
    expect(calls).toHaveLength(1);
    await act(async () => { gate.resolve(); await gate.promise; });
    expect(container.querySelector("#error-banner")).toBeNull();
  } finally { Reflect.deleteProperty(window, "__TAURI_INTERNALS__"); }
});

test("[ADR-0034.D1] a rejected Retry shows the failure and re-enables the button", async () => {
  const gate = Promise.withResolvers<void>();
  gate.promise.catch(() => {});
  const calls: unknown[] = [];
  const retry = await renderRetry(gate, calls);
  try {
    await act(async () => { retry().click(); });
    await act(async () => { gate.reject(new Error("task is running or stopping")); await gate.promise.catch(() => {}); });
    expect(container.querySelector("#error-message")?.textContent).toBe("Retry failed: Error: task is running or stopping");
    expect(retry().disabled).toBe(false);
    expect(calls).toHaveLength(1);
  } finally { Reflect.deleteProperty(window, "__TAURI_INTERNALS__"); }
});

test("[ADR-0034.D4] the route chip warns about an unknown harness, model, effort or team", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const harness = { capabilities: { harness_id: "omp", display_name: "Oh My Pi", executable: "omp", transport: "acp" as const, transport_args: [], binary_version: "1", models: null, effort_levels: null, features: { session_lifecycle: true, events: true, tool_permissions: true, cancellation: true, resume_history: null, usage_context: true }, known_limitations: [] }, executable_path: "/bin/omp", runnable: true, launch_note: null };
  const catalog = { status: "ready" as const, models: [{ id: "sonnet", name: "Sonnet" }], currentModel: null, note: null, effort: { configId: "thought", kind: "select" as const, options: [{ id: "high", name: "High", description: null }], current: null } };
  const teams = [{ id: "core", name: "core", role: "default", isDefault: false, steps: [] }] as never;
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const show = async (prompt: string) => {
    await act(async () => root!.render(<TooltipProvider><RoutingContext.Provider value={{ teams, catalogs: { omp: catalog }, error: null }}><Chat session={session} plan={null} harnesses={[harness]} selectedHarness="omp" busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt={prompt} onPromptChange={() => {}} error={null} loading={false} /></RoutingContext.Provider></TooltipProvider>));
    return container.querySelector("[data-route-chip]")?.parentElement?.textContent ?? "";
  };
  expect(await show("@omp/sonnet:high do it")).not.toContain("Unknown");
  expect(await show("@ghost/sonnet do it")).toContain("Unknown harness: ghost");
  expect(await show("@omp/nope do it")).toContain("Unknown model: nope");
  expect(await show("@omp/sonnet:turbo do it")).toContain("Unknown effort: turbo");
  expect(await show("@team:ghost do it")).toContain("Unknown team: ghost");
  expect(await show("@team:core do it")).not.toContain("Unknown");
});

test("[ADR-0034.D4] typing @harness to nonselected harness initiates deduplicated catalog fetch and allows retry", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const harness = { capabilities: { harness_id: "codex", display_name: "Codex", executable: "codex", transport: "acp" as const, transport_args: [], binary_version: "1", models: null, effort_levels: null, features: { session_lifecycle: true, events: true, tool_permissions: true, cancellation: true, resume_history: null, usage_context: true }, known_limitations: [] }, executable_path: "/bin/codex", runnable: true, launch_note: null };
  const ensureCalls: string[] = [];
  const ensureCatalog = (id: string) => { ensureCalls.push(id); };
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);

  await act(async () => root!.render(
    <TooltipProvider>
      <RoutingContext.Provider value={{ teams: [], catalogs: {}, error: null, ensureCatalog }}>
        <Chat session={session} plan={null} harnesses={[harness]} selectedHarness="other" busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="@codex/model-x" onPromptChange={() => {}} error={null} loading={false} />
      </RoutingContext.Provider>
    </TooltipProvider>
  ));
  expect(ensureCalls).toEqual(["codex"]);

  // When catalog is in error state, retry button is present and invokes ensureCatalog
  await act(async () => root!.render(
    <TooltipProvider>
      <RoutingContext.Provider value={{ teams: [], catalogs: { codex: "error" }, error: null, ensureCatalog }}>
        <Chat session={session} plan={null} harnesses={[harness]} selectedHarness="other" busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="@codex/model-x" onPromptChange={() => {}} error={null} loading={false} />
      </RoutingContext.Provider>
    </TooltipProvider>
  ));
  const retryBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Retry model catalog"));
  expect(retryBtn).not.toBeNull();
  await act(async () => { retryBtn!.click(); });
  expect(ensureCalls).toEqual(["codex", "codex"]);
});

test("[ADR-0012.D4] each route gets its own chip and removing one keeps the other", async () => {
  let promptText = "@codex/gpt-5 @codex/gpt-6 compare";
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<TooltipProvider><Chat session={session} plan={null} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt={promptText} onPromptChange={(next) => { promptText = next; }} error={null} loading={false} /></TooltipProvider>);
  });
  expect(container.querySelectorAll("[data-route-chip]")).toHaveLength(2);
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="Remove route @codex/gpt-5"]')!.click(); });
  expect(promptText).toBe(" @codex/gpt-6 compare");
});

const timelineMain = { ...retryTask, status: "completed" as const };
const timelineSub = { ...timelineMain, id: "sub-one", title: "First delegate" };
const timelineMessage = (id: number, text: string): DbEvent => ({ id, session_id: 1, task_id: null, kind: "user_message", payload: { plan_task_id: "t1", text }, created_at: "2026-11-28" });

async function renderTimeline(tasks: typeof timelineMain[], events: DbEvent[]) {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const plan = { ...retryPlan, tasks };
  await act(async () => { root!.render(<TooltipProvider><Chat session={retrySession} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
}

test("[ADR-0012.D5] unanchored sub-agents follow chat in plan order", async () => {
  const second = { ...timelineSub, id: "sub-two", title: "Second delegate" };
  await renderTimeline([timelineMain, timelineSub, second], [timelineMessage(1, "Latest message")]);
  const text = container.querySelector("#chat")!.textContent!;
  expect(text.indexOf("Latest message")).toBeLessThan(text.indexOf("First delegate"));
  expect(text.indexOf("First delegate")).toBeLessThan(text.indexOf("Second delegate"));
});

test("[ADR-0012.D5] sub-agent card follows its earliest event between messages", async () => {
  const subEvent = (id: number): DbEvent => ({ id, session_id: 1, task_id: null, kind: "task_state", payload: { task_id: "sub-one" }, created_at: "2026-11-28" });
  await renderTimeline([timelineMain, timelineSub], [timelineMessage(1, "Before message"), subEvent(8), subEvent(2), timelineMessage(4, "After message")]);
  const text = container.querySelector("#chat")!.textContent!;
  expect(text.indexOf("Before message")).toBeLessThan(text.indexOf("First delegate"));
  expect(text.indexOf("First delegate")).toBeLessThan(text.indexOf("After message"));
});

const toolEvent = (id: number, payload: Record<string, unknown> = {}): DbEvent => ({ id, session_id: 1, task_id: null, kind: "tool_call", payload: { plan_task_id: "t1", tool: "read", ...payload } as DbEvent["payload"], created_at: "2026-11-28" });
const agentReply = (id: number, text: string): DbEvent => ({ id, session_id: 1, task_id: null, kind: "agent_message", payload: { plan_task_id: "t1", text }, created_at: "2026-11-28" });
const renderMain = async (status: "running" | "review" | "completed", events: DbEvent[]) => {
  await renderTimeline([{ ...timelineMain, status } as typeof timelineMain], events);
};

test("[ADR-0012.D6] activity follows the agent reply and updates live", async () => {
  const message = timelineMessage(1, "Run tools");
  await renderTimeline([timelineMain], [message, toolEvent(2)]);
  const user = container.querySelector('[data-chat-role="user"]')!;
  const activity = container.querySelector('[data-chat-role="activity"]')!;
  expect(user.querySelector('details[data-feature="CHAT2-3"]')).toBeNull();
  expect(user.nextElementSibling).toBe(activity);
  expect(activity.textContent).toContain("Ran 1 tool: read x1");
  await act(async () => { root!.render(<TooltipProvider><Chat session={retrySession} plan={{ ...retryPlan, tasks: [timelineMain] }} events={[message, toolEvent(2), toolEvent(3), agentReply(4, "All done")]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
  const reply = container.querySelector('[data-chat-role="assistant"]')!;
  expect(reply.nextElementSibling?.getAttribute("data-chat-role")).toBe("activity");
  expect(reply.nextElementSibling?.textContent).toContain("Ran 2 tools: read x2");
  expect(container.querySelectorAll('[data-chat-role="activity"]')).toHaveLength(1);
});

test("[ADR-0012.D6] a running main task shows Thinking... with Stop", async () => {
  const stopped: string[] = [];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<TooltipProvider><Chat session={retrySession} plan={{ ...retryPlan, tasks: [{ ...timelineMain, status: "running" }] }} events={[timelineMessage(1, "Go")]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onStop={(id) => stopped.push(id)} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
  const row = container.querySelector('#chat [role="status"]')!;
  expect(row.textContent).toContain("Thinking...");
  await act(async () => { [...row.querySelectorAll("button")].find((b) => b.textContent === "Stop")!.click(); });
  expect(stopped).toEqual(["t1"]);
});

test("[ADR-0012.D6] a running main task names its unfinished tool call", async () => {
  await renderMain("running", [timelineMessage(1, "Go"), toolEvent(2, { tool_call_id: "a", tool: "Read", status: "in_progress" }), toolEvent(3, { tool_call_id: "b", tool: "Edit", status: "in_progress" }), toolEvent(4, { tool_call_id: "b", tool: "Edit", status: "completed" })]);
  expect(container.querySelector('#chat [role="status"]')!.textContent).toContain("Running Read...");
  await renderMain("running", [timelineMessage(1, "Go"), toolEvent(2, { tool_call_id: "a", tool: "Read", status: "completed" })]);
  expect(container.querySelector('#chat [role="status"]')!.textContent).toContain("Thinking...");
});

test("[ADR-0012.D6] review and completed main tasks render no status row or raw status text", async () => {
  for (const status of ["review", "completed"] as const) {
    await renderMain(status, [timelineMessage(1, "Go")]);
    expect(container.querySelector('#chat [role="status"]')).toBeNull();
    expect(container.querySelector("#chat")!.textContent).not.toMatch(/review|completed/i);
    root!.unmount(); root = undefined; container.remove();
  }
});

test("[ADR-0012.D6] Hand off... is in the composer menu only for review and completed", async () => {
  for (const status of ["review", "running", "completed"] as const) {
    await renderMain(status, [timelineMessage(1, "Go")]);
    await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="More options"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent === "Hand off...");
    expect(Boolean(item)).toBe(status !== "running");
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    root!.unmount(); root = undefined; container.remove();
  }
});

test("[ADR-0044.D1] multi-task plan cards are anchored in the timeline", async () => {
  await renderTimeline([timelineMain, { ...timelineMain, id: "t2", title: "Second primary" }], [timelineMessage(1, "Plan message")]);
  const text = container.querySelector("#chat")!.textContent!;
  expect(text.indexOf("Plan message")).toBeLessThan(text.indexOf("Work"));
  expect(text.indexOf("Work")).toBeLessThan(text.indexOf("Second primary"));
});

const resultEvent = (id: number, payload: Record<string, unknown>): DbEvent => ({ id, session_id: 1, task_id: null, kind: "subagent_result", payload: { plan_task_id: "sub-one", label: "First delegate", harness: "codex", model: null, outcome: "review", duration_secs: 12, reply: "Found **two** bugs", error: null, ...payload } as DbEvent["payload"], created_at: "2026-11-28" });

test("[ADR-0012.D7] sub-agent result renders in event order and opens the sub-agent", async () => {
  const opened: string[] = [];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const events = [timelineMessage(1, "Before"), resultEvent(2, {}), timelineMessage(3, "After"), toolEvent(4, { tool_call_id: "a" }), toolEvent(5, { plan_task_id: "sub-one", tool_call_id: "b" }), { ...toolEvent(6, { plan_task_id: "sub-one", tool_call_id: "b" }), kind: "tool_call_update" }];
  await act(async () => { root!.render(<TooltipProvider><Chat session={retrySession} plan={{ ...retryPlan, tasks: [timelineMain, timelineSub] }} events={events} busy={false} onApprove={() => {}} onOpenAgent={(id) => opened.push(id)} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
  const text = container.querySelector("#chat")!.textContent!;
  expect(text.indexOf("Before")).toBeLessThan(text.indexOf("Sub-agent finished"));
  expect(text.indexOf("Sub-agent finished")).toBeLessThan(text.indexOf("After"));
  const card = container.querySelector<HTMLButtonElement>('[data-chat-role="subagent-result"]')!;
  expect(container.querySelectorAll('[data-chat-role="subagent-result"]')).toHaveLength(1);
  expect(card.textContent).toContain("First delegate · 12s · 1 tool");
  expect(text).not.toContain("Found");
  expect(container.querySelector('[data-chat-role="activity"]')!.textContent).not.toContain("subagent_result");
  await act(async () => { card.click(); });
  expect(opened).toEqual(["sub-one"]);
});

test("[ADR-0012.D7] sub-agent result is not part of the sub-agent's own timeline", async () => {
  const { taskEvents, partitionChatTimeline } = await import("../agent-detail/timeline");
  const events = [resultEvent(2, {})];
  expect(taskEvents(events, timelineSub)).toEqual([]);
  expect(partitionChatTimeline(events, timelineMain)).toEqual({ chatItems: [], activityItems: [] });
});

test("[ADR-0044.D1] routed prompt stays before its card and synthetic handback is hidden", async () => {
  for (const primary of [[timelineMain], [timelineMain, { ...timelineMain, id: "t2", title: "Another task" }]]) {
    const prompt = { ...timelineMessage(3, "Routed request"), payload: { plan_task_id: "sub-one", text: "Routed request" } };
    const state = { ...timelineMessage(2, ""), kind: "task_state", payload: { plan_task_id: "sub-one" } };
    const synthetic = { ...timelineMessage(4, "Secret handback"), payload: { plan_task_id: "t1", text: "Secret handback", synthetic: true } };
    await renderTimeline([...primary, timelineSub], [state, prompt, synthetic, resultEvent(5, {})]);
    const chat = container.querySelector("#chat")!;
    const bubbles = [...chat.querySelectorAll('[data-chat-role="user"]')].filter((node) => node.textContent?.includes("Routed request"));
    expect(bubbles).toHaveLength(1);
    const card = [...chat.querySelectorAll('[role="button"]')].find((node) => node.textContent?.includes("First delegate"))!;
    expect(bubbles[0].compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chat.textContent).not.toContain("Secret handback");
    expect(chat.textContent).not.toContain("Found");
    await act(async () => root!.unmount()); root = undefined; container.remove();
  }
});

test("[ADR-0044.D1] shared routed text renders one bubble and both anchor cards", async () => {
  const second = { ...timelineSub, id: "sub-two", title: "Second delegate" };
  const routed = (id: number, taskId: string, text: string): DbEvent => ({ ...timelineMessage(id, text), payload: { plan_task_id: taskId, text } });
  await renderTimeline([timelineMain, timelineSub, second], [routed(1, "t1", "Routed request"), routed(2, "sub-one", " Routed request "), routed(3, "sub-two", "Routed request")]);
  const chat = container.querySelector("#chat")!;
  expect([...chat.querySelectorAll('[data-chat-role="user"]')].filter((node) => node.textContent?.includes("Routed request"))).toHaveLength(1);
  expect([...chat.querySelectorAll('[role="button"]')].filter((node) => /First delegate|Second delegate/.test(node.textContent ?? ""))).toHaveLength(2);
});

test("[ADR-0044.D1] repeated routed text renders once per send with both cards", async () => {
  const second = { ...timelineSub, id: "sub-two", title: "Second delegate" };
  const routed = (id: number, taskId: string, text: string): DbEvent => ({ ...timelineMessage(id, text), payload: { plan_task_id: taskId, text } });
  await renderTimeline([timelineMain, timelineSub, second], [routed(1, "t1", "run tests"), routed(2, "sub-one", "run tests"), routed(3, "t1", "another request"), routed(4, "sub-two", "run tests")]);
  const chat = container.querySelector("#chat")!;
  expect([...chat.querySelectorAll('[data-chat-role="user"]')].filter((node) => node.textContent === "run tests")).toHaveLength(2);
  expect([...chat.querySelectorAll('[role="button"]')].filter((node) => /First delegate|Second delegate/.test(node.textContent ?? ""))).toHaveLength(2);
});

test("[ADR-0044.D1] duplicate routed prompts within a send render one bubble", async () => {
  const second = { ...timelineSub, id: "sub-two", title: "Second delegate" };
  const routed = (id: number, taskId: string, text: string): DbEvent => ({ ...timelineMessage(id, text), payload: { plan_task_id: taskId, text } });
  await renderTimeline([timelineMain, timelineSub, second], [routed(1, "t1", "delegate work"), routed(2, "sub-one", "run tests"), routed(3, "sub-two", " run tests ")]);
  const chat = container.querySelector("#chat")!;
  expect([...chat.querySelectorAll('[data-chat-role="user"]')].filter((node) => node.textContent === "run tests")).toHaveLength(1);
  expect([...chat.querySelectorAll('[role="button"]')].filter((node) => /First delegate|Second delegate/.test(node.textContent ?? ""))).toHaveLength(2);
});

test("[ADR-0044.D1] duplicate sub-agent prompts keep the earliest nonempty bubble", async () => {
  const second = { ...timelineSub, id: "sub-two", title: "Second delegate" };
  const blank = { ...timelineSub, id: "sub-blank", title: "Blank delegate" };
  const routed = (id: number, taskId: string, text: string): DbEvent => ({ ...timelineMessage(id, text), payload: { plan_task_id: taskId, text } });
  await renderTimeline([timelineMain, timelineSub, second, blank], [routed(3, "sub-one", " Shared "), routed(2, "sub-two", "Shared"), routed(4, "sub-blank", "   ")]);
  const bubbles = [...container.querySelectorAll('[data-chat-role="user"]')];
  expect(bubbles).toHaveLength(1);
  expect(bubbles[0].textContent).toBe("Shared");
});

test("[ADR-0044.D1] elapsed starts at the current non-synthetic turn", async () => {
  const event = (id: number, kind: string, time: string, synthetic = false): DbEvent => ({ id, session_id: 1, task_id: null, kind, payload: { plan_task_id: "sub-one", synthetic }, created_at: `2026-11-28T00:${time}Z` });
  const now = Date.parse("2026-11-28T00:05:00Z");
  const events = [event(1, "tool_call", "00:00"), event(2, "user_message", "01:00"), event(3, "user_message", "04:00"), event(4, "user_message", "04:50", true)];
  expect(agentElapsed(events, [timelineSub], now)).toBe("1:00");
  expect(agentElapsed([events[0], events[3]], [timelineSub], now)).toBe("5:00");
  expect(agentElapsed([events[3]], [timelineSub], now)).toBe("0:00");
});


test("[ADR-0044.D1] rail and composer chip show active agents without moving the composer", async () => {
  const opened: string[] = [], stopped: string[] = [], batches: string[][] = [];
  let notifyResize: (width: number) => void = () => {};
  globalThis.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) {
      notifyResize = (width) => callback([{ contentRect: { width } } as ResizeObserverEntry], this as ResizeObserver);
    }
    observe() { notifyResize(1400); }
    unobserve() {}
    disconnect() {}
  };
  const running = { ...timelineSub, status: "running" as const, model: "model-a" };
  const queued = { ...timelineSub, id: "sub-queued", title: "Queued agent", status: "queued" as const };
  const previous = { ...timelineSub, id: "sub-old", title: "Previous agent" };
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const render = async (tasks: PlanTask[]) => act(async () => { root!.render(<TooltipProvider><Chat session={retrySession} plan={{ ...retryPlan, tasks }} events={[]} busy={false} onApprove={() => {}} onOpenAgent={(id) => opened.push(id)} onStop={(id) => stopped.push(id)} onStopAgents={(ids) => batches.push(ids)} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
  await render([timelineMain, previous]);
  const textarea = container.querySelector("textarea")!;
  const textareaClass = textarea.className, textareaStyle = textarea.getAttribute("style");
  expect(container.querySelector('form [data-feature="CHAT-RAIL"]')).toBeNull();
  await render([timelineMain, previous, running, queued]);
  const chip = container.querySelector<HTMLElement>('form [data-feature="CHAT-RAIL"]')!;
  expect(chip.textContent).toContain("2 agents running · 0:00");
  expect(chip.className).toContain("absolute");
  expect(chip.closest("form")!.className).toContain("relative");
  expect(container.querySelector("textarea")).toBe(textarea);
  expect(textarea.className).toBe(textareaClass);
  expect(textarea.getAttribute("style")).toBe(textareaStyle);
  const rail = container.querySelector<HTMLElement>('aside[aria-label="Agents"]')!;
  expect(rail.parentElement).toBe(container.querySelector("#chat")!.parentElement);
  expect(rail.className).not.toContain("absolute");
  expect(container.querySelector("#chat > div")!.className).not.toContain("min-[1180px]:pe-[320px]");
  const composerWrapper = textarea.closest("form")!.parentElement!;
  expect(composerWrapper.classList.contains("me-[308px]")).toBe(true);
  expect(rail.textContent!.indexOf("First delegate")).toBeLessThan(rail.textContent!.indexOf("Previous agent"));
  expect(rail.querySelector("details")!.open).toBe(false);
  expect(rail.querySelector("summary")!.textContent).toContain("Previous · 1");
  await act(async () => { [...rail.querySelectorAll("button")].find((button) => button.textContent?.includes("First delegate"))!.click(); });
  expect(opened).toEqual(["sub-one"]);
  await act(async () => { [...rail.querySelectorAll("button")].find((button) => button.textContent === "Stop")!.click(); });
  expect(stopped).toEqual(["sub-one"]);
  expect(opened).toEqual(["sub-one"]);
  stopped.length = 0;
  await act(async () => { chip.querySelector("button")!.click(); });
  expect(batches).toEqual([["sub-one", "sub-queued"]]);
  expect(stopped).toEqual([]);
  await act(async () => { notifyResize(800); });
  expect(container.querySelector('aside[aria-label="Agents"]')).toBeNull();
  expect(composerWrapper.classList.contains("me-[308px]")).toBe(false);
  await act(async () => { notifyResize(1060); });
  expect(container.querySelector('aside[aria-label="Agents"]')).not.toBeNull();
  await act(async () => { notifyResize(1059); });
  expect(container.querySelector('aside[aria-label="Agents"]')).toBeNull();
});

test("[ADR-0044.D1] failed and cancelled results show their outcome without reply text", async () => {
  await renderTimeline([timelineMain, timelineSub], [resultEvent(1, { outcome: "failed" }), resultEvent(2, { outcome: "cancelled" })]);
  const rows = [...container.querySelectorAll('[data-chat-role="subagent-result"]')];
  expect(rows.map((row) => row.textContent)).toEqual(["Sub-agent failed · First delegate · 12s ›", "Sub-agent cancelled · First delegate · 12s ›"]);
  expect(rows.every((row) => row.className.includes("text-destructive"))).toBe(true);
});

test("[ADR-0012.D8] tool summary counts by tool, highlights failures and never says Tool action", async () => {
  await renderMain("completed", [timelineMessage(1, "Go"),
    toolEvent(2, { tool_call_id: "a", tool: "bash", target: "ls", status: "in_progress" }), toolEvent(3, { tool_call_id: "a", tool: "bash", target: "ls", status: "failed" }),
    toolEvent(4, { tool_call_id: "b", tool: "bash", status: "completed" }), toolEvent(5, { tool_call_id: "c", tool: "read", status: "completed" }),
    toolEvent(6, { tool_call_id: "d", tool: "grep", status: "completed" }), toolEvent(7, { tool_call_id: "e", tool: "edit", status: "completed" }),
    { id: 8, session_id: 1, task_id: null, kind: "tool_call", payload: { plan_task_id: "t1", status: "completed" }, created_at: "2026-11-28" }, agentReply(9, "ok")]);
  const activity = container.querySelector('[data-chat-role="activity"]')!;
  const summary = activity.querySelector("summary")!;
  expect(summary.textContent).toContain("Ran 6 tools: bash x2, ");
  expect(summary.textContent).toContain("more");
  expect(summary.textContent).toContain("1 failed");
  expect(summary.querySelector(".text-destructive")!.textContent).toContain("1 failed");
  expect(activity.textContent).toContain("bash ls · failed");
  expect(activity.textContent).not.toContain("Tool action");
});
