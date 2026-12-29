import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, useState } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { DbEvent } from "../../../src-tauri/src/db/api";
import type { PlanTask } from "./types";
import { attachmentFilters } from "./attachments";
import { promptElement, promptValue } from "../../test-utils/prompt";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const originalResizeObserver = globalThis.ResizeObserver;

let root: Root | undefined;
let container: HTMLDivElement;
let createRoot: typeof CreateRootType;
let Chat: typeof import("./ChatView").Chat;
let RoutingContext: typeof import("./ChatView").RoutingContext;
let shouldAutoCompact: typeof import("./ChatView").shouldAutoCompact;
// Loaded after GlobalRegistrator.register(): Radix captures `document` at import time, so a static import breaks menus.
let agentElapsed: typeof import("./AgentRail").agentElapsed;
let TooltipProvider: typeof import("../../components/ui/tooltip").TooltipProvider;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ TooltipProvider } = await import("../../components/ui/tooltip"));
  ({ Chat, RoutingContext, shouldAutoCompact } = await import("./ChatView"));
  ({ agentElapsed } = await import("./AgentRail"));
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

test("[ADR-0054.D1] write and preview are one seamless editor that preserves the draft", async () => {
  const draft = "**Hello**\n\n```diff\n-old\n+new\n```";
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<TooltipProvider><Chat session={null} draft plan={null} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt={draft} onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>);
  });
  const labels = [...container.querySelectorAll("button")].map((item) => item.textContent);
  expect(labels).not.toContain("Write");
  expect(labels).not.toContain("Preview");
  expect(promptValue(container)).toBe(draft);
  expect(container.querySelector('[data-feature="PROMPT-EDITOR"] .cm-content')?.textContent).toContain("Hello");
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

/** Lay the scroller out in a fake geometry: viewport 200px tall, one 300px row per item. */
function mockScrollerLayout(itemHeight = 300) {
  const original = HTMLElement.prototype.getBoundingClientRect;
  const rect = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: 0, width: 0, height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const viewport = this.closest<HTMLElement>("#chat") ?? (this.id === "chat" ? this : null);
    if (this.id === "chat") return rect(0, 200);
    if (this.dataset.messageId && viewport) {
      const index = [...this.parentElement!.children].indexOf(this);
      return rect(index * itemHeight - viewport.scrollTop, itemHeight);
    }
    return original.call(this);
  };
  return () => { HTMLElement.prototype.getBoundingClientRect = original; };
}
const frame = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });

test("[ADR-0070.D3] the turn rail follows the visible turn and navigates", async () => {
  const restore = mockScrollerLayout();
  try {
    await renderTurn([timelineMain], [timelineMessage(1, "first"), agentReply(2, "reply"), timelineMessage(3, "second")], true);
    const scroll = container.querySelector<HTMLElement>("#chat")!;
    Object.defineProperty(scroll, "clientHeight", { configurable: true, value: 200 });
    Object.defineProperty(scroll, "scrollHeight", { configurable: true, value: 1000 });
    await frame();
    await act(async () => { scroll.scrollTop = 0; scroll.dispatchEvent(new Event("scroll")); });
    await frame();
    const ticks = container.querySelectorAll<HTMLButtonElement>('nav[aria-label="Conversation turns"] button');
    expect(ticks).toHaveLength(2);
    expect(ticks[0].getAttribute("aria-current")).toBe("true");
    await act(async () => ticks[1].click());
    await frame();
    expect(scroll.scrollTop).toBeGreaterThan(0);
    await act(async () => scroll.dispatchEvent(new Event("scroll")));
    await frame();
    expect(ticks[1].getAttribute("aria-current")).toBe("true");
  } finally { restore(); }
});

test("[ADR-0070.D3] the anchor spacer eases out when a turn finishes, unless the reader scrolled up", async () => {
  const restore = mockScrollerLayout();
  try {
    const many = (count: number) => Array.from({ length: count }, (_, i) => i % 2 === 0 ? timelineMessage(i + 1, `question ${i}`) : agentReply(i + 1, `reply ${i}`));
    await renderTurn([runningMain], many(4), true);
    const scroll = container.querySelector<HTMLElement>("#chat")!;
    Object.defineProperty(scroll, "clientHeight", { configurable: true, value: 200 });
    Object.defineProperty(scroll, "scrollHeight", { configurable: true, value: 1000 });
    const spacer = container.querySelector<HTMLElement>("[data-message-scroller-spacer]")!;
    await act(async () => { scroll.scrollTop = 1000; scroll.dispatchEvent(new Event("scroll")); });
    await frame();
    await renderTurn([timelineMain], many(4), false);
    expect(spacer.style.transition).toContain("height");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)); });
    expect(spacer.style.transition).toBe("");

    await renderTurn([runningMain], many(4), false);
    await act(async () => { scroll.dispatchEvent(new WheelEvent("wheel", { deltaY: -50, bubbles: true })); scroll.scrollTop = 300; scroll.dispatchEvent(new Event("scroll")); });
    await frame();
    await renderTurn([timelineMain], many(4), false);
    expect(spacer.style.transition).toBe("");
  } finally { restore(); }
});

test("[ADR-0070.D3] replacing status with a reply in a long chat does not jump to the first message", async () => {
  const restore = mockScrollerLayout();
  try {
    const many = (count: number) => Array.from({ length: count }, (_, i) => i % 2 === 0 ? timelineMessage(i + 1, `question ${i}`) : agentReply(i + 1, `reply ${i}`));
    await renderTurn([runningMain], many(8), true);
    const scroll = container.querySelector<HTMLElement>("#chat")!;
    Object.defineProperty(scroll, "clientHeight", { configurable: true, value: 200 });
    Object.defineProperty(scroll, "scrollHeight", { configurable: true, value: 2700 });
    await frame();
    const calls: number[] = [];
    scroll.scrollTo = ((options: ScrollToOptions) => { calls.push(options.top ?? -1); }) as typeof scroll.scrollTo;
    // Removing the Thinking... status row while adding the reply keeps childList length equal.
    await renderTurn([timelineMain], [...many(8), agentReply(9, "final reply")], false);
    await frame();
    expect(calls.every((top) => top > 0)).toBe(true);
  } finally { restore(); }
});

