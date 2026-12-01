import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type AppType from "./App";
import type { Worktree, WorktreeDiffSummary } from "./features/workspace/api";
type Gate<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (reason?: unknown) => void };

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const project = { id: 1, name: "Project", rootPath: "/repo", isGit: true, createdAt: "2026-01-01" };
const sessions = [1, 2].map((id) => ({ id, title: `Session ${id}`, workspacePath: "/repo", optInWorktree: true, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] }));
const summaries = sessions.map(({ id, title }) => ({ id, title, phase: "Build", lastActivityAt: "2026-01-01", state: "active", taskStatuses: ["running"] }));
const plan = (sessionId: number) => ({ session_id: sessionId, revision: 1, phase: "Build", approved: true, estimated_tokens: null, tasks_started: true, tasks: [{ id: `task-${sessionId}`, title: `Task ${sessionId}`, team: "", harness: "omp", worktree: true, files: [], dependencies: [], estimated_tokens: null, status: "running", base_branch: "main" }] });
const worktree = (id: number, branch = `bentobox/task-${id}`) => ({ path: `/worktrees/task-${id}`, taskId: `task-${id}`, branch });
let worktrees = new Map<number, Worktree[]>();
let heldList: Gate<Worktree[]> | null = null;
let heldDiff: Gate<WorktreeDiffSummary> | null = null;
let diffError: string | null = null;
let calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
let events: Array<{ id: number; session_id: number; task_id: string; kind: string; payload: object; created_at: string }> = [];
const callbacks = new Map<number, (event: unknown) => void>();
const listeners = new Map<string, number[]>();
let callbackId = 0;
Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
  transformCallback: (callback: (event: unknown) => void) => { const id = ++callbackId; callbacks.set(id, callback); return id; },
  invoke: async (command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    switch (command) {
      case "plugin:event|listen": { const name = args!.event as string; listeners.set(name, [...listeners.get(name) ?? [], args!.handler as number]); return args!.handler; }
      case "project_tree": return [{ project, sessions: summaries }];
      case "project_unassigned_sessions": case "teams_list": case "favorites_list": case "harness_settings_list": case "list_detected_harnesses": case "worktree_adoption_candidates": return [];
      case "session_list": return sessions;
      case "session_get_plan": return plan(Number(args?.sessionId));
      case "db_events": return events.filter((event) => event.session_id === args?.sessionId && event.id > Number(args?.afterId));
      case "list_session_worktrees": { if (heldList && args?.sessionId === 1) { const gate = heldList; heldList = null; return gate.promise; } return worktrees.get(Number(args?.sessionId)) ?? []; }
      case "get_repo_branch": return "main";
      case "worktree_editor_available": return { available: true, reason: null };
      case "worktree_diff_command": if (heldDiff) return heldDiff.promise; if (diffError) throw new Error(diffError); return { filesChanged: 1, additions: 1, deletions: 0, diff: `diff --git a/${args?.taskId} b/${args?.taskId}\n+actual worktree data`, incomplete: false };
      case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
      case "gh_workspace_status": return ["main", false];
      default: return null;
    }
  },
} });
let root: Root | undefined;
let container: HTMLDivElement;
let App: typeof AppType;
let createRoot: typeof CreateRootType;
// React DOM and App must load after the DOM and Tauri bridge are registered.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ default: App } = await import("./App")); });
afterEach(async () => { if (root) await act(async () => root?.unmount()); root = undefined; container?.remove(); localStorage.clear(); callbacks.clear(); listeners.clear(); events = []; calls = []; heldList = null; heldDiff = null; diffError = null; });
afterAll(async () => { await GlobalRegistrator.unregister(); });
async function mount() { worktrees = new Map([[1, [worktree(1)]], [2, [worktree(2)]]]); container = document.createElement("div"); document.body.append(container); root = createRoot(container); await act(async () => root!.render(<App />)); }
async function click(selector: string) { const element = container.querySelector<HTMLButtonElement>(selector); expect(element).not.toBeNull(); await act(async () => element!.click()); }
async function settle() { const { promise, resolve } = Promise.withResolvers<void>(); setTimeout(resolve, 350); await act(async () => { await promise; }); }
async function notify(sessionId: number, kind = "task_state") { const event = { id: events.length + 1, session_id: sessionId, task_id: `task-${sessionId}`, kind, payload: { status: "running" }, created_at: "2026-01-01" }; events.push(event); await act(async () => { for (const id of listeners.get("runner:event") ?? []) callbacks.get(id)?.({ payload: { sessionId, eventId: event.id } }); }); await settle(); }

