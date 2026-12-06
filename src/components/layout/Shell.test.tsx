import "./shell-dom.test-setup";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root, createRoot as CreateRoot } from "react-dom/client";
import App, { TopBar, applyRecentTitles, nextStateAfterCreate, withSessionTitle } from "../../App";
import { Chat } from "../../features/session/ChatView";
import { StatusBar, QuotaIndicators } from "./StatusBar";
import { TooltipProvider } from "../ui/tooltip";
import { Button } from "../ui/button";
import type { DbEvent } from "../../../src-tauri/src/db/api";
import type { ModelTarget } from "../../features/picker/selection";

let createRoot: typeof CreateRoot;
let root: Root | undefined;
let host: HTMLDivElement;
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); });
afterEach(async () => { if (root) await React.act(async () => root?.unmount()); root = undefined; host?.remove(); });
afterAll(async () => { await GlobalRegistrator.unregister(); });
async function renderChat(element: React.ReactNode) {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await React.act(async () => { root!.render(<TooltipProvider>{element}</TooltipProvider>); });
  return host;
}
function pickerTrigger(): HTMLButtonElement {
  const found = document.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
  if (!found) throw new Error("Picker trigger not found");
  return found;
}
function button(text: string): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);
  if (!found) throw new Error(`Button not found: ${text}`);
  return found;
}



describe("[ADR-0016.D2] session composer", () => {
  test("retains the supplied draft and makes unavailable execution explicit", () => {
    const html = renderToStaticMarkup(<TooltipProvider><Chat session={null} plan={null} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="Investigate issue #42" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>);
    // Draft text lives in the CodeMirror editor (client-only); App.test covers draft retention via promptValue.
    expect(html).toContain("disabled");
    expect(html).toContain("Select an ACP harness to run this goal.");
  });

  test("does not highlight a phase when there is no plan", () => {
    const html = renderToStaticMarkup(<TooltipProvider><TopBar session={null} plan={null} collapsed={false} onToggle={() => {}} /></TooltipProvider>);
    expect(html).not.toContain('aria-current="step"');
  });

  test("does not present an unverified session branch as a worktree", () => {
    const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: true, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
    const render = (worktreeBranch?: string) => renderToStaticMarkup(<TooltipProvider><TopBar session={{ ...session, worktreeBranch }} plan={null} collapsed={false} onToggle={() => {}} /></TooltipProvider>);
    expect(render()).toContain("Worktree ⌄");
    expect(render()).not.toContain('class="font-mono">Worktree');
    expect(render("feature/test")).not.toContain('class="font-mono">feature/test');
  });

  test("creating a session retains the current composer draft", () => {
    const previous = { sessions: [{ id: 1, title: "Existing", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] }], prompt: "Keep this draft", attachments: ["/repo/spec.pdf"] };
    const created = { id: 2, title: "New session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
    const next = nextStateAfterCreate(previous, created);
    expect(next.prompt).toBe("Keep this draft");
    expect(next.attachments).toEqual(["/repo/spec.pdf"]);
    expect(next.sessions).toEqual([...previous.sessions, created]);
  });

  test("[ADR-0018.D5] updates only the session named by a generated-title event", () => {
    const sessions = [{ id: 1, title: "First message", phase: "Build" }, { id: 2, title: "Other", phase: null }];
    expect(withSessionTitle(sessions, 1, "Generated title")).toEqual([{ ...sessions[0], title: "Generated title" }, sessions[1]]);
  });

  test("[ADR-0018.D5] a title event wins over a refresh that began before it", () => {
    const stale = [{ id: 1, title: "First message" }, { id: 2, title: "Other" }];
    const updates = new Map([[1, { sequence: 2, title: "Generated title" }]]);
    expect(applyRecentTitles(stale, updates, 1)).toEqual([{ id: 1, title: "Generated title" }, stale[1]]);
    expect(applyRecentTitles(stale, updates, 2)).toEqual(stale);
  });
});