test("[ADR-0034.D1][ADR-0058.D1] streaming does not move a reader who scrolled up, and Jump to latest reflects it", async () => {
  const restore = mockScrollerLayout();
  try {
    const many = (count: number) => Array.from({ length: count }, (_, i) => i % 2 === 0 ? timelineMessage(i + 1, `question ${i}`) : agentReply(i + 1, `reply ${i}`));
    await renderTurn([timelineMain], many(10), true);
    const scroll = container.querySelector<HTMLElement>("#chat")!;
    Object.defineProperty(scroll, "clientHeight", { configurable: true, value: 200 });
    Object.defineProperty(scroll, "scrollHeight", { configurable: true, value: 1000 });
    await act(async () => { scroll.dispatchEvent(new WheelEvent("wheel", { deltaY: -50, bubbles: true })); scroll.scrollTop = 300; scroll.dispatchEvent(new Event("scroll")); });
    await frame();
    expect(container.querySelector("#jump")!.getAttribute("data-active")).toBe("true");
    await renderTurn([timelineMain], many(11), false);
    await frame();
    expect(scroll.scrollTop).toBe(300);
    await act(async () => { scroll.scrollTop = 3100; scroll.dispatchEvent(new Event("scroll")); });
    await frame();
    expect(container.querySelector("#jump")!.getAttribute("data-active")).toBe("false");
  } finally { restore(); }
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
  const input = promptElement(container)!;
  for (const options of [{ keyCode: 229, isComposing: false }, { keyCode: 13, isComposing: true }, { keyCode: 13, shiftKey: true }]) {
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...options });
    await act(async () => { input.dispatchEvent(event); });
    expect(sends).toBe(0);
    // defaultPrevented is not asserted: CodeMirror may handle Enter itself (newline) while sending stays suppressed.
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

async function renderFailure(reason: string | undefined) {
  const events: DbEvent[] = [retryEvents[0], { ...retryEvents[1], payload: { plan_task_id: "t1", status: "failed", ...(reason === undefined ? {} : { reason }) } }];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(<TooltipProvider><Chat session={retrySession} plan={retryPlan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>));
  return container.querySelector("#error-message")?.textContent;
}

test("[ADR-0034.D1] the error banner shows the agent's failure reason", async () => {
  expect(await renderFailure("ACP agent exited with status 1: invalid API key")).toBe("The last response failed: ACP agent exited with status 1: invalid API key");
});

test("[ADR-0034.D1] the error banner explains a failure from an app restart", async () => {
  expect(await renderFailure("interrupted")).toBe("The last response was interrupted because BentoBox closed while it was running.");
});

test("[ADR-0034.D1] the error banner says when the failure has no recorded reason", async () => {
  expect(await renderFailure(undefined)).toBe("The last response failed. No reason was recorded.");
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
  expect(user.querySelector('[data-feature="CHAT2-3"]')).toBeNull();
  expect(user.closest('[data-slot="message"]')!.nextElementSibling).toBe(activity);
  expect(activity.textContent).toContain("Ran 1 tool");
  await act(async () => { root!.render(<TooltipProvider><Chat session={retrySession} plan={{ ...retryPlan, tasks: [timelineMain] }} events={[message, toolEvent(2), toolEvent(3), agentReply(4, "All done")]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
  const reply = container.querySelector('[data-chat-role="assistant"]')!;
  expect(reply.nextElementSibling?.getAttribute("data-chat-role")).toBe("activity");
  expect(reply.nextElementSibling?.textContent).toContain("Ran 2 tools");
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

test("[ADR-0057.D3] running activity is a single status line with a single Stop button", async () => {
  await renderMain("running", [timelineMessage(1, "Go"), toolEvent(2, { tool_call_id: "a", tool: "Read", status: "in_progress" })]);
  const chat = container.querySelector("#chat")!;
  expect([...chat.querySelectorAll("button")].filter((b) => /^stop$/i.test(b.textContent?.trim() ?? ""))).toHaveLength(1);
  expect(chat.querySelector('[data-slot="reasoning"]')).toBeNull();
  expect(chat.querySelector('[role="status"]')!.textContent).toBe("Running Read...");
});

test("[ADR-0057.D4] [CHAT-12.S4] the turn's latest plan shows as steps", async () => {
  const plan = (id: number, status: string): DbEvent => ({ id, session_id: 1, task_id: null, kind: "plan_update", payload: { plan_task_id: "t1", entries: [{ content: "Map forms", status: "completed" }, { content: "Add dialog", status }, { content: "Open PR", status: "pending" }] }, created_at: "2026-11-28" });
  await renderMain("running", [timelineMessage(1, "Go"), plan(2, "pending"), plan(3, "in_progress")]);
  const steps = [...container.querySelectorAll("[data-plan-step]")].map((step) => step.getAttribute("data-plan-step"));
  expect(steps).toEqual(["completed", "in_progress", "pending"]);
  expect(container.querySelector("[data-plan-steps]")!.textContent).toContain("Steps 1/3");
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

test("[ADR-0070.D1] routed prompts stay on their cards and cards remain anchored to their first event", async () => {
  const second = { ...timelineSub, id: "sub-two", title: "Second delegate" };
  const routed = (id: number, taskId: string, text: string): DbEvent => ({ ...timelineMessage(id, text), payload: { plan_task_id: taskId, text } });
  await renderTimeline([timelineMain, timelineSub, second], [routed(1, "t1", "delegate work"), { ...routed(2, "sub-one", ""), kind: "task_state" }, routed(3, "sub-one", "private prompt"), routed(4, "sub-two", "other prompt")]);
  const chat = container.querySelector("#chat")!;
  expect([...chat.querySelectorAll('[data-chat-role="user"]')].map((node) => node.textContent)).toEqual(["delegate work"]);
  const cards = [...chat.querySelectorAll<HTMLElement>('[data-slot="subagent"]')];
  expect(cards).toHaveLength(2);
  await act(async () => { cards[0].querySelector<HTMLButtonElement>('[data-slot="trace-collapsible-trigger"]')!.click(); });
  expect(cards[0].textContent).toContain("Prompt");
  expect(cards[0].textContent).toContain("private prompt");
  expect(cards[1].textContent).not.toContain("private prompt");
});

test("[ADR-0044.D1] elapsed starts at the current non-synthetic turn", async () => {
  const event = (id: number, kind: string, time: string, synthetic = false): DbEvent => ({ id, session_id: 1, task_id: null, kind, payload: { plan_task_id: "sub-one", synthetic }, created_at: `2026-11-28T00:${time}Z` });
  const now = Date.parse("2026-11-28T00:05:00Z");
  const events = [event(1, "tool_call", "00:00"), event(2, "user_message", "01:00"), event(3, "user_message", "04:00"), event(4, "user_message", "04:50", true)];
  expect(agentElapsed(events, [timelineSub], now)).toBe("1:00");
  expect(agentElapsed([events[0], events[3]], [timelineSub], now)).toBe("5:00");
  expect(agentElapsed([events[3]], [timelineSub], now)).toBe("0:00");
});

test("[ADR-0052.D6] attachment controls require a session or draft; Attach files is only the paperclip button (ADR-0066.D3)", async () => {
  const picked: string[][] = [];
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke: async (cmd: string) => {
    if (cmd === "plugin:dialog|open") return ["/repo/spec.pdf"];
    if (cmd === "attachment_stats") return [{ path: "/repo/spec.pdf", size: 1, file: true }];
    return null;
  } } });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const render = (draft: boolean) => <TooltipProvider><Chat session={null} draft={draft} plan={null} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} onAttach={(paths) => picked.push(paths)} error={null} loading={false} /></TooltipProvider>;
  try {
    await act(async () => { root!.render(render(false)); });
    expect(container.querySelector('button[aria-label="Attach files"]')).toBeNull();
    await act(async () => { root!.render(render(true)); });
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Attach files"]')!;
    expect(button.disabled).toBe(false);
    await act(async () => { button.click(); });
    expect(picked).toEqual([["/repo/spec.pdf"]]);
  } finally { Reflect.deleteProperty(window, "__TAURI_INTERNALS__"); }
});

test("[ADR-0052.D6] an empty project ignores dropped files until a draft is open", async () => {
  const callbacks = new Map<number, (event: unknown) => void>();
  const listeners = new Map<string, number>();
  const attached: string[][] = [];
  let nextId = 0;
  Object.defineProperty(globalThis, "isTauri", { configurable: true, value: true });
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    metadata: { currentWebview: { label: "main" }, currentWindow: { label: "main" } },
    transformCallback: (callback: (event: unknown) => void) => { const id = ++nextId; callbacks.set(id, callback); return id; },
    invoke: async (cmd: string, args?: { event?: string; handler?: number; paths?: string[] }) => {
      if (cmd === "plugin:event|listen") { listeners.set(args!.event!, args!.handler!); return args!.handler; }
      if (cmd === "attachment_stats") return args!.paths!.map((path) => ({ path, size: 1, file: true }));
      return null;
    },
  } });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const render = (draft: boolean) => <TooltipProvider><Chat session={null} draft={draft} plan={null} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} onAttach={(paths) => attached.push(paths)} error={null} loading={false} /></TooltipProvider>;
  const drop = async () => { await act(async () => { callbacks.get(listeners.get("tauri://drag-drop")!)!({ payload: { paths: ["/repo/file.pdf"], position: { x: 10, y: 10 } } }); }); };
  try {
    await act(async () => { root!.render(render(false)); });
    expect(container.querySelector('form[data-feature="CHAT2-4"]')).toBeNull();
    await drop();
    expect(attached).toEqual([]);
    await act(async () => { root!.render(render(true)); });
    container.querySelector<HTMLFormElement>('form[data-feature="CHAT2-4"]')!.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 100, height: 100 });
    await drop();
    expect(attached).toEqual([["/repo/file.pdf"]]);
  } finally {
    await act(async () => root?.unmount()); root = undefined;
    Reflect.deleteProperty(globalThis, "isTauri");
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
    Reflect.deleteProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__");
  }
});


