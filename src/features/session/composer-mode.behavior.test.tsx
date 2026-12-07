import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { Chat as ChatType, RoutingContext as RoutingContextType } from "./ChatView";
import type { TooltipProvider as TooltipProviderType } from "../../components/ui/tooltip";
import type { DbEvent } from "../../../src-tauri/src/db/api";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let createRoot: typeof CreateRootType;
let Chat: typeof ChatType;
let RoutingContext: typeof RoutingContextType;
let TooltipProvider: typeof TooltipProviderType;
let root: Root;
let container: HTMLDivElement;
// React DOM must load after registering the test document.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ Chat, RoutingContext } = await import("./ChatView")); ({ TooltipProvider } = await import("../../components/ui/tooltip")); });
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); });
afterAll(async () => { await GlobalRegistrator.unregister(); });

test("[ADR-0040.D2] advertised multiple modes populate the running composer and dispatch user choices", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [{ id: 1, session_id: 1, task_id: null, kind: "session_modes", payload: { plan_task_id: "t1", available: [{ id: "code", name: "Code" }, { id: "ask", name: "Ask" }], current: "code" }, created_at: "2026-11-28" }];
  const onMode = mock((_task: string, _mode: string) => {});
  const onStop = mock((_task: string) => {});
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const render = (modeEvents: DbEvent[]) => root.render(<TooltipProvider><Chat session={session} plan={plan} events={modeEvents} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} onMode={onMode} onStop={onStop} /></TooltipProvider>);
  await act(async () => render([]));
  expect(container.textContent).not.toContain("Mode:");
  expect(container.querySelector('[aria-label="Send"]')).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Stop"]')!.click());
  expect(onStop).toHaveBeenCalledWith("t1");
  await act(async () => render(events));
  const trigger = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Mode: Code"))!;
  expect(trigger).toBeTruthy();
  await act(async () => trigger.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true })));
  const ask = [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.includes("Ask")) as HTMLElement;
  expect(ask).toBeTruthy();
  await act(async () => ask.click());
  expect(onMode).toHaveBeenCalledWith("t1", "ask");
});

test("[ADR-0040.D2] before a run the composer has no mode or create-plan control", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<TooltipProvider><Chat session={session} plan={null} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>));
  expect(container.textContent).not.toContain("Mode:");
  expect(container.textContent).not.toContain("Create plan");
});

test("[ADR-0040.D2] an agent without advertised modes shows no mode control", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const onMode = mock((_task: string, _mode: string) => {});
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<TooltipProvider><Chat session={session} plan={plan} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} onMode={onMode} /></TooltipProvider>));
  expect(container.textContent).not.toContain("Mode:");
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
  expect(container.textContent).not.toContain("Mode:");
  expect(onMode).not.toHaveBeenCalled();
});

test("[ADR-0066.D3] the worktree switch sits by the branch; overflow toggles session options and offers teams only when available", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const onToggleWorktree = mock(() => {});
  const onToggleConcise = mock(() => {});
  const onSelectTeam = mock((_id: string | null) => {});
  const team = { id: "team-1", name: "Builders", role: "orchestrator" as const, isDefault: false, steps: [] };
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const render = (teams: typeof team[]) => root.render(<TooltipProvider><RoutingContext.Provider value={{ teams, catalogs: {}, error: null, onSelectTeam }}><Chat session={session} plan={null} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={onToggleWorktree} onToggleConcise={onToggleConcise} onCreateSession={() => {}} prompt="/plan Ship it" onPromptChange={() => {}} error={null} loading={false} /></RoutingContext.Provider></TooltipProvider>);
  await act(async () => render([]));
  expect(container.querySelector<HTMLButtonElement>('[aria-label="Send"]')!.disabled).toBe(false);
  const open = async () => act(async () => container.querySelector<HTMLButtonElement>('[aria-label="More options"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await open();
  expect([...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent === "Team")).toBe(false);
  expect([...document.querySelectorAll('[role="menuitemcheckbox"]')].some((item) => item.textContent?.includes("Run in worktree"))).toBe(false);
  const worktree = container.querySelector<HTMLButtonElement>('[data-feature="CHAT-WORKTREE"]')!;
  expect(worktree.getAttribute("aria-checked")).toBe("false");
  await act(async () => worktree.click());
  expect(onToggleWorktree).toHaveBeenCalledTimes(1);
  const concise = [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')].find((item) => item.textContent?.includes("Concise replies"))!;
  await act(async () => concise.click());
  expect(onToggleConcise).toHaveBeenCalledTimes(1);
  await act(async () => render([team]));
  await open();
  const teamMenu = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.includes("Team"))!;
  expect(teamMenu).toBeDefined();
  await act(async () => teamMenu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
  const option = [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')].find((item) => item.textContent?.includes("Builders"))!;
  await act(async () => option.click());
  expect(onSelectTeam).toHaveBeenCalledWith("team-1");
  await open();
  const reopenedTeam = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.includes("Team"))!;
  await act(async () => reopenedTeam.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
  const noTeam = [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')].find((item) => item.textContent?.includes("No team"))!;
  await act(async () => noTeam.click());
  expect(onSelectTeam).toHaveBeenCalledWith(null);
});