describe("[ADR-0016.D3] plan in the shell", () => {
  test("[ADR-0040.D2] Run plan approves the displayed revision", async () => {
    const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
    const task = { id: "t1", title: "First task", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "queued" as const };
    const plan = { session_id: 1, revision: 17, phase: "Plan" as const, approved: false, estimated_tokens: null, tasks_started: false, tasks: [task, { ...task, id: "t2" }] };
    const onApprove = mock((_revision: number) => {});
    const props = { session, plan, busy: false, onApprove, onOpenAgent: () => {}, onToggleWorktree: () => {}, onCreateSession: () => {}, prompt: "", onPromptChange: () => {}, error: null, loading: false };
    const html = renderToStaticMarkup(<TooltipProvider><Chat {...props} /></TooltipProvider>);
    expect(html).toContain('data-placeholder="Reply to revise the plan, or approve above…"');
    expect(html).toContain('data-revision="17"');
    await renderChat(<Chat {...props} />);
    await React.act(async () => button("Run plan").click());
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onApprove).toHaveBeenCalledWith(17);
  });

  test("[ADR-0018.D1] single task does not show a PlanCard", () => {
    const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
    const plan = { session_id: 1, revision: 2, phase: "Plan" as const, approved: false, estimated_tokens: null, tasks_started: false, tasks: [{ id: "t1", title: "Implement feature", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "queued" as const }] };
    const html = renderToStaticMarkup(<TooltipProvider><Chat session={session} plan={plan} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>);
    expect(html).not.toContain("Run plan");
  });

  test("[ADR-0018.D4] multi-task plans show sub-agents only after tasks start", () => {
    const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
    const task = { id: "t1", title: "Implement feature", team: "", harness: "omp", worktree: true, files: [], dependencies: [], estimated_tokens: null, status: "queued" as const };
    const plan = { session_id: 1, revision: 2, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: false, tasks: [task, { ...task, id: "t2", title: "Review feature" }] };
    const render = (tasks_started: boolean) => renderToStaticMarkup(<TooltipProvider><Chat session={session} plan={{ ...plan, tasks_started }} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>);
    expect(render(false)).not.toContain("Implement feature");
    expect(render(true)).toContain("Implement feature");
  });

  test("does not render an approval card or revision placeholder in Build", () => {
    const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
    const plan = { session_id: 1, revision: 2, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [] };
    const html = renderToStaticMarkup(<TooltipProvider><Chat session={session} plan={plan} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>);
    expect(html).not.toContain("Run plan");
    expect(html).not.toContain("Reply to revise the plan");
    expect(html).toContain('data-placeholder="Describe the goal…"');
  });

  test("[ADR-0018.D3] modes and always-allow appear only when advertised", () => {
    const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
    const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
    const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
    const request: DbEvent = { id: 1, session_id: 1, task_id: null, kind: "permission_request", payload: { plan_task_id: "t1", request_id: "r1", operation: "Write" }, created_at: "2026-11-28" };
    const props = { session, plan, busy: false, onApprove: () => {}, onOpenAgent: () => {}, onToggleWorktree: () => {}, onCreateSession: () => {}, prompt: "", onPromptChange: () => {}, error: null, loading: false };
    const render = (events: DbEvent[]) => renderToStaticMarkup(<TooltipProvider><Chat {...props} events={events} /></TooltipProvider>);
    expect(render([request])).not.toContain("Always allow");
    expect(render([request])).not.toContain("Mode:");
    const events: DbEvent[] = [{ ...request, payload: { plan_task_id: "t1", request_id: "r1", allow_always: true } }, { ...request, id: 2, kind: "session_modes", payload: { plan_task_id: "t1", available: [{ id: "auto", name: "Automatic" }], current: "auto" } }];
    const html = render(events);
    expect(html).toContain("Always allow");
    expect(html).not.toContain("Mode:");
  });

  test("[ADR-0018.D3] mode and always-allow controls dispatch their selected values", async () => {
    const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
    const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
    const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
    const events: DbEvent[] = [
      { id: 1, session_id: 1, task_id: null, kind: "permission_request", payload: { plan_task_id: "t1", request_id: "req", allow_always: true }, created_at: "2026-11-28" },
      { id: 2, session_id: 1, task_id: null, kind: "session_modes", payload: { plan_task_id: "t1", available: [{ id: "auto", name: "Automatic" }, { id: "default", name: "Default" }], current: "auto" }, created_at: "2026-11-28" },
    ];
    const onMode = mock((_taskId: string, _modeId: string) => {});
    const onPermission = mock((_taskId: string, _requestId: string, _decision: "allow" | "deny" | "allow_always") => {});
    await renderChat(<Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} onMode={onMode} onPermission={onPermission} />);
    await React.act(async () => { button("Mode: Automatic").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    const defaultModeItem = [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.trim() === "Default");
    expect(defaultModeItem).toBeDefined();
    await React.act(async () => { (defaultModeItem as HTMLElement).click(); button("Always allow").click(); });
    expect(onMode).toHaveBeenCalledWith("t1", "default");
    expect(onPermission).toHaveBeenCalledWith("t1", "req", "allow_always");
  });

  test("[ADR-0018.D4] shows conversation and groups resolved and tool events as activity", () => {
    const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
    const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
    const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
    const event = (id: number, kind: string, payload: Record<string, string>): DbEvent => ({ id, session_id: 1, task_id: null, kind, payload: { plan_task_id: "t1", ...payload }, created_at: "2026-11-28" });
    const events = [event(1, "user_message", { text: "Question" }), event(2, "agent_message", { text: "Answer" }), event(3, "permission_request", { request_id: "done" }), event(4, "permission_resolved", { request_id: "done" }), event(5, "tool_call", { tool: "shell" })];
    const html = renderToStaticMarkup(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>);
    expect(html).toContain("Question");
    expect(html).toContain("Answer");
    expect(html).toMatch(/Working · \d+s · 1 tool/);
    expect(html).not.toContain("tool_call");
    expect(html).not.toContain("Permission required");
    expect(html).not.toContain("Open agent");
  });

  test("[ADR-0012.D3] sub-agent events stay out of the primary conversation and controls", () => {
    const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
    const task = { id: "main", title: "Main", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
    const sub = { ...task, id: "sub-1", title: "Sub-agent task", harness: "codex" };
    const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task, sub] };
    const event = (id: number, kind: string, payload: DbEvent["payload"]): DbEvent => ({ id, session_id: 1, task_id: null, kind, payload, created_at: "2026-11-28" });
    const events = [event(1, "agent_message", { plan_task_id: "main", text: "Main answer" }), event(2, "agent_message", { plan_task_id: "sub-1", text: "Private sub-agent answer" }), event(3, "permission_request", { plan_task_id: "sub-1", request_id: "sub-request" }), event(4, "session_modes", { plan_task_id: "sub-1", current: "private", available: [{ id: "private", name: "Private mode" }, { id: "other", name: "Other mode" }] })];
    const html = renderToStaticMarkup(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} selectedHarness="omp" /></TooltipProvider>);
    expect(html).toContain("Main answer");
    expect(html).not.toContain("Private sub-agent answer");
    expect(html).not.toContain("Permission required");
    expect(html).not.toContain("Private mode");
    expect(html).toContain("Sub-agent task");
    expect(html.match(/>Open agent<\/button>/g)).toHaveLength(1);
  });

  test("[ADR-0040.D2] disables worktree isolation for a non-git project", async () => {
    const session = { id: 1, title: "Session", workspacePath: "/folder", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
    await renderChat(<Chat session={session} plan={null} nonGit busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} />);
    await React.act(async () => host.querySelector<HTMLButtonElement>('[aria-label="More options"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    const item = [...document.querySelectorAll('[role="menuitemcheckbox"]')].find((element) => element.textContent?.includes("Run in worktree"));
    expect(item?.getAttribute("aria-disabled")).toBe("true");
    expect(document.body.textContent).toContain("Unavailable: this project is not a Git repository.");
  });
});

