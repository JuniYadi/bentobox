import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { Chat as ChatType } from "./ChatView";
import type { TooltipProvider as TooltipProviderType } from "../../components/ui/tooltip";
import type { DbEvent } from "../../../src-tauri/src/db/api";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let createRoot: typeof CreateRootType;
let Chat: typeof ChatType;
let TooltipProvider: typeof TooltipProviderType;
let root: Root;
let container: HTMLDivElement;
// React DOM must load after registering the test document.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ Chat } = await import("./ChatView")); ({ TooltipProvider } = await import("../../components/ui/tooltip")); });
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); });
afterAll(async () => { await GlobalRegistrator.unregister(); });

test("[ADR-0032.D4] advertised mode events populate the composer and dispatch user choices", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [{ id: 1, session_id: 1, task_id: null, kind: "session_modes", payload: { plan_task_id: "t1", available: [{ id: "code", name: "Code" }, { id: "ask", name: "Ask" }], current: "code" }, created_at: "2026-11-28" }];
  const onMode = mock((_task: string, _mode: string) => {});
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const render = (modeEvents: DbEvent[]) => root.render(<TooltipProvider><Chat session={session} plan={plan} events={modeEvents} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} onMode={onMode} /></TooltipProvider>);
  await act(async () => render([]));
  expect([...container.querySelectorAll("button")].some((button) => button.textContent?.includes("Mode: Auto"))).toBe(true);
  await act(async () => render(events));
  const trigger = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Mode: Code"))!;
  expect(trigger).toBeTruthy();
  await act(async () => trigger.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true })));
  const ask = [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.includes("Ask")) as HTMLElement;
  expect(ask).toBeTruthy();
  await act(async () => ask.click());
  expect(onMode).toHaveBeenCalledWith("t1", "ask");
});

test("[ADR-0032.D4] before a run Auto explains the advertised mode policy", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<TooltipProvider><Chat session={session} plan={null} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>));
  const trigger = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Mode: Auto"))!;
  expect(trigger.disabled).toBe(false);
  expect(trigger.textContent).not.toContain("bypassPermissions");
  expect(trigger.title).toContain("auto, acceptEdits, then default");
  expect(trigger.title).toContain("never automatically chooses bypassPermissions");
  expect(trigger.title).toContain("agent's own modes appear once it starts");
  await act(async () => trigger.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true })));
  expect([...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent?.includes("Auto"))).toBe(true);
  expect(document.body.textContent).toContain("auto, acceptEdits, then default");
  expect(document.body.textContent).toContain("agent's own modes appear once it starts");
});

test("[ADR-0032.D4] an agent without advertised modes shows Auto", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const onMode = mock((_task: string, _mode: string) => {});
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<TooltipProvider><Chat session={session} plan={plan} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} onMode={onMode} /></TooltipProvider>));
  expect([...container.querySelectorAll("button")].some((button) => button.textContent?.includes("Mode: Auto"))).toBe(true);
  expect(onMode).not.toHaveBeenCalled();
});

test("[ADR-0032.D4] historic mode events do not enable mode changes for an inactive task", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "failed" as const };
  const plan = { session_id: 1, revision: 1, phase: "Review" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [{ id: 1, session_id: 1, task_id: null, kind: "session_modes", payload: { plan_task_id: "t1", available: [{ id: "code", name: "Code" }], current: "code" }, created_at: "2026-11-28" }];
  const onMode = mock((_task: string, _mode: string) => {});
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} onMode={onMode} /></TooltipProvider>));
  const trigger = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Mode: Auto"));
  expect(trigger?.disabled).toBe(false);
  expect(onMode).not.toHaveBeenCalled();
});