test("[ADR-0048.D2] picking files stats them and hands only the accepted paths to onAttach, leaving the typed text alone", async () => {
  const calls: Array<{ cmd: string; args: unknown }> = [];
  const prompts: string[] = [];
  const attached: string[][] = [];
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke: async (cmd: string, args: unknown) => {
    calls.push({ cmd, args });
    if (cmd === "plugin:dialog|open") return ["/repo/shot.png", "/repo/notes.zip"];
    if (cmd === "attachment_stats") return [
      { path: "/repo/shot.png", size: 2048, file: true },
      { path: "/repo/notes.zip", size: 2048, file: true },
    ];
    return null;
  } } });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<TooltipProvider><Chat session={retrySession} plan={null} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="Please review" onPromptChange={(next) => prompts.push(next)} onAttach={(paths) => attached.push(paths)} error={null} loading={false} /></TooltipProvider>); });
  try {
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="Attach files"]')!.click(); });
    const dialog = calls.find((call) => call.cmd === "plugin:dialog|open");
    expect((dialog!.args as { options: { multiple: boolean; filters: unknown } }).options.multiple).toBe(true);
    expect((dialog!.args as { options: { filters: unknown } }).options.filters).toEqual(attachmentFilters);
    expect(calls.filter((call) => call.cmd === "attachment_stats").map((call) => call.args)).toEqual([{ paths: ["/repo/shot.png", "/repo/notes.zip"] }]);
    expect(attached).toEqual([["/repo/shot.png"]]);
    expect(prompts).toEqual([]);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Skipped notes.zip: not an image, document or code file");
  } finally { Reflect.deleteProperty(window, "__TAURI_INTERNALS__"); }
});