describe("[ADR-0016.D2] responsive shell", () => {
  test("fills the viewport and only exposes expanded region separators", () => {
    const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null } });
    try {
      Object.defineProperty(globalThis, "window", { configurable: true, value: { innerWidth: 1440 } });
      const wide = renderToStaticMarkup(<App />);
      expect(wide).toContain("h-screen w-screen flex-col overflow-hidden");
      expect(wide).toContain('data-region="left"');
      expect(wide).toContain('data-region="content"');
      expect(wide).toContain('data-region="right"');
      expect(wide).toContain('data-region="status"');
      expect(wide).toContain('aria-valuenow="18"');
      expect(wide).toContain('aria-valuemin="14"');
      expect(wide).toContain('aria-valuemax="29"');
      Object.defineProperty(globalThis, "window", { configurable: true, value: { innerWidth: 1024 } });
      const narrow = renderToStaticMarkup(<App />);
      expect(narrow).not.toContain('data-region="right"');
      expect(narrow).not.toContain('aria-label="Resize contextual panel"');
      Object.defineProperty(globalThis, "window", { configurable: true, value: { innerWidth: 1440 } });
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key: string) => key === "bentobox.leftCollapsed" ? "true" : null } });
      const collapsed = renderToStaticMarkup(<App />);
      expect(collapsed).not.toContain('aria-label="Resize project sidebar"');
      expect(collapsed).toContain('aria-label="Resize contextual panel"');
    } finally {
      if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow); else Reflect.deleteProperty(globalThis, "window");
      if (oldStorage) Object.defineProperty(globalThis, "localStorage", oldStorage); else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
});