test("[ADR-0038.D2] badge follows the selected session and ignores late and unrelated worktrees", async () => {
  const gate = Promise.withResolvers<Worktree[]>(); heldList = gate;
  await mount();
  if (!container.querySelector('button[title="Session 2"]')) await click('button[aria-label="Expand Project"]');
  await click('button[title="Session 2"]');
  expect(container.querySelector("#worktree-button")?.textContent).toContain("bentobox/task-2");
  await act(async () => gate.resolve([worktree(1)]));
  expect(container.querySelector("#worktree-button")?.textContent).not.toContain("task-1");
  worktrees.set(2, [worktree(1)]);
  await notify(2);
  expect(container.querySelector("#worktree-button")?.textContent).not.toContain("task-1");
  worktrees.set(2, [worktree(2, "bentobox/renamed")]);
  await notify(2);
  expect(container.querySelector("#worktree-button")?.textContent).toContain("bentobox/renamed");
  worktrees.set(2, []);
  await notify(2);
  expect(container.querySelector("#worktree-button")?.textContent).not.toContain("bentobox/renamed");
});

test("[ADR-0038.D2] streamed updates do not reload worktrees but lifecycle events do", async () => {
  await mount();
  await click("#worktree-button");
  const count = () => calls.filter(({ command }) => command === "list_session_worktrees").length;
  const initial = count();
  await notify(1, "agent_log");
  await notify(1, "agent_message");
  expect(count()).toBe(initial);
  expect(container.textContent).toContain("bentobox/task-1");
  await notify(1);
  expect(count()).toBeGreaterThan(initial);
});

test("[ADR-0038.D2] View diff opens the selected task's actual worktree diff and returns to its session", async () => {
  await mount();
  await click("#worktree-button");
  const gate = Promise.withResolvers<WorktreeDiffSummary>(); heldDiff = gate;
  await click('button[data-feature="WT-3"]');
  expect(document.activeElement?.textContent).toContain("Back to session");
  expect(container.querySelector('[aria-label="Worktree diff"]')?.textContent).toContain("Loading worktree diff");
  expect(calls.filter(({ command }) => command === "worktree_diff_command").pop()?.args).toEqual({ repoPath: "/repo", sessionId: 1, taskId: "task-1", baseBranch: "main" });
  await act(async () => gate.resolve({ filesChanged: 1, additions: 1, deletions: 0, diff: "diff --git a/real b/real\n+unmerged content", incomplete: false }));
  expect(container.querySelector('[aria-label="Worktree diff"]')?.textContent).toContain("+unmerged content");
  const diff = container.querySelector<HTMLElement>('pre[aria-label="Worktree diff contents"]');
  expect(diff?.tabIndex).toBe(0);
  diff?.focus();
  expect(document.activeElement).toBe(diff);
  expect(container.querySelector('[aria-label="Worktree diff"]')?.textContent).not.toContain("actual worktree data");
  await click('section[aria-label="Worktree diff"] button');
  expect(container.textContent).toContain("Session 1");
  expect(document.activeElement).toBe(container.querySelector("#worktree-button"));
});

test("[ADR-0038.D2] diff errors and empty results are not replaced by cached summaries", async () => {
  await mount(); await click("#worktree-button"); diffError = "git failed";
  await click('button[data-feature="WT-3"]');
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("git failed");
  await click('section[aria-label="Worktree diff"] button');
  diffError = null; await click("#worktree-button");
  const gate = Promise.withResolvers<WorktreeDiffSummary>(); heldDiff = gate;
  await click('button[data-feature="WT-3"]');
  await act(async () => gate.resolve({ filesChanged: 0, additions: 0, deletions: 0, diff: "", incomplete: false }));
  expect(container.querySelector('[aria-label="Worktree diff"]')?.textContent).toContain("No unmerged changes");
});

test("[ADR-0038.D2] partial worktree diffs show the actual omission instead of an empty state", async () => {
  await mount(); await click("#worktree-button");
  const gate = Promise.withResolvers<WorktreeDiffSummary>(); heldDiff = gate;
  await click('button[data-feature="WT-3"]');
  await act(async () => gate.resolve({ filesChanged: 1, additions: 0, deletions: 0, diff: "Untracked file: binary.dat\n[Binary file: 8 bytes; content omitted.]", incomplete: true }));
  const view = container.querySelector('[aria-label="Worktree diff"]');
  expect(view?.textContent).toContain("Binary file: 8 bytes; content omitted");
  expect(view?.textContent).not.toContain("No unmerged changes");
});

test("[ADR-0038.D2] a late diff cannot replace the newly selected session", async () => {
  await mount(); await click("#worktree-button");
  const gate = Promise.withResolvers<WorktreeDiffSummary>(); heldDiff = gate;
  await click('button[data-feature="WT-3"]');
  if (!container.querySelector('button[title="Session 2"]')) await click('button[aria-label="Expand Project"]');
  await click('button[title="Session 2"]');
  await act(async () => gate.resolve({ filesChanged: 1, additions: 1, deletions: 0, diff: "+old session", incomplete: false }));
  expect(container.querySelector('[aria-label="Worktree diff"]')).toBeNull();
  expect(container.textContent).not.toContain("+old session");
  expect(container.querySelector("#worktree-button")?.textContent).toContain("bentobox/task-2");
});