test("[ADR-0048.D1] a file over 10 MB is reported and never attached", async () => {
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke: async (cmd: string) => {
    if (cmd === "plugin:dialog|open") return ["/repo/small.pdf", "/repo/big.pdf"];
    if (cmd === "attachment_stats") return [
      { path: "/repo/small.pdf", size: 1024, file: true },
      { path: "/repo/big.pdf", size: 10 * 1024 * 1024 + 1, file: true },
    ];
    return null;
  } } });
  const attached: string[][] = [];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<TooltipProvider><Chat session={retrySession} plan={null} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} onAttach={(paths) => attached.push(paths)} error={null} loading={false} /></TooltipProvider>); });
  try {
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="Attach files"]')!.click(); });
    expect(attached).toEqual([["/repo/small.pdf"]]);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Skipped big.pdf: larger than 10 MB");
  } finally { Reflect.deleteProperty(window, "__TAURI_INTERNALS__"); }
});

test("[ADR-0048.D2][ADR-0058.D2] attachments render as removal-ready chips in the PromptShell beside the composer text", async () => {
  const detached: string[] = [];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<TooltipProvider><Chat session={retrySession} plan={null} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="Please review" onPromptChange={() => {}} attachments={["/repo/spec.pdf", "/repo/src/main.ts"]} onDetachAttachment={(path) => detached.push(path)} error={null} loading={false} /></TooltipProvider>); });
  const chips = container.querySelector('[data-feature="CHAT-ATTACH"]')!;
  expect(chips.textContent).toContain("spec.pdf");
  expect(chips.textContent).toContain("main.ts");
  expect(chips.closest('[data-slot="prompt-input-attachments"]')!.closest("form")).not.toBeNull();
  expect(promptElement(container)!.closest('[data-slot="prompt-input-editor"]')).not.toBeNull();
  expect(container.querySelector('form [data-slot="prompt-input-toolbar"] [aria-label="Attach files"]')).not.toBeNull();
  expect(promptValue(container)).toBe("Please review");
  await act(async () => { chips.querySelector<HTMLButtonElement>('button[aria-label="Remove spec.pdf"]')!.click(); });
  expect(detached).toEqual(["/repo/spec.pdf"]);
});

for (const action of ["revise", "fork"] as const) {
  for (const outcome of ["success", "concurrent edits", "failure"] as const) {
    test(`[ADR-0048.D2] ${action} sends attachments and preserves the correct draft on ${outcome}`, async () => {
      const { promise: pending, resolve, reject } = Promise.withResolvers<unknown>();
      const calls: Array<{ cmd: string; args: unknown }> = [];
      const forked = { session_id: 77, task_id: "fork-1", branch: "bentobox/sub-one", commit: "abc1234def", uncommitted: false };
      Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke: async (cmd: string, args: unknown) => {
        calls.push({ cmd, args });
        if (cmd === "session_revise_plan" || cmd === "session_fork_from_branch") return pending;
        if (cmd === "list_session_worktrees") return [{ path: "/work/sub-one", branch: "bentobox/sub-one", taskId: "sub-one" }];
        if (cmd === "get_repo_branch") return "main";
        if (cmd === "gh_list_prs") return [];
        return null;
      } } });
      globalThis.ResizeObserver = class {
        constructor(private callback: ResizeObserverCallback) {}
        observe() { this.callback([{ contentRect: { width: 1400 } } as ResizeObserverEntry], this as ResizeObserver); }
        unobserve() {}
        disconnect() {}
      };
      const running = { ...timelineSub, status: "running" as const };
      const plan = action === "revise"
        ? { ...retryPlan, phase: "Plan" as const, approved: false, tasks_started: false, tasks: [timelineMain, { ...timelineMain, id: "t2" }] }
        : { ...retryPlan, tasks: [timelineMain, running] };
      let setText!: (value: string) => void;
      let setFiles!: (value: string[]) => void;
      const navigated: number[] = [];
      function Draft() {
        const [text, updateText] = useState("Please review");
        const [files, updateFiles] = useState(["/repo/spec.pdf", "/repo/keep.ts"]);
        setText = updateText;
        setFiles = updateFiles;
        return <TooltipProvider><Chat session={retrySession} plan={plan} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt={text} onPromptChange={updateText} attachments={files} onDetachAttachment={(path) => updateFiles((current) => current.filter((item) => item !== path))} onForked={(result) => navigated.push(result.session_id)} error={null} loading={false} /></TooltipProvider>;
      }
      container = document.createElement("div"); document.body.append(container); root = createRoot(container);
      try {
        await act(async () => { root!.render(<Draft />); });
        await act(async () => {
          const button = action === "revise" ? container.querySelector<HTMLButtonElement>('button[aria-label="Send"]') : container.querySelector<HTMLButtonElement>('button[aria-label="New session from bentobox/sub-one"]');
          button!.click();
        });
        const call = calls.find((item) => item.cmd === (action === "revise" ? "session_revise_plan" : "session_fork_from_branch"))!;
        expect(call.args).toMatchObject(action === "revise"
          ? { feedback: "Please review\n[attached: /repo/spec.pdf]\n[attached: /repo/keep.ts]\n" }
          : { prompt: "Please review\n[attached: /repo/spec.pdf]\n[attached: /repo/keep.ts]\n" });
        if (outcome === "concurrent edits") {
          await act(async () => { setText("A later draft"); setFiles(["/repo/keep.ts", "/repo/new.ts"]); });
          await act(async () => { setFiles(["/repo/spec.pdf", "/repo/keep.ts", "/repo/new.ts"]); });
        }
        await act(async () => {
          if (outcome === "failure") reject(new Error("failed"));
          else resolve(action === "revise" ? plan : forked);
          await pending.catch(() => {});
        });
        expect(promptValue(container)).toBe(outcome === "success" ? "" : outcome === "failure" ? "Please review" : "A later draft");
        const chips = container.querySelector('[aria-label="Attachments"]');
        if (outcome === "success") expect(chips).toBeNull();
        else if (outcome === "failure") { expect(chips?.textContent).toContain("spec.pdf"); expect(chips?.textContent).toContain("keep.ts"); }
        else { expect(chips?.textContent).toContain("spec.pdf"); expect(chips?.textContent).toContain("new.ts"); expect(chips?.textContent).not.toContain("keep.ts"); }
        if (action === "fork") expect(navigated).toEqual(outcome === "failure" ? [] : [77]);
        if (outcome === "failure") expect(container.querySelector('[role="alert"]')?.textContent).toContain("failed");
      } finally { Reflect.deleteProperty(window, "__TAURI_INTERNALS__"); }
    });
  }
}