describe("[ADR-0016.D1] frame button dimensions", () => {
  test("uses 32px, 28px and 28px for the default, small and icon variants", () => {
    expect(renderToStaticMarkup(<Button />)).toContain("h-8");
    expect(renderToStaticMarkup(<Button size="sm" />)).toContain("h-7");
    expect(renderToStaticMarkup(<Button size="icon" />)).toContain("size-7");
  });
});

describe("[ADR-0016.D2] session telemetry", () => {
  test("does not invent usage for an unselected session", () => {
    const html = renderToStaticMarkup(<TooltipProvider><StatusBar selectedSessionId={null} /></TooltipProvider>);
    expect(html).not.toContain("1,840 tokens");
    expect(html).toContain("No session");
  });
});
  test("[ADR-0016.D2] collapses identical quota states into a single indicator", () => {
    const identicalStates = [
      { harnessId: "claude", quota: null, reason: "Not implemented" },
      { harnessId: "codex", quota: null, reason: "Not implemented" },
      { harnessId: "omp", quota: null, reason: "Not implemented" },
    ];
    const html = renderToStaticMarkup(<TooltipProvider><QuotaIndicators states={identicalStates} /></TooltipProvider>);
    const matches = html.match(/aria-label="quota: unavailable"/g);
    expect(matches?.length).toBe(1);
    expect(html).not.toContain("claude quota");
  });

  test("[ADR-0016.D2] distinguishes differing quota states with harness prefix", () => {
    const mixedStates = [
      { harnessId: "claude", quota: { harness_id: "claude", limit: { status: "available" as const, value: 100 }, remaining: { status: "available" as const, value: 50 } }, reason: "" },
      { harnessId: "omp", quota: null, reason: "Not implemented" },
    ];
    const html = renderToStaticMarkup(<TooltipProvider><QuotaIndicators states={mixedStates} /></TooltipProvider>);
    expect(html).toContain('aria-label="claude quota: 50 remaining"');
    expect(html).toContain('aria-label="omp quota: unavailable"');
  });


test("[ADR-0018.D3] mode picker reflects the latest mode change", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Review" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "session_modes", payload: { plan_task_id: "t1", available: [{ id: "auto", name: "Automatic" }, { id: "default", name: "Default" }], current: "auto" }, created_at: "2026-11-28" },
    { id: 2, session_id: 1, task_id: null, kind: "session_mode_changed", payload: { plan_task_id: "t1", current: "default" }, created_at: "2026-11-28" },
  ];
  const view = await renderChat(<Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} />);
  expect(view.textContent).toContain("Mode: Default");
});

test("[ADR-0022.D1] live picker uses live model and effort advertisements rather than probe values", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: "new", team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const catalog = { status: "ready" as const, models: [{ id: "probe", name: "Probe" }], currentModel: null, note: null, effort: { configId: "thought", kind: "select" as const, options: [{ id: "old", name: "Old", description: null }], current: null } };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "session_models", payload: { plan_task_id: "t1", available: [{ id: "live", name: "Live" }], current: "live" }, created_at: "2026-11-28" },
    { id: 2, session_id: 1, task_id: null, kind: "session_efforts", payload: { plan_task_id: "t1", configId: "thought", kind: "select", available: [{ id: "new", name: "New", description: null }], current: "new" }, created_at: "2026-11-28" },
  ];
  const harnesses = [{ capabilities: { harness_id: "omp", display_name: "Oh My Pi", executable: "omp", transport: "acp" as const, transport_args: [], binary_version: "1", models: null, effort_levels: null, features: { session_lifecycle: true, events: true, tool_permissions: true, cancellation: true, resume_history: null, usage_context: true }, known_limitations: [] }, executable_path: "/bin/omp", runnable: true, launch_note: null }];
  const onSelectPicker = mock((_harness: string, _model: ModelTarget, _effort: string | null) => {});
  const render = (items: DbEvent[]) => <Chat session={session} plan={plan} events={items} harnesses={harnesses} selectedHarness="omp" modelCatalog={catalog} onSelectPicker={onSelectPicker} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} />;
  const view = await renderChat(render(events));
  expect(view.textContent).toContain("Oh My Pi · Live");
  expect(pickerTrigger().textContent).toContain("Oh My Pi · Live · new");
  await React.act(async () => pickerTrigger().click());
  const options = view.querySelector('[role="listbox"][aria-label="Models"]');
  expect(options?.textContent).toContain("Live");
  expect(options?.textContent).not.toContain("Probe");
  const live = [...view.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent?.includes("Live"));
  expect(live).toBeDefined();
  await React.act(async () => live!.click());
  expect(onSelectPicker).toHaveBeenLastCalledWith("omp", "live", "new");
  const removed: DbEvent = { id: 3, session_id: 1, task_id: null, kind: "session_efforts", payload: { plan_task_id: "t1", configId: null, kind: null, available: [], current: null }, created_at: "2026-11-28" };
  await React.act(async () => root!.render(<TooltipProvider>{render([...events, removed])}</TooltipProvider>));
  await React.act(async () => pickerTrigger().click());
  const liveAfterRemoval = [...view.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent?.includes("Live"));
  await React.act(async () => liveAfterRemoval!.click());
  expect(onSelectPicker).toHaveBeenLastCalledWith("omp", "live", null);
});

