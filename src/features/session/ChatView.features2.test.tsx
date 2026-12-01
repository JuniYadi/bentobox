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

  const chip = container.querySelector("#route");
  expect(chip?.textContent).toContain("@codex/gpt-5:high");
  const removeBtn = container.querySelector<HTMLButtonElement>("#remove-route");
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
  await act(async () => { container.querySelector<HTMLButtonElement>("#remove-route")!.click(); });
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
  await act(async () => { container.querySelector<HTMLButtonElement>("#remove-route")!.click(); });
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
    return container.querySelector("#route")?.parentElement?.textContent ?? "";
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