test("[ADR-0046.D1][ADR-0061.D4] rail lists only active agents, keeps the composer in place, and exposes reply actions", async () => {
  const opened: string[] = [], stopped: string[] = [], batches: string[][] = [], forked: string[] = [];
  let notifyResize: (width: number) => void = () => {};
  globalThis.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) {
      notifyResize = (width) => callback([{ contentRect: { width } } as ResizeObserverEntry], this as ResizeObserver);
    }
    observe() { notifyResize(1400); }
    unobserve() {}
    disconnect() {}
  };
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke: async (cmd: string) => {
    if (cmd === "list_session_worktrees") return [{ path: "/work/sub-one", branch: "bentobox/sub-one", taskId: "sub-one" }];
    if (cmd === "get_repo_branch") return "main";
    if (cmd === "gh_list_prs") return [{ number: 12, title: "Fix", state: "OPEN", url: "https://example.invalid/pr/12", headRefName: "bentobox/sub-one" }];
    if (cmd === "session_fork_from_branch") return { session_id: 77, task_id: "fork-1", branch: "bentobox/sub-one", commit: "abc1234def", uncommitted: false };
    return null;
  } } });
  const clipboard = { text: "", writeText: async (value: string) => { clipboard.text = value; } };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
  const now = new Date().toISOString();
  const running = { ...timelineSub, status: "running" as const, model: "model-a" };
  const queued = { ...timelineSub, id: "sub-queued", title: "Queued agent", status: "queued" as const };
  const finished = { ...timelineSub, id: "sub-old", title: "Finished agent", status: "completed" as const };
  const replies: DbEvent[] = [{ id: 9, session_id: 1, task_id: null, kind: "agent_message", payload: { plan_task_id: "sub-one", text: "Found the bug" }, created_at: now }];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const render = async (tasks: PlanTask[]) => act(async () => { root!.render(<TooltipProvider><Chat session={retrySession} plan={{ ...retryPlan, tasks }} events={replies} busy={false} onApprove={() => {}} onOpenAgent={(id) => opened.push(id)} onStop={(id) => stopped.push(id)} onStopAgents={(ids) => batches.push(ids)} onForked={(forkedSession) => forked.push(`${forkedSession.session_id}:${forkedSession.branch}@${forkedSession.commit}`)} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
  await render([timelineMain, finished]);
  const textarea = promptElement(container)!;
  const textareaClass = textarea.className, textareaStyle = textarea.getAttribute("style");
  expect(container.querySelector('form [data-feature="CHAT-RAIL"]')).toBeNull();
  expect(container.querySelector('aside[aria-label="Agents"]')).toBeNull();
  await render([timelineMain, finished, running, queued]);
  const chip = container.querySelector<HTMLElement>('form [data-feature="CHAT-RAIL"]')!;
  expect(chip.textContent).toContain("2 agents running · 0:00");
  expect(chip.className).toContain("absolute");
  expect(chip.closest("form")!.className).toContain("relative");
  expect(promptElement(container)).toBe(textarea);
  expect(textarea.className).toBe(textareaClass);
  expect(textarea.getAttribute("style")).toBe(textareaStyle);
  const rail = container.querySelector<HTMLElement>('aside[aria-label="Agents"]')!;
  expect(rail.parentElement).toBe(container.querySelector("#chat")!.closest('[data-slot="message-scroller"]')!.parentElement);
  expect(rail.className).not.toContain("absolute");
  const composerWrapper = textarea.closest("form")!.parentElement!;
  // ADR-0061.D4: the rail's space is padding on an outer row, so the centered composer column keeps both auto margins.
  expect(composerWrapper.classList.contains("me-[308px]")).toBe(false);
  expect(composerWrapper.classList.contains("mx-auto")).toBe(true);
  expect(composerWrapper.parentElement!.getAttribute("data-chat-role")).toBe("composer-row");
  expect(composerWrapper.parentElement!.classList.contains("pe-[308px]")).toBe(true);
  expect(rail.textContent).toContain("Active agents · 2");
  expect(rail.textContent).not.toContain("Finished agent");
  expect(rail.querySelector("details")).toBeNull();
  await act(async () => { await Promise.resolve(); });
  expect(rail.textContent).toContain("bentobox/sub-one");
  expect(rail.textContent).toContain("PR #12");
  await act(async () => { [...rail.querySelectorAll("button")].find((button) => button.textContent?.includes("First delegate"))!.click(); });
  expect(opened).toEqual(["sub-one"]);
  await act(async () => { [...rail.querySelectorAll("button")].find((button) => button.textContent === "Stop")!.click(); });
  expect(stopped).toEqual(["sub-one"]);
  stopped.length = 0;
  await act(async () => { chip.querySelector("button")!.click(); });
  expect(batches).toEqual([["sub-one", "sub-queued"]]);
  expect(stopped).toEqual([]);
  await act(async () => { [...rail.querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === "Copy reply from First delegate")!.click(); });
  expect(clipboard.text).toBe("Found the bug");
  await act(async () => { [...rail.querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === "New session from bentobox/sub-one")!.click(); });
  expect(forked).toEqual(["77:bentobox/sub-one@abc1234def"]);
  await act(async () => { notifyResize(800); });
  expect(container.querySelector('aside[aria-label="Agents"]')).toBeNull();
  expect(composerWrapper.classList.contains("me-[308px]")).toBe(false);
  await act(async () => { notifyResize(1060); });
  expect(container.querySelector('aside[aria-label="Agents"]')).not.toBeNull();
});

test("[ADR-0047.D1] reply and rail copy report clipboard failure", async () => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("denied"); } } });
  globalThis.ResizeObserver = class {
    constructor(private callback: ResizeObserverCallback) {}
    observe() { this.callback([{ contentRect: { width: 1400 } } as ResizeObserverEntry], this as ResizeObserver); }
    unobserve() {}
    disconnect() {}
  };
  const running = { ...timelineSub, status: "running" as const };
  const events: DbEvent[] = [agentReply(1, "Main answer"), { id: 2, session_id: 1, task_id: null, kind: "agent_message", payload: { plan_task_id: running.id, text: "Delegate answer" }, created_at: "2026-11-28" }];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  try {
    await act(async () => { root!.render(<TooltipProvider><Chat session={retrySession} plan={{ ...retryPlan, tasks: [timelineMain, running] }} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="Copy reply"]')!.click(); });
    expect(container.querySelector('[data-chat-role="assistant"] button')?.textContent).toBe("Copy unavailable");
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="Copy reply from First delegate"]')!.click(); });
    expect(container.querySelector('button[aria-label="Copy unavailable for First delegate"]')?.textContent).toBe("Copy unavailable");
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

test("[ADR-0046.D1] worktree agents without a branch do not borrow the repository branch or its PR", async () => {
  globalThis.ResizeObserver = class {
    constructor(private callback: ResizeObserverCallback) {}
    observe() { this.callback([{ contentRect: { width: 1400 } } as ResizeObserverEntry], this as ResizeObserver); }
    unobserve() {}
    disconnect() {}
  };
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke: async (cmd: string, args: { assigned?: boolean }) => {
    if (cmd === "list_session_worktrees") return [];
    if (cmd === "get_repo_branch") return "main";
    if (cmd === "gh_list_prs") return args.assigned === false ? [{ number: 42, url: "https://example.invalid/42", headRefName: "main" }] : [];
    return null;
  } } });
  const queued = { ...timelineSub, status: "queued" as const, worktree: true };
  const direct = { ...timelineSub, id: "direct", title: "Direct agent", status: "running" as const, worktree: false };
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  try {
    await act(async () => { root!.render(<TooltipProvider><Chat session={retrySession} plan={{ ...retryPlan, tasks: [timelineMain, queued, direct] }} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onForked={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
    const rows = [...container.querySelectorAll('aside[aria-label="Agents"] li')];
    expect(rows[0].querySelector('[aria-label^="Branch "]')).toBeNull();
    expect(rows[0].textContent).not.toContain("PR #42");
    expect(rows[0].querySelector<HTMLButtonElement>('button[aria-label^="New session"]')?.disabled).toBe(true);
    expect(rows[1].querySelector('[aria-label="Branch main"]')).not.toBeNull();
    expect(rows[1].textContent).toContain("PR #42");
    expect(rows[1].querySelector<HTMLButtonElement>('button[aria-label^="New session"]')?.disabled).toBe(false);
  } finally { Reflect.deleteProperty(window, "__TAURI_INTERNALS__"); }
});

test("[ADR-0044.D1] failed and cancelled results show their outcome without reply text", async () => {
  await renderTimeline([timelineMain, timelineSub], [resultEvent(1, { outcome: "failed" }), resultEvent(2, { outcome: "cancelled" })]);
  const rows = [...container.querySelectorAll('[data-chat-role="subagent-result"]')];
  expect(rows.map((row) => row.textContent)).toEqual(["Sub-agent failed · First delegate · 12s ›", "Sub-agent cancelled · First delegate · 12s ›"]);
  expect(rows.every((row) => row.className.includes("text-destructive"))).toBe(true);
});

test("[ADR-0012.D8][ADR-0057.D1] tool summary counts by tool, highlights failures and never says Tool action", async () => {
  await renderMain("completed", [timelineMessage(1, "Go"),
    toolEvent(2, { tool_call_id: "a", tool: "bash", target: "ls", status: "in_progress" }), toolEvent(3, { tool_call_id: "a", tool: "bash", target: "ls", status: "failed" }),
    toolEvent(4, { tool_call_id: "b", tool: "bash", status: "completed" }), toolEvent(5, { tool_call_id: "c", tool: "read", status: "completed" }),
    toolEvent(6, { tool_call_id: "d", tool: "grep", status: "completed" }), toolEvent(7, { tool_call_id: "e", tool: "edit", status: "completed" }),
    { id: 8, session_id: 1, task_id: null, kind: "tool_call", payload: { plan_task_id: "t1", status: "completed" }, created_at: "2026-11-28" }, agentReply(9, "ok")]);
  const activity = container.querySelector('[data-chat-role="activity"]')!;
  const summary = activity.querySelector("[data-activity-summary]")!;
  expect(summary.textContent).toContain("Ran 6 tools");
  expect(summary.textContent).toContain("1 failed");
  expect(summary.querySelector(".text-destructive")!.textContent).toContain("1 failed");
  expect(activity.querySelector("[data-activity-failed]")!.textContent).toContain("bash ls · failed");
  expect(activity.textContent).not.toContain("Tool action");
});

const sessionEvent = (id: number, kind: string, payload: Record<string, unknown>): DbEvent => ({ id, session_id: 1, task_id: null, kind, payload: payload as DbEvent["payload"], created_at: "2026-12-05" });

test("[ADR-0049.D1] the conversation of an earlier, replaced run stays visible above the current run", async () => {
  await renderTimeline([timelineMain], [
    sessionEvent(1, "user_message", { plan_task_id: "old", text: "Earlier question" }),
    sessionEvent(2, "agent_message", { plan_task_id: "old", text: "Earlier answer" }),
    sessionEvent(3, "agent_message", { plan_task_id: "sub-x", text: "Sub-agent chatter" }),
    timelineMessage(4, "Follow-up"),
  ]);
  const chat = container.querySelector("#chat")!;
  expect(chat.textContent).toContain("Earlier question");
  expect(chat.textContent).toContain("Earlier answer");
  expect(chat.textContent).not.toContain("Sub-agent chatter");
  expect(chat.querySelector('[role="separator"]')?.textContent).toContain("Continued in a new run");
  expect(container.textContent).toContain("Follow-up");
});

test("[ADR-0049.D3] a compaction shows as one row that expands to its summary", async () => {
  await renderTimeline([timelineMain], [
    timelineMessage(1, "Go"),
    sessionEvent(2, "compaction", { plan_task_id: "t1", compaction_id: "c1", status: "in_progress" }),
    sessionEvent(3, "compaction_summary_chunk", { plan_task_id: "t1", compaction_id: "c1", text: "Summary text" }),
    sessionEvent(4, "compaction", { plan_task_id: "t1", compaction_id: "c1", status: "completed" }),
  ]);
  const rows = container.querySelectorAll('[data-chat-role="compaction"]');
  expect(rows).toHaveLength(1);
  expect(rows[0].querySelector("summary")?.textContent).toBe("Context compacted");
  expect(rows[0].textContent).toContain("Summary text");
});

test("[ADR-0066.D4] [ADR-0049.D3] [ADR-0066.D2] context ring always shows and Auto-compact appears only for a live run whose agent advertises compact", async () => {
  const compacted: string[] = [];
  const render = async (events: DbEvent[]) => {
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => { root!.render(<TooltipProvider><Chat session={retrySession} plan={{ ...retryPlan, tasks: [{ ...timelineMain, status: "review" }] }} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onCompact={(id) => compacted.push(id)} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
  };
  await render([timelineMessage(1, "Go")]);
  expect(container.querySelector('[data-feature="CHAT-CONTEXT"]')?.textContent).toBe("Context usage not reported yet");
  await act(async () => root?.unmount()); root = undefined; container.remove();
  await render([timelineMessage(1, "Go"), sessionEvent(2, "acp_usage_snapshot", { plan_task_id: "t1", used: 12_400, size: 200_000 })]);
  expect(container.querySelector('[data-feature="CHAT-CONTEXT"]')?.textContent).toBe("Context 12k / 200k");
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="More options"]')!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); });
  expect(document.querySelector('[data-feature="CHAT-COMPACT"]')).toBeNull();
  await act(async () => root?.unmount()); root = undefined; container.remove();
  await render([timelineMessage(1, "Go"), sessionEvent(2, "available_commands", { plan_task_id: "t1", commands: ["compact"] })]);
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="More options"]')!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); });
  expect(document.querySelector('[data-feature="CHAT-COMPACT"]')?.textContent).toBe("Auto-compact context");
  expect(compacted).toEqual([]);
});

test("[ADR-0066.D2] an idle run at 85% of the context window compacts once, and not below it", async () => {
  const compacted: string[] = [];
  const mount = async (used: number) => {
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => { root!.render(<TooltipProvider><Chat session={retrySession} plan={{ ...retryPlan, tasks: [{ ...timelineMain, status: "review" }] }} events={[timelineMessage(1, "Go"), sessionEvent(2, "available_commands", { plan_task_id: "t1", commands: ["compact"] }), sessionEvent(3, "acp_usage_snapshot", { plan_task_id: "t1", used, size: 200_000 })]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onCompact={(id) => compacted.push(id)} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
  };
  await mount(169_999);
  expect(compacted).toEqual([]);
  await act(async () => root?.unmount()); root = undefined; container.remove();
  await mount(170_000);
  expect(compacted).toEqual(["t1"]);
});

test("[ADR-0066.D2] shouldAutoCompact needs an idle run, an advertised command, 85% usage, and no compaction in flight", () => {
  const base = { enabled: true, status: "review", canCompact: true, used: 170, size: 200, compacting: false };
  expect(shouldAutoCompact(base)).toBe(true);
  expect(shouldAutoCompact({ ...base, enabled: false })).toBe(false);
  expect(shouldAutoCompact({ ...base, status: "running" })).toBe(false);
  expect(shouldAutoCompact({ ...base, canCompact: false })).toBe(false);
  expect(shouldAutoCompact({ ...base, compacting: true })).toBe(false);
  expect(shouldAutoCompact({ ...base, used: 169 })).toBe(false);
  expect(shouldAutoCompact({ ...base, size: 0 })).toBe(false);
});

const runningMain: PlanTask = { ...timelineMain, status: "running" };
async function renderTurn(tasks: PlanTask[], events: DbEvent[], first: boolean) {
  const plan = { ...retryPlan, tasks };
  const node = <TooltipProvider><Chat session={retrySession} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>;
  if (first) { container = document.createElement("div"); document.body.append(container); root = createRoot(container); }
  await act(async () => root!.render(node));
}

test("[ADR-0058.D1] when a turn finishes the viewport anchors at the start of the final answer", async () => {
  const restore = mockScrollerLayout();
  try {
    const prompt = timelineMessage(1, "Run tools");
    await renderTurn([runningMain], [prompt, toolEvent(2, { status: "in_progress" })], true);
    const scroll = container.querySelector<HTMLElement>("#chat")!;
    const calls: number[] = [];
    scroll.scrollTo = ((options: ScrollToOptions) => { calls.push(options.top ?? -1); }) as typeof scroll.scrollTo;
    await frame();
    calls.length = 0;
    await renderTurn([timelineMain], [prompt, toolEvent(2, { status: "completed" }), agentReply(4, "All done")], false);
    await frame();
    // The answer is the second item (index 1) at 300px; it must be the scroll target.
    expect(calls).toContain(300);
  } finally { restore(); }
});

test("[ADR-0058.D1] a short final answer follows the end instead of anchoring, leaving no blank area", async () => {
  const restore = mockScrollerLayout(100);
  try {
    const prompt = timelineMessage(1, "Run tools");
    await renderTurn([runningMain], [prompt, toolEvent(2, { status: "in_progress" })], true);
    const scroll = container.querySelector<HTMLElement>("#chat")!;
    const calls: number[] = [];
    scroll.scrollTo = ((options: ScrollToOptions) => { calls.push(options.top ?? -1); }) as typeof scroll.scrollTo;
    await frame();
    calls.length = 0;
    await renderTurn([timelineMain], [prompt, toolEvent(2, { status: "completed" }), agentReply(4, "All done")], false);
    await frame();
    // Anchoring would target the answer's top (100px); a short answer must not.
    expect(calls).not.toContain(100);
  } finally { restore(); }
});

test("[ADR-0058.D1] a reader who scrolled up is not moved to the answer when the turn finishes", async () => {
  const restore = mockScrollerLayout();
  try {
    const prompt = timelineMessage(1, "Run tools");
    const earlier = Array.from({ length: 6 }, (_, i) => i % 2 === 0 ? agentReply(i + 2, `old ${i}`) : timelineMessage(i + 2, `ask ${i}`));
    await renderTurn([runningMain], [prompt, ...earlier, toolEvent(8, { status: "in_progress" })], true);
    const scroll = container.querySelector<HTMLElement>("#chat")!;
    const calls: number[] = [];
    scroll.scrollTo = ((options: ScrollToOptions) => { calls.push(options.top ?? -1); }) as typeof scroll.scrollTo;
    await frame();
    calls.length = 0;
    await renderTurn([timelineMain], [prompt, toolEvent(2, { status: "completed" }), agentReply(4, "All done")], false);
    await frame();
    // The answer is the second item (index 1) at 300px; it must be the scroll target.
    expect(calls).toContain(300);
  } finally { restore(); }
});

test("[ADR-0058.D1] a reader who scrolled up is not moved to the answer when the turn finishes", async () => {
  const restore = mockScrollerLayout();
  try {
    const prompt = timelineMessage(1, "Run tools");
    const earlier = Array.from({ length: 6 }, (_, i) => agentReply(10 + i, `old ${i}`));
    await renderTurn([runningMain], [prompt, ...earlier.map((e) => ({ ...e, id: e.id - 8 + 1 })), toolEvent(20, { status: "in_progress" })].map((e, i) => ({ ...e, id: i + 1 })), true);
    const scroll = container.querySelector<HTMLElement>("#chat")!;
    Object.defineProperty(scroll, "clientHeight", { configurable: true, value: 200 });
    const calls: number[] = [];
    scroll.scrollTo = ((options: ScrollToOptions) => { calls.push(options.top ?? -1); }) as typeof scroll.scrollTo;
    await act(async () => { scroll.dispatchEvent(new WheelEvent("wheel", { deltaY: -50, bubbles: true })); scroll.scrollTop = 0; scroll.dispatchEvent(new Event("scroll")); });
    await frame();
    calls.length = 0;
    const events = [prompt, ...earlier.map((e, i) => ({ ...e, id: i + 2 })), toolEvent(8, { status: "completed" }), agentReply(9, "All done")];
    await renderTurn([timelineMain], events, false);
    await frame();
    expect(calls).toEqual([]);
  } finally { restore(); }
});


test("[ADR-0070.D2] Copy returns the full reply and expansion survives a remount", async () => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const written = { text: "" };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { written.text = value; } } });
  const scrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => 5000 });
  try {
    const full = Array.from({ length: 80 }, (_, i) => `line ${i}`).join("\n");
    const events = [timelineMessage(1, "question"), agentReply(2, full)];
    await renderTurn([timelineMain], events, true);
    const reply = () => container.querySelector('[data-chat-role="assistant"]')!;
    await act(async () => reply().querySelector<HTMLButtonElement>('button[aria-label="Copy reply"]')!.click());
    expect(written.text).toBe(full);
    const more = () => [...reply().querySelectorAll("button")].find((b) => b.textContent === "Show more" || b.textContent === "Show less")!;
    await act(async () => more().click());
    expect(more().textContent).toBe("Show less");
    await act(async () => root!.unmount());
    container.remove();
    await renderTurn([timelineMain], events, true);
    expect(more().textContent).toBe("Show less");
  } finally {
    if (scrollHeight) Object.defineProperty(HTMLElement.prototype, "scrollHeight", scrollHeight);
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard); else Reflect.deleteProperty(navigator, "clipboard");
  }
});

test("[ADR-0052.D1] without a session or draft there is no composer, only the New session empty state", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<TooltipProvider><Chat session={null} plan={null} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
  expect(container.querySelector('form[data-feature="CHAT2-4"]')).toBeNull();
  expect(container.textContent).toContain("Belum ada session aktif");
  expect([...container.querySelectorAll("button")].some((b) => b.textContent === "New session")).toBe(true);
});

test("[ADR-0020.D4] [CHAT-13.S2] a command the agent does not offer is named in the chat", async () => {
  await renderTurn([timelineMain], [timelineMessage(1, "/nope"), sessionEvent(2, "command_not_run", { plan_task_id: "t1", name: "nope" })], true);
  expect(container.textContent).toContain("/nope was sent as text");
});