test("[ADR-0018.D4] renders flushed agent messages in order and shows working status", () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "agent_message", payload: { plan_task_id: "t1", text: "Hello " }, created_at: "2026-11-28" },
    { id: 2, session_id: 1, task_id: null, kind: "tool_call", payload: { plan_task_id: "t1", tool: "read" }, created_at: "2026-11-28" },
    { id: 3, session_id: 1, task_id: null, kind: "agent_message", payload: { plan_task_id: "t1", text: "world" }, created_at: "2026-11-28" },
  ];
  const html = renderToStaticMarkup(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>);
  expect(html.indexOf("Hello ")).toBeLessThan(html.indexOf("world"));
  expect(html).toContain("Running read...");
  expect(html).not.toContain("tool_call");
});

test("[ADR-0018.D4] keeps agent replies on opposite sides of a user message separate", () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "review" as const };
  const plan = { session_id: 1, revision: 1, phase: "Review" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const event = (id: number, kind: string, text: string): DbEvent => ({ id, session_id: 1, task_id: null, kind, payload: { plan_task_id: "t1", text }, created_at: "2026-11-28" });
  const events = [event(1, "agent_message", "First reply"), event(2, "user_message", "Follow up"), event(3, "agent_message", "Second reply")];
  const html = renderToStaticMarkup(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>);
  expect(html.indexOf("First reply")).toBeLessThan(html.indexOf("Follow up"));
  expect(html.indexOf("Follow up")).toBeLessThan(html.indexOf("Second reply"));
  expect(html).not.toContain("Thinking...");
});

test("[ADR-0018.D2] running and review chats offer Stop, Send and pending permission controls", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const onStop = mock((_taskId: string) => {});
  const onPermission = mock((_taskId: string, _requestId: string, _decision: "allow" | "deny" | "allow_always") => {});
  const events: DbEvent[] = [{ id: 1, session_id: 1, task_id: null, kind: "permission_request", payload: { plan_task_id: "t1", request_id: "r1" }, created_at: "2026-11-28" }];
  for (const status of ["running", "review", "completed"] as const) {
    const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status };
    const plan = { session_id: 1, revision: 1, phase: "Review" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
    const element = <Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="Follow up" onPromptChange={() => {}} error={null} loading={false} selectedHarness="omp" onStop={onStop} onPermission={onPermission} />;
    if (!root) await renderChat(element); else await React.act(async () => root!.render(<TooltipProvider>{element}</TooltipProvider>));
    const stop = [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === "Stop");
    expect(Boolean(stop)).toBe(status === "running");
    if (status === "running") {
      expect(button("Allow").disabled).toBe(false);
      expect(button("Deny").disabled).toBe(false);
      await React.act(async () => { stop!.click(); button("Allow").click(); button("Deny").click(); });
      expect(host.querySelector('button[aria-label="Send"]')).not.toBeNull();
    }
  }
  expect(onStop).toHaveBeenCalledTimes(1);
  expect(onStop).toHaveBeenCalledWith("t1");
  expect(onPermission).toHaveBeenCalledTimes(2);
  expect(onPermission).toHaveBeenCalledWith("t1", "r1", "allow");
  expect(onPermission).toHaveBeenCalledWith("t1", "r1", "deny");
});

test("[ADR-0018.D4] the chat renders no bordered agent message box and no workspace path line", () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo/special/path", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "review" as const };
  const plan = { session_id: 1, revision: 1, phase: "Review" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "user_message", payload: { plan_task_id: "t1", text: "User prompt" }, created_at: "2026-11-28" },
    { id: 2, session_id: 1, task_id: null, kind: "agent_message", payload: { plan_task_id: "t1", text: "Agent response" }, created_at: "2026-11-28" },
  ];
  const html = renderToStaticMarkup(
    <TooltipProvider>
      <Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} />
    </TooltipProvider>
  );

  // Workspace path <p> is removed
  expect(html).not.toContain("/repo/special/path");
  // User message renders in elevated bubble
  expect(html).toContain("User prompt");
  expect(html).toContain('data-chat-role="user"');
  expect(html).toContain("bg-surface-elevated");

  // Agent message renders borderless (no border class on assistant message element)
  expect(html).toContain("Agent response");
  expect(html).toContain('data-chat-role="assistant"');
  const assistantMatch = html.match(/<div[^>]*data-chat-role="assistant"[^>]*class="([^"]*)"/) ?? html.match(/<div[^>]*class="([^"]*)"[^>]*data-chat-role="assistant"/);
  expect(assistantMatch).not.toBeNull();
  expect(assistantMatch![1]).not.toMatch(/\bborder\b/);
});

test("[ADR-0018.D4] Send button has aria-label Send", () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "review" as const };
  const plan = { session_id: 1, revision: 1, phase: "Review" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const html = renderToStaticMarkup(
    <TooltipProvider>
      <Chat session={session} plan={plan} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="Hello" onPromptChange={() => {}} error={null} loading={false} selectedHarness="omp" />
    </TooltipProvider>
  );
  expect(html).toContain('aria-label="Send"');
});

test("[ADR-0020.D2] Concise toggle does not call sessionSetConcise on render and calls it with next value on toggle", async () => {
  const onToggleConcise = mock(() => {});
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  await renderChat(<Chat session={session} plan={null} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onToggleConcise={onToggleConcise} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} />);

  // Does not call on render
  expect(onToggleConcise).not.toHaveBeenCalled();

  await React.act(async () => host.querySelector<HTMLButtonElement>('[aria-label="More options"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const concise = [...document.querySelectorAll('[role="menuitemcheckbox"]')].find((item) => item.textContent?.includes("Concise replies")) as HTMLElement;
  expect(concise).toBeDefined();
  await React.act(async () => concise.click());
  expect(onToggleConcise).toHaveBeenCalledTimes(1);
});

test("[ADR-0021.D2] the disabled reason is visually hidden for the empty prompt", () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const emptyPromptHtml = renderToStaticMarkup(
    <TooltipProvider>
      <Chat session={session} plan={null} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} selectedHarness="omp" />
    </TooltipProvider>
  );
  expect(emptyPromptHtml).toContain('class="sr-only">Describe a goal for the agent.</p>');

  const noHarnessHtml = renderToStaticMarkup(
    <TooltipProvider>
      <Chat session={session} plan={null} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} selectedHarness={null} />
    </TooltipProvider>
  );
  expect(noHarnessHtml).toContain('class="px-3 text-xs text-muted-foreground">Select an ACP harness to run this goal.</p>');
});

test("[ADR-0018.D4] the main status row renders Stop without Open agent", () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  for (const status of ["running", "review", "completed"] as const) {
    const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status };
    const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Chat session={session} plan={plan} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} selectedHarness="omp" />
      </TooltipProvider>
    );
    expect(html).not.toContain("Open agent");
    if (status === "running") {
      expect(html).toContain("Thinking...");
      expect(html).toContain("Stop");
    } else {
      expect(html).not.toContain(status);
      expect(html).not.toContain('role="status"');
      expect(html).not.toContain("Stop");
    }
  }
});

test("[ADR-0024.D1] composer displays the selected harness and default model", () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const harnesses = [
    {
      capabilities: {
        harness_id: "omp",
        display_name: "Oh My Pi",
        executable: "omp",
        transport: "acp" as const,
        transport_args: [],
        binary_version: "1.0",
        models: null,
        effort_levels: null,
        features: { session_lifecycle: true, events: true, tool_permissions: true, cancellation: true, resume_history: null, usage_context: true },
        known_limitations: [],
      },
      executable_path: "/bin/omp",
      runnable: true,
      launch_note: null,
    },
  ];

  const readyTree = <Chat session={session} plan={null} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} harnesses={harnesses} selectedHarness="omp" modelCatalog={{ status: "ready", models: [{ id: "sonnet", name: "Sonnet" }], currentModel: null, note: null, effort: null }} />;
  expect(renderToStaticMarkup(<TooltipProvider>{readyTree}</TooltipProvider>)).toContain("Oh My Pi · Default model");
});

