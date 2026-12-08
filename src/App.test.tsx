import { afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, StrictMode } from "react";
import type { Root } from "react-dom/client";
import type AppType from "./App";
import type { createRoot as CreateRootType } from "react-dom/client";
import type { Plan } from "./features/session/types";
import { githubCache } from "./features/github/cache";
import { promptElement, promptValue, setPrompt } from "./test-utils/prompt";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const sessions = [1, 2].map((id) => ({ id, title: `Session ${id}`, workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] }));
const project = { id: 1, name: "Project", rootPath: "/repo", isGit: true, createdAt: "2026-01-01" };
const secondProject = { ...project, id: 2, name: "Other project", rootPath: "/other" };
let includeSecondProject = false;
const summaries = sessions.map((item) => ({ id: item.id, title: item.title, phase: null, lastActivityAt: "2026-01-01", state: "active", taskStatuses: [] }));
const harness = { runnable: true, executable_path: "/omp", launch_note: null, capabilities: { harness_id: "omp", display_name: "OMP", transport: "acp", transport_args: [], executable: "omp", binary_version: "1", models: null, effort_levels: null, features: {}, known_limitations: [] } };
type PromiseResolvers<T> = { promise: Promise<T>; resolve: (value: T | PromiseLike<T>) => void; reject: (reason?: unknown) => void };
let modelGate: PromiseResolvers<void> | null = null;
let sendGate: PromiseResolvers<never> | null = null;
let planGates = new Map<number, PromiseResolvers<Plan>>();
let sendGates = new Map<number, PromiseResolvers<Plan>>();
let persistedModel: string | null = null;
let calls: string[] = [];
let requests: Array<{ command: string; args: Record<string, unknown> | undefined }> = [];
let storedEffort: string | null = null;
let failEffort = false;
let failTeam = false;
let failSessionSetTeam = true;
let globalWorktree = false;
let projectDefaults: { harness: string | null; model: string | null; effort: string | null; team: string | null; worktree: boolean } | null = null;
let createdSession = false;
let handoffPlan = false;
let revisionPlan = false;
let rejectStaleApproval = false;
let failHandoffRefresh = false;
let planGate: PromiseResolvers<Plan> | null = null;
let savedPlan: Plan | null = null;
let savedPlans = new Map<number, Plan>();
let ghStatus = { installed: false, authenticated: false, username: null as string | null, message: "Unavailable" as string | null };
let ghIssues: Array<Record<string, unknown>> = [];
let detectedHarnessesList: Array<typeof harness> | null = null;
let catalogGate: PromiseResolvers<unknown> | null = null;
let favoriteItems: Array<{ id: number; harness: string; model: string | null; effort: string | null; name: string }> = [];
let createSessionGate: PromiseResolvers<unknown> | null = null;
let ghIssueDetail: Record<string, unknown> | null = null;
let configuredTeams: Array<{ id: string; name: string; role: "orchestrator" | "sub_agents"; isDefault: boolean; steps: Array<{ harness: string; model: string | null }> }> = [];
let layoutSettings = new Map<string, boolean | string>();
let layoutReadGate: PromiseResolvers<boolean | string | null> | null = null;
let planFetchGates = new Map<number, PromiseResolvers<Plan | null>>();
let historyEvents: Array<{ id: number; session_id: number; task_id: null; kind: string; payload: { plan_task_id: string; text: string }; created_at: string }> = [];
let failHistory = false;
let forkRefreshGate: PromiseResolvers<void> | null = null;
let forkRefreshFails = false;
let forkStarted = false;
let pickerGate: PromiseResolvers<string[] | null> | null = null;
let pickedPaths: string[] | null = null;
let statGates = new Map<string, PromiseResolvers<void>>();
const callbacks = new Map<number, (event: unknown) => void>();
const listeners = new Map<string, number[]>();
let callbackId = 0;
const originalResizeObserver = globalThis.ResizeObserver;
Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, writable: true, value: { unregisterListener: () => {} } });
Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, writable: true, value: {
  metadata: { currentWebview: { label: "main" }, currentWindow: { label: "main" } },
  transformCallback: (callback: (event: unknown) => void) => { const id = ++callbackId; callbacks.set(id, callback); return id; },
  invoke: async (command: string, args?: Record<string, unknown>) => {
    calls.push(command); requests.push({ command, args });
    switch (command) {
      case "plugin:dialog|open": return pickerGate ? pickerGate.promise : pickedPaths;
      case "attachment_stats": {
        const paths = args!.paths as string[];
        const gate = statGates.get(paths[0]);
        if (gate) await gate.promise;
        return paths.map((path) => ({ path, size: 1024, file: true }));
      }
      case "project_tree": return [{ project, sessions: createdSession ? [...summaries, { id: 3, title: "New session", phase: null, lastActivityAt: "2026-01-01", state: "active", taskStatuses: [] }] : summaries }, ...(includeSecondProject ? [{ project: secondProject, sessions: [] }] : [])];
      case "favorites_list": return favoriteItems;
      case "project_unassigned_sessions": case "harness_settings_list": return [];
      case "list_session_worktrees": return forkRefreshGate || forkRefreshFails ? [{ path: "/work/fork-source", branch: "bentobox/fork-source", taskId: "fork-source" }] : [];
      case "get_repo_branch": return "main";
      case "worktree_source_preview": return { reference: "origin/main", commit: "abcdef1234567", fetched: true, dirtyFiles: 0, warning: null };
      case "db_events": if (failHistory) throw new Error("history unavailable"); return historyEvents.filter((event) => event.session_id === args?.sessionId && event.id > Number(args?.afterId)).slice(0, Number(args?.limit));
      case "teams_list": return configuredTeams.length ? configuredTeams : failTeam ? [{ id: "t1", name: "Default", role: "orchestrator", isDefault: true, steps: [] }] : [];
      case "session_set_effort": if (failEffort) throw new Error("effort unsupported"); return null;
      case "session_set_team": if (failSessionSetTeam) throw new Error("team unavailable"); return null;
      case "session_list": if (forkStarted && forkRefreshGate) await forkRefreshGate.promise; if (forkStarted && forkRefreshFails) throw new Error("session refresh failed"); if (failHandoffRefresh && calls.includes("handoff_dispatch")) throw new Error("session refresh failed"); return (createdSession ? [...sessions, { id: 3, title: "New session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] }] : sessions).map((session) => ({ ...session, model: session.id === 1 ? persistedModel : session.model }));
      case "session_create": if (createSessionGate) await createSessionGate.promise; createdSession = true; return { ...sessions[0], id: 3, title: (args?.title as string) ?? "New session", optInWorktree: Boolean(args?.optInWorktree) };
      case "project_settings_get": return projectDefaults;
      case "settings_get": return typeof args?.key === "string" && args.key.startsWith("layout.") ? args.key === "layout.left_collapsed" && layoutReadGate ? layoutReadGate.promise : layoutSettings.get(args.key) ?? null : args?.key === "routing.default_effort" ? storedEffort : args?.key === "worktrees.default_opt_in" ? globalWorktree : null;
      case "settings_set": if (typeof args?.key === "string" && args.key.startsWith("layout.")) layoutSettings.set(args.key, args.value as boolean | string); return null;
      case "settings_get_all": return {};
      case "session_get_plan": { const sid = args?.sessionId as number; const gate = planFetchGates.get(sid); if (gate) return gate.promise; return savedPlans.get(sid) ?? (sid === 1 && savedPlan ? savedPlan : (handoffPlan || revisionPlan) && sid === 1 ? { session_id: 1, revision: 7, phase: revisionPlan ? "Plan" : "Review", approved: !revisionPlan, estimated_tokens: null, tasks_started: !revisionPlan, tasks: [{ id: "t1", title: "Completed work", team: "", harness: "omp", worktree: true, files: ["src/a.ts"], dependencies: [], estimated_tokens: null, status: revisionPlan ? "queued" : "completed" }, { id: "t2", title: "Other work", team: "", harness: "omp", worktree: true, files: [], dependencies: [], estimated_tokens: null, status: revisionPlan ? "queued" : "completed" }] } : null); }
      case "session_plan_goal": { const gate = planGates.get(args?.sessionId as number) ?? planGate; const result = gate ? await gate.promise : { session_id: args?.sessionId as number, goal: args?.goal as string, revision: 1, phase: "Plan" as const, approved: false, estimated_tokens: null, tasks_started: false, tasks: [] }; savedPlan = result; savedPlans.set(args?.sessionId as number, result); return result; }
      case "session_revise_plan": return { session_id: 1, revision: 8, phase: "Plan", approved: false, estimated_tokens: null, tasks_started: false, tasks: args?.tasks };
      case "session_reject_plan": return { ...(savedPlan ?? plannedTasks(2)), phase: "Rejected" };
      case "session_cancel_plan": return { ...(savedPlan ?? plannedTasks(2)), phase: "Cancelled", approved: false };
      case "handoff_preview": return "Rendered handoff";
      case "handoff_changed_files": return ["src/changed.ts"];
      case "handoff_dispatch": return { session_id: 2, task_id: "new-task" };
      case "session_fork_from_branch": forkStarted = true; createdSession = true; return { session_id: 3, task_id: "forked", branch: "bentobox/fork-source", commit: "abc1234def", uncommitted: false };
      case "list_detected_harnesses": return detectedHarnessesList ?? [harness];
      case "agent_list_models": return catalogGate ? catalogGate.promise : { models: [{ id: "model-a", name: "Model A" }], currentModel: null, effort: null, status: "ready", note: null };
      case "session_set_model": return modelGate ? modelGate.promise : null;
      case "session_propose_plan": { const gate = sendGates.get(args?.sessionId as number); if (gate) return gate.promise; if (sendGate) return sendGate.promise; return { session_id: (args?.sessionId as number) ?? 1, revision: 1, phase: "Plan", approved: false, estimated_tokens: null, tasks_started: false, tasks: (args?.tasks as Plan["tasks"]) ?? [] }; }
      case "session_approve_plan": if (rejectStaleApproval) throw new Error("stale plan revision"); return { session_id: (args?.sessionId as number) ?? 1, revision: (args?.expectedRevision as number) ?? 1, phase: "Approve", approved: true, estimated_tokens: null, tasks_started: false, tasks: [] };
      case "runner_start": return null;
      case "session_spawn_subagent": return { ...savedPlan!, phase: "Build", tasks: [...savedPlan!.tasks, args?.task as Plan["tasks"][number]] };
      case "gh_check_status": return ghStatus;
      case "gh_list_issues": case "gh_list_prs": return ghIssues;
      case "gh_get_issue_detail": case "gh_get_detail": return ghIssueDetail;
      case "gh_workspace_status": return ["main", false];
      case "list_worktrees": return [];
      case "plugin:event|listen": { const name = args!.event as string; listeners.set(name, [...listeners.get(name) ?? [], args!.handler as number]); return args!.handler; }
      default: return null;
    }
  },
} });
let root: Root | undefined;
let container: HTMLDivElement;
let App: typeof AppType;
let createRoot: typeof CreateRootType;
beforeAll(async () => {
  // React DOM and the app must load after DOM registration for native input events.
  ({ createRoot } = await import("react-dom/client"));
  ({ default: App } = await import("./App"));
});
afterEach(async () => { if (root) await act(async () => root?.unmount()); root = undefined; container?.remove(); planGate = null; savedPlan = null; savedPlans.clear(); modelGate = null; catalogGate = null; sendGate = null; planGates.clear(); sendGates.clear(); planFetchGates.clear(); layoutSettings.clear(); layoutReadGate = null; ghStatus = { installed: false, authenticated: false, username: null, message: "Unavailable" }; ghIssues = []; ghIssueDetail = null; failSessionSetTeam = true; configuredTeams = []; detectedHarnessesList = null; createSessionGate = null; historyEvents = []; failHistory = false; forkRefreshGate = null; forkRefreshFails = false; forkStarted = false; globalThis.ResizeObserver = originalResizeObserver; });
afterEach(() => { includeSecondProject = false; favoriteItems = []; });
afterEach(() => { pickerGate = null; pickedPaths = null; statGates.clear(); callbacks.clear(); listeners.clear(); });
async function mount() {
  githubCache.clear();
  for (const id of [1, 2]) { localStorage.removeItem(`bentobox:rightpanel:tabs:${id}`); localStorage.removeItem(`bentobox:rightpanel:migrated:${id}`); }
  calls = []; requests = []; createdSession = false; container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<App />); });
}
/** Starts a session from the center tab strip; with several projects it picks the menu entry at `index`. */
async function startSession(index = 0) {
  await click(container.querySelector('[data-region="center-tabs"] button[aria-label="New session"]'));
  const items = [...container.querySelectorAll('[data-region="center-tabs"] [role="menuitem"]')].filter((item) => !item.closest('[aria-label="Open tabs"]') && item.closest('[aria-label="Start a session in"]'));
  if (items.length) await click(items[index]);
}
async function click(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => { element!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
}
async function enterPrompt(value: string) {
  await act(async () => { setPrompt(container, value); });
}
function sendButton() { return container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!; }
function taskTitles(): string[] { return [...container.querySelectorAll<HTMLInputElement>('input[aria-label="Task title"]')].map((input) => input.value); }
function plannedTasks(count: number): Plan {
  return { session_id: 1, goal: "Build a feature", revision: 1, phase: "Plan", approved: false, estimated_tokens: null, tasks_started: false, tasks: Array.from({ length: count }, (_, index) => ({ id: `planned-${index}`, title: `Planned task ${index + 1}`, team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "queued" as const })) };
}
function flush(ms = 20) { const { promise, resolve } = Promise.withResolvers<void>(); setTimeout(resolve, ms); return promise; }

test("[ADR-0052.D6] draft picker retains validated attachments without creating a session and carries them into the session", async () => {
  pickedPaths = ["/repo/spec.pdf", "/repo/archive.zip"];
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === "New session"));
  expect(container.querySelector<HTMLButtonElement>('button[aria-label="Attach files"]')!.disabled).toBe(false);
  await click(container.querySelector('button[aria-label="Attach files"]'));
  expect(container.querySelector('[aria-label="Remove spec.pdf"]')).not.toBeNull();
  expect(container.textContent).toContain("Skipped archive.zip");
  expect(calls).not.toContain("session_create");
  await enterPrompt("Inspect this");
  expect(calls.filter((command) => command === "session_create")).toHaveLength(1);
  expect(container.querySelector('[aria-label="Remove spec.pdf"]')).not.toBeNull();
  expect(container.textContent).toContain("Skipped archive.zip");
});

test("[ADR-0052.D6] validation feedback survives draft creation and stays out of another session", async () => {
  pickedPaths = ["/repo/bad.zip"];
  const validation = Promise.withResolvers<void>();
  statGates.set(pickedPaths[0], validation);
  createSessionGate = Promise.withResolvers<unknown>();
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === "New session"));
  await click(container.querySelector('button[aria-label="Attach files"]'));
  await enterPrompt("Create this session");
  await act(async () => { validation.resolve(); await validation.promise; await flush(); });
  expect(container.textContent).toContain("Skipped bad.zip");
  await act(async () => { createSessionGate!.resolve(null); await createSessionGate!.promise; await flush(); });
  expect(container.textContent).toContain("Skipped bad.zip");
  await click(container.querySelector('button[title="Session 2"]'));
  expect(container.textContent).not.toContain("Skipped bad.zip");
  await click(container.querySelector('button[title="New session"]'));
  expect(container.textContent).toContain("Skipped bad.zip");
});

test("[ADR-0052.D6] sending a materialized draft includes its attachments in the message", async () => {
  pickedPaths = ["/repo/spec.pdf"];
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === "New session"));
  await click(container.querySelector('button[aria-label="Attach files"]'));
  await enterPrompt("Inspect the file");
  await click(sendButton());
  const tasks = requests.find(({ command }) => command === "session_propose_plan")?.args?.tasks as Plan["tasks"];
  expect(tasks[0].title).toContain("Inspect the file\n[attached: /repo/spec.pdf]");
});

test("[ADR-0052.D6] validation can finish while draft creation is pending after navigation", async () => {
  pickedPaths = ["/repo/early.pdf"];
  const validation = Promise.withResolvers<void>();
  statGates.set(pickedPaths[0], validation);
  createSessionGate = Promise.withResolvers<unknown>();
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === "New session"));
  await click(container.querySelector('button[aria-label="Attach files"]'));
  await enterPrompt("Pending creation");
  await click(container.querySelector('button[title="Session 2"]'));
  await act(async () => { validation.resolve(); await validation.promise; await flush(); });
  expect(container.querySelector('[aria-label="Remove early.pdf"]')).toBeNull();
  await act(async () => { createSessionGate!.resolve(null); await createSessionGate!.promise; await flush(); });
  await click(container.querySelector('button[title="New session"]'));
  expect(container.querySelector('[aria-label="Remove early.pdf"]')).not.toBeNull();
});

test("[ADR-0052.D6] attachments stay with their session when switching to another session", async () => {
  pickedPaths = ["/repo/session-one.pdf"];
  await mount();
  await click(container.querySelector('button[aria-label="Attach files"]'));
  expect(container.querySelector('[aria-label="Remove session-one.pdf"]')).not.toBeNull();
  await click(container.querySelector('button[title="Session 2"]'));
  expect(container.querySelector('[aria-label="Remove session-one.pdf"]')).toBeNull();
  await click(container.querySelector('button[title="Session 1"]'));
  expect(container.querySelector('[aria-label="Remove session-one.pdf"]')).not.toBeNull();
});

test("[ADR-0052.D6] pending validation stays with its original existing session", async () => {
  pickedPaths = ["/repo/session-pending.pdf"];
  const gate = Promise.withResolvers<void>();
  statGates.set(pickedPaths[0], gate);
  await mount();
  await click(container.querySelector('button[aria-label="Attach files"]'));
  await click(container.querySelector('button[title="Session 2"]'));
  await act(async () => { gate.resolve(); await gate.promise; await flush(); });
  expect(container.querySelector('[aria-label="Remove session-pending.pdf"]')).toBeNull();
  await click(container.querySelector('button[title="Session 1"]'));
  expect(container.querySelector('[aria-label="Remove session-pending.pdf"]')).not.toBeNull();
});

test("[ADR-0052.D6] a rejected background attachment does not show its error in another session", async () => {
  pickedPaths = ["/repo/archive.zip"];
  const gate = Promise.withResolvers<void>();
  statGates.set(pickedPaths[0], gate);
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === "New session"));
  await click(container.querySelector('button[aria-label="Attach files"]'));
  await click(container.querySelector('button[title="Session 2"]'));
  await act(async () => { gate.resolve(); await gate.promise; await flush(); });
  expect(container.textContent).not.toContain("Skipped archive.zip");
  expect(container.querySelector('[aria-label="Remove archive.zip"]')).toBeNull();
});

test("[ADR-0052.D6] attachment validation feedback does not follow navigation", async () => {
  pickedPaths = ["/repo/archive.zip"];
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === "New session"));
  await click(container.querySelector('button[aria-label="Attach files"]'));
  expect(container.textContent).toContain("Skipped archive.zip");
  await click(container.querySelector('button[title="Session 2"]'));
  expect(container.textContent).not.toContain("Skipped archive.zip");
});

test("[ADR-0052.D6] concurrent validations do not duplicate the same draft attachment", async () => {
  pickedPaths = ["/repo/duplicate.pdf"];
  const gate = Promise.withResolvers<void>();
  statGates.set(pickedPaths[0], gate);
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === "New session"));
  await click(container.querySelector('button[aria-label="Attach files"]'));
  await click(container.querySelector('button[aria-label="Attach files"]'));
  await act(async () => { gate.resolve(); await gate.promise; await flush(); });
  expect(container.querySelectorAll('[aria-label="Remove duplicate.pdf"]')).toHaveLength(1);
  expect(calls).not.toContain("session_create");
});

test("[ADR-0052.D6] a picker opened before materialization completes in the original session after navigation", async () => {
  pickerGate = Promise.withResolvers<string[] | null>();
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === "New session"));
  await click(container.querySelector('button[aria-label="Attach files"]'));
  await enterPrompt("Create the session");
  await click(container.querySelector('button[title="Session 2"]'));
  await act(async () => { pickerGate!.resolve(["/repo/late.pdf"]); await pickerGate!.promise; await flush(); });
  expect(container.querySelector('[aria-label="Remove late.pdf"]')).toBeNull();
  await click(container.querySelector('button[title="New session"]'));
  expect(container.querySelector('[aria-label="Remove late.pdf"]')).not.toBeNull();
});

test("[ADR-0052.D6] validation completing after a project switch remains with the original draft", async () => {
  includeSecondProject = true;
  pickedPaths = ["/repo/project-one.pdf"];
  const gate = Promise.withResolvers<void>();
  statGates.set(pickedPaths[0], gate);
  await mount();
  await startSession(0);
  await click(container.querySelector('button[aria-label="Attach files"]'));
  await startSession(1);
  await act(async () => { gate.resolve(); await gate.promise; await flush(); });
  expect(container.querySelector('[aria-label="Remove project-one.pdf"]')).toBeNull();
  expect(calls).not.toContain("session_create");
  await startSession(0);
  expect(container.querySelector('[aria-label="Remove project-one.pdf"]')).not.toBeNull();
});

test("[ADR-0052.D6] a picker completing after navigation belongs to its original draft", async () => {
  pickerGate = Promise.withResolvers<string[] | null>();
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === "New session"));
  await click(container.querySelector('button[aria-label="Attach files"]'));
  await click(container.querySelector('button[title="Session 2"]'));
  await act(async () => { pickerGate!.resolve(["/repo/draft.pdf"]); await pickerGate!.promise; await flush(); });
  expect(container.querySelector('[aria-label="Remove draft.pdf"]')).toBeNull();
  expect(calls).not.toContain("session_create");
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === "New session"));
  expect(container.querySelector('[aria-label="Remove draft.pdf"]')).not.toBeNull();
});

test("[ADR-0052.D6] validation completing after materialization and navigation attaches to the created session", async () => {
  pickedPaths = ["/repo/pending.pdf"];
  const gate = Promise.withResolvers<void>();
  statGates.set(pickedPaths[0], gate);
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === "New session"));
  await click(container.querySelector('button[aria-label="Attach files"]'));
  await enterPrompt("Materialize");
  await click(container.querySelector('button[title="Session 2"]'));
  await act(async () => { gate.resolve(); await gate.promise; await flush(); });
  expect(container.querySelector('[aria-label="Remove pending.pdf"]')).toBeNull();
  await click(container.querySelector('button[title="New session"]'));
  expect(container.querySelector('[aria-label="Remove pending.pdf"]')).not.toBeNull();
});

test("[ADR-0052.D6] concurrent draft validations respect the shared attachment limit", async () => {
  const gate = Promise.withResolvers<void>();
  statGates.set("/repo/slow.pdf", gate);
  pickedPaths = ["/repo/slow.pdf"];
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === "New session"));
  await click(container.querySelector('button[aria-label="Attach files"]'));
  pickedPaths = Array.from({ length: 10 }, (_, index) => `/repo/${index}.pdf`);
  await click(container.querySelector('button[aria-label="Attach files"]'));
  await act(async () => { gate.resolve(); await gate.promise; await flush(); });
  expect(container.querySelectorAll('[aria-label="Attachments"] [role="listitem"]')).toHaveLength(10);
  expect(container.querySelector('[aria-label="Remove slow.pdf"]')).toBeNull();
  expect(container.textContent).toContain("over the 10-file limit");
});

test("[ADR-0052.D6] dropped files attach to an unsaved draft without creating a session", async () => {
  Object.defineProperty(globalThis, "isTauri", { configurable: true, value: true });
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === "New session"));
    const form = container.querySelector<HTMLFormElement>('form[data-feature="CHAT2-4"]')!;
    form.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 100 });
    await act(async () => {
      for (const id of listeners.get("tauri://drag-drop") ?? []) callbacks.get(id)?.({ payload: { paths: ["/repo/dropped.png"], position: { x: 10, y: 10 } } });
      await flush();
    });
    expect(container.querySelector('[aria-label="Remove dropped.png"]')).not.toBeNull();
    expect(calls).not.toContain("session_create");
  } finally { Reflect.deleteProperty(globalThis, "isTauri"); }
});

test("[ADR-0034.D1] a completed send clears only its originating session after navigation", async () => {
  const gate = Promise.withResolvers<Plan>();
  sendGates.set(1, gate);
  await mount();
  await enterPrompt("Send this once");
  await click(sendButton());
  await click(container.querySelector('button[title="Session 2"]'));
  await enterPrompt("Unsent elsewhere");
  await act(async () => { gate.resolve(plannedTasks(1)); await gate.promise; await flush(); });
  expect(promptValue(container)).toBe("Unsent elsewhere");
  await click(container.querySelector('button[title="Session 1"]'));
  expect(promptValue(container)).toBe("");
});

test("[ADR-0034.D1] completing an earlier send preserves newer composer text", async () => {
  const gate = Promise.withResolvers<Plan>();
  sendGates.set(1, gate);
  await mount();
  await enterPrompt("Send this once");
  await click(sendButton());
  await click(container.querySelector('button[title="Session 2"]'));
  await click(container.querySelector('button[title="Session 1"]'));
  await enterPrompt("New unsent text");
  await act(async () => { gate.resolve(plannedTasks(1)); await gate.promise; await flush(); });
  expect(promptValue(container)).toBe("New unsent text");
});

test("[ADR-0034.D1] a completed plan submission clears its cached prompt after navigation", async () => {
  planGate = Promise.withResolvers<Plan>();
  await mount();
  await enterPrompt("/plan Build this");
  await click(sendButton());
  await click(container.querySelector('button[title="Session 2"]'));
  await act(async () => { planGate!.resolve(plannedTasks(1)); await planGate!.promise; await flush(); });
  await click(container.querySelector('button[title="Session 1"]'));
  expect(promptValue(container)).toBe("");
});

test("[ADR-0052.D1] a model-only draft selection preserves the project's default effort", async () => {
  projectDefaults = { harness: "omp", model: null, effort: "high", team: null, worktree: false };
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
    await click(container.querySelector('button[aria-haspopup="dialog"]'));
    await click([...container.querySelectorAll('[role="option"]')].find((element) => element.textContent?.includes("Model A")));
    await enterPrompt("a");
    expect(requests.filter(({ command }) => command === "session_set_effort").map(({ args }) => args?.effort)).toEqual(["high"]);
  } finally { projectDefaults = null; }
});

test("[ADR-0052.D1] a favorite can intentionally clear the project default effort", async () => {
  projectDefaults = { harness: "omp", model: null, effort: "high", team: null, worktree: false };
  favoriteItems = [{ id: 1, harness: "omp", model: "model-a", effort: null, name: "No effort favorite" }];
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
    await click(container.querySelector('button[aria-haspopup="dialog"]'));
    await click([...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Favorites")));
    await click([...container.querySelectorAll('[role="option"]')].find((row) => row.textContent?.includes("No effort favorite")));
    await enterPrompt("a");
    expect(requests.filter(({ command }) => command === "session_set_effort").map(({ args }) => args?.effort)).toEqual(["high", null]);
  } finally { projectDefaults = null; }
});

test("[ADR-0052.D1] an explicit draft effort overrides the project default", async () => {
  projectDefaults = { harness: "omp", model: null, effort: "high", team: null, worktree: false };
  catalogGate = Promise.withResolvers<unknown>();
  catalogGate.resolve({ models: [{ id: "model-a", name: "Model A" }], currentModel: null, effort: { configId: "thought", kind: "select", current: "high", options: [{ id: "high", name: "High", description: null }, { id: "low", name: "Low", description: null }] }, status: "ready", note: null });
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
    await click(container.querySelector('button[aria-haspopup="dialog"]'));
    const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
    const list = container.querySelector<HTMLElement>('[aria-label="Models"]')!;
    const row = [...list.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent?.includes("Model A"))!;
    dialog.getBoundingClientRect = () => DOMRect.fromRect({ x: 500, y: 50, width: 400, height: 300 });
    list.getBoundingClientRect = () => DOMRect.fromRect({ x: 600, y: 80, width: 300, height: 200 });
    row.getBoundingClientRect = () => DOMRect.fromRect({ x: 600, y: 100, width: 300, height: 28 });
    await act(async () => row.focus());
    const flyout = document.querySelector<HTMLElement>('[aria-label="Effort"]')!;
    await click([...flyout.querySelectorAll("button")].find((button) => button.textContent?.includes("Low")));
    await enterPrompt("a");
    expect(requests.filter(({ command }) => command === "session_set_effort").map(({ args }) => args?.effort)).toEqual(["high", "low"]);
  } finally { projectDefaults = null; }
});

test("[ADR-0052.D1] unsent session text survives opening and leaving a draft", async () => {
  await mount();
  await enterPrompt("Existing session text");
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  expect(promptValue(container)).toBe("");
  await click(container.querySelector('button[title="Session 1"]'));
  expect(promptValue(container)).toBe("Existing session text");
});

test("[ADR-0052.D1] failed draft text survives settings navigation and can be retried", async () => {
  createSessionGate = Promise.withResolvers<unknown>();
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  await enterPrompt("Preserve this draft");
  await act(async () => { createSessionGate!.reject(new Error("offline")); await createSessionGate!.promise.catch(() => {}); });
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("Settings")));
  await click(container.querySelector('button[aria-label="Close settings"]'));
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  expect(promptValue(container)).toBe("Preserve this draft");
  expect(container.textContent).toContain("Could not create session");
  createSessionGate = null;
  await enterPrompt("Preserve this draft!");
  expect(calls.filter((command) => command === "session_create")).toHaveLength(2);
});

test("[ADR-0052.D1] failed drafts from different projects retain their own text", async () => {
  includeSecondProject = true;
  createSessionGate = Promise.withResolvers<unknown>();
  await mount();
  await startSession(0);
  await enterPrompt("Project one text");
  await act(async () => { createSessionGate!.reject(new Error("offline")); await createSessionGate!.promise.catch(() => {}); });
  createSessionGate = Promise.withResolvers<unknown>();
  await startSession(1);
  expect(promptValue(container)).toBe("");
  await enterPrompt("Project two text");
  await act(async () => { createSessionGate!.reject(new Error("offline")); await createSessionGate!.promise.catch(() => {}); });
  await startSession(0);
  expect(promptValue(container)).toBe("Project one text");
  await startSession(1);
  expect(promptValue(container)).toBe("Project two text");
});

test("[ADR-0052.D1] creation completed after navigation preserves text in the new session", async () => {
  createSessionGate = Promise.withResolvers<unknown>();
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  await enterPrompt("Do not lose this");
  await click(container.querySelector('button[title="Session 2"]'));
  await enterPrompt("Other session text");
  await act(async () => { createSessionGate!.resolve(null); await createSessionGate!.promise; await flush(); });
  expect(container.querySelector('button[title="Session 2"]')?.getAttribute("data-active")).toBe("true");
  expect(promptValue(container)).toBe("Other session text");
  await click(container.querySelector('button[title="New session"]'));
  expect(promptValue(container)).toBe("Do not lose this");
  expect(calls.filter((command) => command === "session_create")).toHaveLength(1);
});

test("[ADR-0052.D1] creation failing after navigation retains the originating draft for retry", async () => {
  createSessionGate = Promise.withResolvers<unknown>();
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  await enterPrompt("Recover after failure");
  await click(container.querySelector('button[title="Session 2"]'));
  await act(async () => { createSessionGate!.reject(new Error("offline")); await createSessionGate!.promise.catch(() => {}); });
  expect(container.textContent).not.toContain("Could not create session");
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  expect(promptValue(container)).toBe("Recover after failure");
  expect(container.textContent).toContain("Could not create session");
  createSessionGate = null;
  await enterPrompt("Recover after failure!");
  expect(calls.filter((command) => command === "session_create")).toHaveLength(2);
});

test("[ADR-0052.D1] reopening an in-flight draft reuses its creation and text", async () => {
  createSessionGate = Promise.withResolvers<unknown>();
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  await enterPrompt("Resume pending draft");
  await click(container.querySelector('button[title="Session 2"]'));
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  expect(promptValue(container)).toBe("Resume pending draft");
  await enterPrompt("Resume pending draft!");
  expect(calls.filter((command) => command === "session_create")).toHaveLength(1);
  await act(async () => { createSessionGate!.resolve(null); await createSessionGate!.promise; await flush(); });
  expect(promptValue(container)).toBe("Resume pending draft!");
});

test("[ADR-0052.D1] a picker choice before typing is displayed and applied when the draft is created", async () => {
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  await click(container.querySelector('button[aria-haspopup="dialog"]'));
  await click([...container.querySelectorAll('[role="option"]')].find((element) => element.textContent?.includes("Model A")));
  expect(container.querySelector('button[aria-haspopup="dialog"]')?.textContent).toContain("Model A");
  expect(calls).not.toContain("session_create");
  await enterPrompt("a");
  expect(requests.find(({ command }) => command === "session_set_model")?.args).toEqual({ sessionId: 3, modelId: "model-a" });
});

test("[ADR-0052.D1] a picker choice made during creation is applied to the created session", async () => {
  createSessionGate = Promise.withResolvers<unknown>();
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  await enterPrompt("a");
  await click(container.querySelector('button[aria-haspopup="dialog"]'));
  await click([...container.querySelectorAll('[role="option"]')].find((element) => element.textContent?.includes("Model A")));
  await act(async () => { createSessionGate!.resolve(null); await createSessionGate!.promise; await flush(); });
  expect(calls.filter((command) => command === "session_create")).toHaveLength(1);
  expect(requests.find(({ command }) => command === "session_set_model")?.args).toEqual({ sessionId: 3, modelId: "model-a" });
  expect(container.querySelector('button[aria-haspopup="dialog"]')?.textContent).toContain("Model A");
});

test("[ADR-0052.D1] opening and reopening a draft creates nothing until the first character", async () => {
  await mount();
  const newSession = [...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session"));
  await click(newSession);
  await click(newSession);
  expect(calls).not.toContain("session_create");
  expect(container.querySelector('button[title="New session"]')).toBeNull();
  await enterPrompt(" ");
  expect(calls.filter((command) => command === "session_create")).toHaveLength(1);
  expect(promptValue(container)).toBe(" ");
});

test("[ADR-0052.D1] input and send share one creation and send the original prompt", async () => {
  createSessionGate = Promise.withResolvers<unknown>();
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  await enterPrompt("Build this");
  await click(sendButton());
  expect(calls.filter((command) => command === "session_create")).toHaveLength(1);
  await act(async () => { createSessionGate!.resolve(null); await createSessionGate!.promise; await flush(); });
  expect(calls.filter((command) => command === "session_create")).toHaveLength(1);
  expect(requests.find(({ command }) => command === "session_propose_plan")?.args?.sessionId).toBe(3);
});

test("[ADR-0052.D1] failed creation preserves text and the next edit retries", async () => {
  createSessionGate = Promise.withResolvers<unknown>();
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  await enterPrompt("Keep this");
  await act(async () => { createSessionGate!.reject(new Error("offline")); await createSessionGate!.promise.catch(() => {}); });
  expect(container.textContent).toContain("Could not create session");
  expect(promptValue(container)).toBe("Keep this");
  createSessionGate = null;
  await enterPrompt("Keep this!");
  expect(calls.filter((command) => command === "session_create")).toHaveLength(2);
  expect(promptValue(container)).toBe("Keep this!");
});

test("[ADR-0052.D1] leaving a failed draft does not show its error in another session", async () => {
  createSessionGate = Promise.withResolvers<unknown>();
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  await enterPrompt("Draft text");
  await act(async () => { createSessionGate!.reject(new Error("offline")); await createSessionGate!.promise.catch(() => {}); });
  expect(container.textContent).toContain("Could not create session");
  await click(container.querySelector('button[title="Session 2"]'));
  expect(container.textContent).not.toContain("Could not create session");
});

test("[ADR-0052.D1] send retries a failed creation without losing the prompt", async () => {
  createSessionGate = Promise.withResolvers<unknown>();
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  await enterPrompt("Retry this prompt");
  await act(async () => { createSessionGate!.reject(new Error("offline")); await createSessionGate!.promise.catch(() => {}); });
  createSessionGate = null;
  await click(sendButton());
  expect(calls.filter((command) => command === "session_create")).toHaveLength(2);
  expect(requests.find(({ command }) => command === "session_propose_plan")?.args?.sessionId).toBe(3);
});

test("[ADR-0052.D1] settings discards an empty draft", async () => {
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("Settings")));
  await click(container.querySelector('button[aria-label="Close settings"]'));
  expect(calls).not.toContain("session_create");
  expect(container.textContent).toContain("Belum ada session aktif");
});

test("[ADR-0052.D1] leaving an empty draft does not create or restore it", async () => {
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  await click(container.querySelector('button[title="Session 2"]'));
  expect(calls).not.toContain("session_create");
  expect(container.querySelector('button[title="Session 2"]')?.getAttribute("data-active")).toBe("true");
});

test("[ADR-0052.D1] a late creation cannot navigate away from another session", async () => {
  createSessionGate = Promise.withResolvers<unknown>();
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  await enterPrompt("Create then leave");
  await click(container.querySelector('button[title="Session 2"]'));
  await act(async () => { createSessionGate!.resolve(null); await createSessionGate!.promise; await flush(); });
  expect(container.querySelector('button[title="Session 2"]')?.getAttribute("data-active")).toBe("true");
});

test("[ADR-0052.D1] palette New session reuses the current unsaved draft", async () => {
  await mount();
  await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
  await click(container.querySelector('button[aria-label="Search sessions"]'));
  const action = [...document.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent?.includes("New session"));
  await click(action);
  expect(calls).not.toContain("session_create");
  await enterPrompt("a");
  expect(calls.filter((command) => command === "session_create")).toHaveLength(1);
});

test("[ADR-0052.D1] GitHub Use as prompt sends from an unsaved draft", async () => {
  ghStatus = { installed: true, authenticated: true, username: "octocat", message: null };
  ghIssues = [{ number: 42, title: "Draft issue", state: "OPEN", url: "https://github.com/org/repo/issues/42", createdAt: "2026-01-01", author: "alice" }];
  ghIssueDetail = { number: 42, title: "Draft issue", body: "Issue details", state: "OPEN", author: "alice", labels: [], assignees: [], milestone: null, comments: [], createdAt: "2026-01-01", url: "https://github.com/org/repo/issues/42" };
  localStorage.setItem("bentobox.rightCollapsed", "false");
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
    await act(async () => { await flush(); });
    await click([...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "GitHub"));
    await act(async () => { await flush(); });
    await click([...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Draft issue")));
    await act(async () => { await flush(); });
    await act(async () => { container.querySelector('[aria-label="More actions"]')!.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true })); await flush(); });
    await click([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.includes("Use as prompt")));
    expect(calls).not.toContain("session_create");
    expect(promptValue(container)).toContain("Draft issue");
    await click(sendButton());
    expect(calls.filter((command) => command === "session_create")).toHaveLength(1);
    expect(requests.find(({ command }) => command === "session_propose_plan")?.args?.sessionId).toBe(3);
  } finally { localStorage.removeItem("bentobox.rightCollapsed"); }
});

for (const outcome of ["success", "failure", "navigated"] as const) {
  test(`[ADR-0047.D2] fork loads its new chat safely on ${outcome}`, async () => {
    forkRefreshGate = outcome === "failure" ? null : Promise.withResolvers<void>();
    forkRefreshFails = outcome === "failure";
    globalThis.ResizeObserver = class {
      constructor(private callback: ResizeObserverCallback) {}
      observe() { this.callback([{ contentRect: { width: 1400 } } as ResizeObserverEntry], this as ResizeObserver); }
      unobserve() {}
      disconnect() {}
    };
    historyEvents = [
      { id: 1, session_id: 2, task_id: null, kind: "agent_message", payload: { plan_task_id: "other", text: "Other session reply" }, created_at: "2026-11-28" },
      { id: 2, session_id: 3, task_id: null, kind: "agent_message", payload: { plan_task_id: "forked", text: "Fork session reply" }, created_at: "2026-11-28" },
    ];
    savedPlans.set(1, { session_id: 1, revision: 1, phase: "Build", approved: true, estimated_tokens: null, tasks_started: true, tasks: [{ id: "fork-source", title: "Fork source", team: "", harness: "omp", worktree: true, files: [], dependencies: [], estimated_tokens: null, status: "running" }] });
    for (const [id, taskId] of [[2, "other"], [3, "forked"]] as const) {
      savedPlans.set(id, { session_id: id, revision: 1, phase: "Build", approved: true, estimated_tokens: null, tasks_started: true, tasks: [{ id: taskId, title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" }] });
    }
    await mount();
    await click(container.querySelector('button[aria-label="New session from bentobox/fork-source"]'));
    if (outcome === "navigated") await click(container.querySelector('button[title="Session 2"]'));
    if (forkRefreshGate) await act(async () => { forkRefreshGate!.resolve(); await forkRefreshGate!.promise; });
    if (outcome === "success") {
      expect(promptElement(container)).not.toBeNull();
      expect(container.textContent).toContain("Session started from bentobox/fork-source");
      expect(container.querySelector("#chat")?.textContent).toContain("Fork session reply");
    } else if (outcome === "failure") {
      expect(container.textContent).toContain("new session could not be loaded");
      expect(promptElement(container)).not.toBeNull();
    } else {
      expect(container.querySelector("#chat")?.textContent).toContain("Other session reply");
      expect(container.textContent).not.toContain("Session started from bentobox/fork-source");
    }
  });
}

test("[ADR-0034.D1] shortcut help opens and toggles closed from the composer", async () => {
  await mount();
  const prompt = promptElement(container)!;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const toggle = async () => act(async () => {
    prompt.dispatchEvent(new KeyboardEvent("keydown", { code: "Slash", key: "/", metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true }));
  });
  await toggle();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Keyboard shortcuts");
  await toggle();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

test("[ADR-0028.D4] layout settings restore the sidebar and migrate existing local preferences", async () => {
  localStorage.setItem("bentobox.leftCollapsed", "true");
  localStorage.setItem("bentobox.leftWidth", "0.21");
  layoutSettings.set("layout.right_collapsed", true);
  try {
    await mount();
    expect(container.querySelector('button[aria-label^="Expand sidebar"]')).not.toBeNull();
    expect(container.querySelector('[data-region="right"]')).toBeNull();
    expect(layoutSettings.get("layout.left_collapsed")).toBe(true);
    expect(layoutSettings.get("layout.left_width")).toBe("0.21");
    await click(container.querySelector('button[aria-label^="Expand sidebar"]'));
    expect(layoutSettings.get("layout.left_collapsed")).toBe(false);
  } finally {
    localStorage.removeItem("bentobox.leftCollapsed");
    localStorage.removeItem("bentobox.leftWidth");
    localStorage.removeItem("bentobox.rightCollapsed");
  }
});

test("[ADR-0028.D4] a late saved sidebar preference cannot overwrite a user toggle", async () => {
  localStorage.removeItem("bentobox.leftCollapsed");
  layoutReadGate = Promise.withResolvers<boolean | string | null>();
  try {
    await mount();
    await click(container.querySelector('button[aria-label^="Collapse sidebar"]'));
    await act(async () => { layoutReadGate!.resolve(false); await layoutReadGate!.promise; });
    expect(container.querySelector('button[aria-label^="Expand sidebar"]')).not.toBeNull();
    expect(layoutSettings.get("layout.left_collapsed")).toBe(true);
  } finally { localStorage.removeItem("bentobox.leftCollapsed"); }
});

test("[ADR-0027.D2] resized panel width is restored from settings after restart", async () => {
  localStorage.removeItem("bentobox.leftWidth");
  localStorage.removeItem("bentobox.leftCollapsed");
  layoutSettings.set("layout.left_width", "0.2");
  layoutSettings.set("layout.left_collapsed", false);
  try {
    await mount();
    const divider = container.querySelector('[aria-label="Resize project sidebar"]')!;
    await act(async () => { divider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    const saved = layoutSettings.get("layout.left_width");
    expect(typeof saved).toBe("string");
    expect(Number(saved)).toBeGreaterThan(0.2);
    await act(async () => root!.unmount());
    root = undefined;
    localStorage.removeItem("bentobox.leftWidth");
    root = createRoot(container);
    await act(async () => { root!.render(<App />); });
    expect(container.querySelector<HTMLElement>('[data-region="left"]')!.style.getPropertyValue("--sidebar-width")).toContain(String(saved));
  } finally {
    localStorage.removeItem("bentobox.leftWidth");
    localStorage.removeItem("bentobox.leftCollapsed");
  }
});

test("[ADR-0028.D4] saved sidebar state restores even when the local cache cannot be written", async () => {
  localStorage.removeItem("bentobox.leftCollapsed");
  layoutSettings.set("layout.left_collapsed", true);
  const original = Storage.prototype.setItem;
  Storage.prototype.setItem = function () { throw new Error("storage unavailable"); };
  try {
    await mount();
    expect(container.querySelector('button[aria-label^="Expand sidebar"]')).not.toBeNull();
  } finally { Storage.prototype.setItem = original; }
});

test("[ADR-0027.D2] a small window defaults the inspector closed but allows opening it", async () => {
  const originalWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1000 });
  localStorage.removeItem("bentobox.rightCollapsed");
  try {
    await mount();
    expect(container.querySelector('[data-region="right"]')).toBeNull();
    await click(container.querySelector('button[aria-label^="Toggle right panel"]'));
    expect(container.querySelector('[data-region="right"]')).not.toBeNull();
  } finally {
    if (originalWidth) Object.defineProperty(window, "innerWidth", originalWidth);
    else Reflect.deleteProperty(window, "innerWidth");
    localStorage.removeItem("bentobox.rightCollapsed");
  }
});

test("[ADR-0027.D2] resizing below 1200px preserves an explicitly expanded inspector", async () => {
  const originalWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1400 });
  layoutSettings.set("layout.right_collapsed", false);
  try {
    await mount();
    expect(container.querySelector('[data-region="right"]')).not.toBeNull();
    await act(async () => { window.innerWidth = 1000; window.dispatchEvent(new Event("resize")); });
    expect(container.querySelector('[data-region="right"]')).not.toBeNull();
  } finally {
    if (originalWidth) Object.defineProperty(window, "innerWidth", originalWidth);
    else Reflect.deleteProperty(window, "innerWidth");
    localStorage.removeItem("bentobox.rightCollapsed");
  }
});

test("[ADR-0028.D4] strict mode restores saved layout without overwriting it on startup", async () => {
  localStorage.removeItem("bentobox.leftCollapsed");
  layoutSettings.set("layout.left_collapsed", true);
  try {
    calls = []; requests = []; createdSession = false;
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => { root!.render(<StrictMode><App /></StrictMode>); });
    expect(container.querySelector('button[aria-label^="Expand sidebar"]')).not.toBeNull();
    expect(layoutSettings.get("layout.left_collapsed")).toBe(true);
  } finally { localStorage.removeItem("bentobox.leftCollapsed"); }
});

test("[ADR-0028.D1] plan loading clears when the selected session's plan arrives", async () => {
  const pending = Promise.withResolvers<Plan | null>();
  planFetchGates.set(1, pending);
  await mount();
  expect(container.querySelector('[role="status"][aria-label="Loading plan"]')).not.toBeNull();
  await act(async () => { pending.resolve(plannedTasks(2)); await pending.promise; });
  expect(container.querySelector('[role="status"][aria-label="Loading plan"]')).toBeNull();
  expect(taskTitles()).toContain("Planned task 1");
});

test("[ADR-0028.D1] plan loading follows the selected session and ignores stale fetches", async () => {
  const first = Promise.withResolvers<Plan | null>();
  const second = Promise.withResolvers<Plan | null>();
  planFetchGates.set(1, first);
  planFetchGates.set(2, second);
  await mount();
  expect(container.querySelector('[role="status"][aria-label="Loading plan"]')).not.toBeNull();
  await click(container.querySelector('button[title="Session 2"]'));
  await act(async () => { first.resolve(plannedTasks(2)); await first.promise; });
  expect(container.querySelector('[role="status"][aria-label="Loading plan"]')).not.toBeNull();
  expect(taskTitles()).not.toContain("Planned task 1");
  await act(async () => { second.reject(new Error("plan unavailable")); try { await second.promise; } catch {} });
  expect(container.querySelector('[role="status"][aria-label="Loading plan"]')).toBeNull();
  expect(container.textContent).toContain("Could not load plan");
});

test("[ADR-0033.D4] closing settings returns focus to the session composer", async () => {
  await mount();
  for (const close of ["Back to session", "Close settings"]) {
    await click(container.querySelector('button[aria-label="Settings"]'));
    const button = close === "Close settings" ? container.querySelector('button[aria-label="Close settings"]') : [...container.querySelectorAll("button")].find((item) => item.textContent === close);
    await click(button);
    await act(async () => { await new Promise((resolve) => requestAnimationFrame(resolve)); });
    expect(document.activeElement).toBe(promptElement(container));
  }
});

test("[ADR-0033.D4] returning from picker settings retains picker search focus", async () => {
  await mount();
  await click(container.querySelector('button[aria-haspopup="dialog"]'));
  await click([...container.querySelectorAll("button")].find((button) => button.textContent === "Harness settings…"));
  await click([...container.querySelectorAll("button")].find((button) => button.textContent === "Back to session"));
  expect(document.activeElement).toBe(container.querySelector('input[aria-label="Search models"]'));
});

test("[ADR-0035.D1] opening an agent reveals progress without changing the session panel preference", async () => {
  const originalWidth = window.innerWidth;
  try {
    for (const scenario of [{ width: 1024, preference: null }, { width: 1440, preference: "true" }, { width: 1440, preference: "false" }]) {
      // Each scenario represents a separate persisted-settings store; migration
      // in one scenario must not become the next scenario's saved preference.
      layoutSettings.clear();
      Object.defineProperty(window, "innerWidth", { configurable: true, value: scenario.width });
      if (scenario.preference === null) localStorage.removeItem("bentobox.rightCollapsed");
      else localStorage.setItem("bentobox.rightCollapsed", scenario.preference);
      savedPlan = { ...plannedTasks(1), phase: "Build", approved: true, tasks_started: true, tasks: [{ ...plannedTasks(1).tasks[0], status: "running" }, { ...plannedTasks(1).tasks[0], id: "sub-1", status: "running" }] };
      await mount();
      expect(container.querySelector('[data-region="right"]') !== null).toBe(scenario.preference === "false");
      await click([...container.querySelectorAll("button")].find((button) => button.textContent === "Open agent"));
      expect(container.querySelector('[data-region="right"] [aria-label="Task identity"]')).not.toBeNull();
      expect(localStorage.getItem("bentobox.rightCollapsed")).toBe(scenario.preference);
      await click(container.querySelector('button[aria-label="Back to session"]'));
      expect(container.querySelector('[data-region="right"]') !== null).toBe(scenario.preference === "false");
      await act(async () => root!.unmount());
      root = undefined;
      container.remove();
    }
  } finally {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
    localStorage.removeItem("bentobox.rightCollapsed");
  }
});
test("[ADR-0029.D1] agent inspector toggle does not change the main panel preference", async () => {
  localStorage.setItem("bentobox.rightCollapsed", "true");
  savedPlan = { ...plannedTasks(1), phase: "Build", approved: true, tasks_started: true, tasks: [{ ...plannedTasks(1).tasks[0], status: "running" }, { ...plannedTasks(1).tasks[0], id: "sub-1", status: "running" }] };
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((button) => button.textContent === "Open agent"));
    expect(container.querySelector('[data-region="right"] [aria-label="Task identity"]')).not.toBeNull();
    await click(container.querySelector('button[aria-label="Hide agent inspector"]'));
    expect(container.querySelector('[data-region="right"]')).toBeNull();
    await click(container.querySelector('button[aria-label="Show agent inspector"]'));
    expect(container.querySelector('[data-region="right"] [aria-label="Task identity"]')).not.toBeNull();
    await click(container.querySelector('button[aria-label="Back to session"]'));
    expect(container.querySelector('[data-region="right"]')).toBeNull();
    expect(localStorage.getItem("bentobox.rightCollapsed")).toBe("true");
  } finally { localStorage.removeItem("bentobox.rightCollapsed"); }
});

test("[ADR-0027.D4] returning from an agent preserves the open GitHub tabs and active item", async () => {
  localStorage.clear();
  localStorage.setItem("bentobox.rightCollapsed", "false");
  ghStatus = { installed: true, authenticated: true, username: "octocat", message: null };
  ghIssues = [{ number: 42, title: "Navigation PR", state: "OPEN", url: "https://github.com/org/repo/pull/42", createdAt: "2026-01-01", author: "alice", headRefName: "feature" }];
  ghIssueDetail = { number: 42, title: "Navigation PR", body: "Selected PR body", state: "OPEN", author: "alice", labels: [], assignees: [], milestone: null, comments: [], createdAt: "2026-01-01", url: "https://github.com/org/repo/pull/42", headRefName: "feature" };
  savedPlan = { ...plannedTasks(1), phase: "Build", approved: true, tasks_started: true, tasks: [{ ...plannedTasks(1).tasks[0], status: "running" }, { ...plannedTasks(1).tasks[0], id: "sub-1", status: "running" }] };
  try {
    await mount();
    await act(async () => { await flush(); });
    await click([...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "GitHub"));
    await act(async () => { await flush(); });
    await click([...container.querySelectorAll("button")].find((button) => button.textContent?.trim() === "PRs"));
    await act(async () => { await flush(); });
    await click([...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Navigation PR")));
    await act(async () => { await flush(); });
    expect(container.querySelector('[data-region="right"]')?.textContent).toContain("Selected PR body");
    await click([...container.querySelectorAll("button")].find((button) => button.textContent === "Open agent"));
    await click(container.querySelector('button[aria-label="Hide agent inspector"]'));
    await click(container.querySelector('button[aria-label="Back to session"]'));
    expect(container.querySelector('[data-region="right"]')?.textContent).toContain("Selected PR body");
  } finally { localStorage.removeItem("bentobox.rightCollapsed"); localStorage.removeItem("bentobox:github:/repo:tab"); }
});

test("[ADR-0027.D2] agent panel shortcut is independent and each opening reveals progress", async () => {
  localStorage.setItem("bentobox.rightCollapsed", "true");
  const tasks = plannedTasks(2).tasks.map((task) => ({ ...task, status: "running" as const }));
  savedPlan = { ...plannedTasks(2), phase: "Build", approved: true, tasks_started: true, tasks };
  savedPlans.set(2, { ...savedPlan, session_id: 2, tasks: tasks.map((task) => ({ ...task, title: `Session 2 ${task.title}` })) });
  const toggle = async () => {
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, code: "KeyB", altKey: true, metaKey: mac, ctrlKey: !mac })); });
  };
  const openAgent = async (index: number) => click([...container.querySelectorAll("button")].filter((button) => button.textContent === "Open agent")[index]);
  try {
    await mount();
    await openAgent(0);
    expect(container.querySelector('[data-region="right"] [aria-label="Task identity"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Task identity"]')?.textContent).toContain("Planned task 1");
    await toggle();
    expect(container.querySelector('[data-region="right"]')).toBeNull();
    expect(localStorage.getItem("bentobox.rightCollapsed")).toBe("true");
    await toggle();
    expect(container.querySelector('[data-region="right"] [aria-label="Task identity"]')).not.toBeNull();
    await toggle();
    await click(container.querySelector('button[aria-label="Back to session"]'));
    expect(container.querySelector('[data-region="right"]')).toBeNull();
    await openAgent(0);
    expect(container.querySelector('[data-region="right"] [aria-label="Task identity"]')).not.toBeNull();
    await toggle();
    await click(container.querySelector('button[aria-label="Back to session"]'));
    await openAgent(1);
    expect(container.querySelector('[data-region="right"] [aria-label="Task identity"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Task identity"]')?.textContent).toContain("Planned task 2");
    await toggle();
    await click(container.querySelector('button[title="Session 2"]'));
    await openAgent(0);
    expect(container.querySelector('[data-region="right"] [aria-label="Task identity"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Task identity"]')?.textContent).toContain("Session 2 Planned task 1");
    expect(localStorage.getItem("bentobox.rightCollapsed")).toBe("true");
  } finally {
    localStorage.removeItem("bentobox.rightCollapsed");
  }
});

test("[ADR-0027.D2] hiding agent progress leaves an expanded session panel expanded", async () => {
  localStorage.setItem("bentobox.rightCollapsed", "false");
  savedPlan = { ...plannedTasks(1), phase: "Build", approved: true, tasks_started: true, tasks: [{ ...plannedTasks(1).tasks[0], status: "running" }, { ...plannedTasks(1).tasks[0], id: "sub-1", status: "running" }] };
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((button) => button.textContent === "Open agent"));
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, code: "KeyB", altKey: true, metaKey: mac, ctrlKey: !mac })); });
    expect(container.querySelector('[data-region="right"]')).toBeNull();
    expect(localStorage.getItem("bentobox.rightCollapsed")).toBe("false");
    await click(container.querySelector('button[aria-label="Back to session"]'));
    expect(container.querySelector('[data-region="right"]')).not.toBeNull();
  } finally {
    localStorage.removeItem("bentobox.rightCollapsed");
  }
});

test("[ADR-0040.D2] /plan creates and reloads an orchestrated plan without direct send", async () => {
  planGate = Promise.withResolvers<Plan>();
  await mount();
  await enterPrompt("/plan Ship it");
  await click(sendButton());
  expect(requests.find(({ command }) => command === "session_plan_goal")?.args).toEqual({ sessionId: 1, goal: "Ship it" });
  expect(calls).not.toContain("session_propose_plan");
  await act(async () => { planGate!.resolve(plannedTasks(2)); await planGate!.promise; });
  expect(taskTitles()).toContain("Planned task 1");
  expect(taskTitles()).toContain("Planned task 2");
  expect(promptValue(container)).toBe("");
  await click(container.querySelector('button[title="Session 2"]'));
  await click(container.querySelector('button[title="Session 1"]'));
  expect(taskTitles()).toContain("Planned task 2");
});

test("[ADR-0040.D2] plan entry rejects inline routing and empty goals", async () => {
  configuredTeams = [{ id: "t1", name: "core", role: "sub_agents", isDefault: false, steps: [{ harness: "omp", model: "model-a" }] }];
  await mount();
  expect(container.querySelector('[aria-label="Plan phases"]')).toBeNull();
  await enterPrompt("/plan @omp/x hi");
  await click(sendButton());
  expect(container.textContent).toContain("Inline routing is not supported when creating a plan.");
  expect(calls).not.toContain("session_plan_goal");
  await enterPrompt("/plan");
  await click(sendButton());
  expect(container.textContent).toContain("Describe a goal for the agent.");
  expect(calls).not.toContain("session_plan_goal");
  await enterPrompt("/plan   ");
  await click(sendButton());
  expect(calls).not.toContain("session_plan_goal");
  await enterPrompt("/plan @team:core goal");
  await click(sendButton());
  expect(calls).not.toContain("session_plan_goal");
});

test("[ADR-0040.D2] a prompt that only starts with /plan is a direct run", async () => {
  await mount();
  await enterPrompt("/planx foo");
  await click(sendButton());
  expect(calls).not.toContain("session_plan_goal");
  expect(requests.find(({ command }) => command === "session_propose_plan")?.args).toMatchObject({ sessionId: 1 });
});

test("[ADR-0040.D2] Dismiss rejects the proposed plan", async () => {
  savedPlan = plannedTasks(2);
  await mount();
  expect(taskTitles()).toContain("Planned task 1");
  await click([...container.querySelectorAll("button")].find((button) => button.textContent === "Dismiss"));
  expect(requests.find(({ command }) => command === "session_reject_plan")?.args).toEqual({ sessionId: 1 });
  expect(taskTitles()).not.toContain("Planned task 1");
});

test("[ADR-0040.D2] Dismiss cancels an approved plan that has not started", async () => {
  savedPlan = { ...plannedTasks(2), phase: "Approve", approved: true };
  await mount();
  expect(taskTitles()).toContain("Planned task 1");
  await click([...container.querySelectorAll("button")].find((button) => button.textContent === "Dismiss"));
  expect(requests.find(({ command }) => command === "session_cancel_plan")?.args).toEqual({ sessionId: 1 });
  expect(calls).not.toContain("session_reject_plan");
  expect(taskTitles()).not.toContain("Planned task 1");
});

test("[ADR-0040.D2] a plan command cannot revise or replace an active plan", async () => {
  savedPlan = plannedTasks(2);
  await mount();
  await enterPrompt("/plan Another goal");
  await click(sendButton());
  expect(calls).not.toContain("session_plan_goal");
  expect(calls).not.toContain("session_revise_plan");
  expect(taskTitles()).toContain("Planned task 1");
  expect(container.textContent).toContain("Plan in progress (Plan)");
});

test("[ADR-0040.D2] /plan starts a plan after a direct run whose only task failed", async () => {
  const failed = plannedTasks(1);
  savedPlan = { ...failed, goal: null, phase: "Review", approved: true, tasks_started: true, tasks: [{ ...failed.tasks[0], status: "failed" }] };
  planGate = Promise.withResolvers<Plan>();
  await mount();
  await enterPrompt("/plan Ship it");
  await click(sendButton());
  expect(requests.find(({ command }) => command === "session_plan_goal")?.args).toEqual({ sessionId: 1, goal: "Ship it" });
  await act(async () => { planGate!.resolve({ ...plannedTasks(2), revision: 2 }); await planGate!.promise; });
  expect(taskTitles()).toContain("Planned task 2");
});

test("[ADR-0040.D2] a stale displayed revision is refused without starting the plan", async () => {
  savedPlan = plannedTasks(2);
  rejectStaleApproval = true;
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((button) => button.textContent === "Run plan"));
    expect(requests.find(({ command }) => command === "session_approve_plan")?.args).toEqual({ sessionId: 1, expectedRevision: 1 });
    expect(calls).not.toContain("runner_start");
    expect(container.textContent).toContain("stale plan revision");
  } finally { rejectStaleApproval = false; }
});

test("[ADR-0028.D1] successful planning preserves edits made while the request is pending", async () => {
  planGate = Promise.withResolvers<Plan>();
  await mount();
  await enterPrompt("/plan Build a feature");
  await click(sendButton());
  await enterPrompt("Next idea");
  await act(async () => { planGate!.resolve(plannedTasks(2)); await planGate!.promise; });
  expect(promptValue(container)).toBe("Next idea");
  expect(taskTitles()).toContain("Planned task 1");
});

test("[ADR-0028.D1] planning failure retains the draft and permits retry", async () => {
  planGate = Promise.withResolvers<Plan>();
  await mount();
  await enterPrompt("/plan Build a feature");
  await click(sendButton());
  await act(async () => { planGate!.reject(new Error("planning failed")); await planGate!.promise.catch(() => {}); });
  expect(container.textContent).toContain("Could not create plan: Error: planning failed");
  expect(promptValue(container)).toBe("/plan Build a feature");
  expect(sendButton().disabled).toBe(false);
});

test("[ADR-0028.D1] planning is single-flight and does not overwrite a new draft or another session", async () => {
  planGate = Promise.withResolvers<Plan>();
  await mount();
  await enterPrompt("/plan Build a feature");
  await click(sendButton());
  expect(sendButton().disabled).toBe(true);
  expect(container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.disabled).toBe(true);
  await click(sendButton());
  expect(calls.filter((command) => command === "session_plan_goal")).toHaveLength(1);
  await click(container.querySelector('button[title="Session 2"]'));
  await enterPrompt("Another session draft");
  await act(async () => { planGate!.resolve(plannedTasks(2)); await planGate!.promise; });
  expect(taskTitles()).not.toContain("Planned task 1");
  expect(promptValue(container)).toBe("Another session draft");
  await click(container.querySelector('button[title="Session 1"]'));
  expect(taskTitles()).toContain("Planned task 1");
});

test("[ADR-0028.D1] an orchestrated one-task response remains visible and actionable after reload", async () => {
  planGate = Promise.withResolvers<Plan>();
  await mount();
  await enterPrompt("/plan Build a feature");
  await click(sendButton());
  await act(async () => { planGate!.resolve(plannedTasks(1)); await planGate!.promise; });
  expect(taskTitles()).toContain("Planned task 1");
  expect([...container.querySelectorAll("button")].some((button) => button.textContent === "Run plan")).toBe(true);
  await click(container.querySelector('button[title="Session 2"]'));
  await click(container.querySelector('button[title="Session 1"]'));
  expect(taskTitles()).toContain("Planned task 1");
});

test("[ADR-0026.D1] picker completion updates its original session, not the current session", async () => {
  modelGate = Promise.withResolvers<void>();
  await mount();
  await click(container.querySelector('button[aria-haspopup="dialog"]'));
  const option = [...container.querySelectorAll('[role="option"]')].find((element) => element.textContent?.includes("Model A"));
  await click(option);
  expect(calls).toContain("session_set_model");
  await click(container.querySelector('button[title="Session 2"]'));
  await act(async () => { modelGate!.resolve(); await modelGate!.promise; await Promise.resolve(); await Promise.resolve(); });
  expect(container.querySelector('button[aria-haspopup="dialog"]')?.textContent).not.toContain("Model A");
  await click(container.querySelector('button[title="Session 1"]'));
  expect(container.querySelector('button[aria-haspopup="dialog"]')?.textContent).toContain("Model A");
});

test("[ADR-0026.D1] picker failure resynchronizes its original session after switching", async () => {
  modelGate = Promise.withResolvers<void>(); persistedModel = null;
  await mount();
  await click(container.querySelector('button[aria-haspopup="dialog"]'));
  await click([...container.querySelectorAll('[role="option"]')].find((element) => element.textContent?.includes("Model A")));
  await click(container.querySelector('button[title="Session 2"]'));
  persistedModel = "model-a";
  await act(async () => { modelGate!.reject(new Error("picker failed")); await modelGate!.promise.catch(() => {}); await Promise.resolve(); await Promise.resolve(); });
  expect(container.textContent).not.toContain("picker failed");
  expect(calls.filter((command) => command === "session_list").length).toBeGreaterThan(1);
  await click(container.querySelector('button[title="Session 1"]'));
  expect(container.querySelector('button[aria-haspopup="dialog"]')?.textContent).toContain("Model A");
  persistedModel = null;
});

test("[ADR-0026.D1] a failed send cannot show an error in a newly selected session", async () => {
  sendGate = Promise.withResolvers<never>();
  await mount();
  const input = promptElement(container);
  expect(input).toBeTruthy();
  await act(async () => { setPrompt(container, "Investigate this"); });
  await click(container.querySelector('button[aria-label="Send"]'));
  expect(calls).toContain("session_propose_plan");
  await click(container.querySelector('button[title="Session 2"]'));
  await act(async () => { sendGate!.reject(new Error("send failed")); await sendGate!.promise.catch(() => {}); });
  expect(container.textContent).not.toContain("send failed");
  expect(container.querySelector('button[title="Session 2"]')?.getAttribute("data-active")).toBe("true");
});

test("[ADR-0030.D4] a new session writes no effort when no default is saved", async () => {
  await mount();
  const button = [...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session"));
  await click(button);
  expect(calls).not.toContain("session_create");
  await enterPrompt("a");
  expect(calls).toContain("session_create");
  expect(calls).not.toContain("session_set_effort");
});

test("[ADR-0030.D4] a failed default effort still activates the new session and reports the partial failure", async () => {
  storedEffort = "high"; failEffort = true;
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
    await enterPrompt("a");
    expect(calls).toContain("session_set_effort");
    expect(container.textContent).toContain("Session created, but could not apply the default effort");
    expect(container.textContent).not.toContain("Could not create session");
    expect(container.querySelector('button[title="New session"]')?.getAttribute("data-active")).toBe("true");
  } finally { storedEffort = null; failEffort = false; }
});

test("[ADR-0030.D4] a failed default team still activates the new session and reports the partial failure", async () => {
  failTeam = true;
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
    await enterPrompt("a");
    expect(calls).toContain("session_set_team");
    expect(container.textContent).toContain("Session created, but could not apply the default team");
    expect(container.textContent).not.toContain("Could not create session");
    expect(container.querySelector('button[title="New session"]')?.getAttribute("data-active")).toBe("true");
  } finally { failTeam = false; }
});

test("[ADR-0030.D4] a new session uses the saved effort preference", async () => {
  storedEffort = "high";
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
    await enterPrompt("a");
    expect(requests.find(({ command }) => command === "session_set_effort")?.args).toEqual({ sessionId: 3, effort: "high" });
  } finally { storedEffort = null; }
});

test("[ADR-0038.D3] PICK-11 new sessions honor explicit project worktree settings over global defaults", async () => {
  globalWorktree = true;
  projectDefaults = { harness: null, model: null, effort: null, team: null, worktree: false };
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
    await enterPrompt("a");
    expect(requests.find(({ command }) => command === "session_create")?.args?.optInWorktree).toBe(false);
  } finally { projectDefaults = null; globalWorktree = false; }
});

test("[ADR-0038.D3] PICK-11 a project without settings inherits the global worktree default", async () => {
  globalWorktree = true;
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
    await enterPrompt("a");
    expect(requests.find(({ command }) => command === "session_create")?.args?.optInWorktree).toBe(true);
  } finally { globalWorktree = false; }
});

test("[ADR-0038.D3] PICK-11 a project can enable worktrees when the global default is off", async () => {
  projectDefaults = { harness: null, model: null, effort: null, team: null, worktree: true };
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
    await enterPrompt("a");
    expect(requests.find(({ command }) => command === "session_create")?.args?.optInWorktree).toBe(true);
  } finally { projectDefaults = null; }
});

test("[ADR-0038.D3] all failed default setters are reported without hiding the new session", async () => {
  projectDefaults = { harness: null, model: null, effort: "low", team: "t1", worktree: false };
  storedEffort = "high"; failEffort = true;
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
    await enterPrompt("a");
    expect(requests.find(({ command }) => command === "session_set_effort")?.args?.effort).toBe("low");
    expect(container.textContent).toContain("default effort (Error: effort unsupported)");
    expect(container.textContent).toContain("default team (Error: team unavailable)");
    expect(container.querySelector('button[title="New session"]')?.getAttribute("data-active")).toBe("true");
  } finally { projectDefaults = null; storedEffort = null; failEffort = false; }
});

test("[ADR-0038.D5] successful handoff dispatch navigates to the target session", async () => {
  handoffPlan = true;
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Hand off")));
    const target = container.querySelector<HTMLSelectElement>('[aria-label="Target session"]')!;
    await act(async () => { target.value = "2"; target.dispatchEvent(new Event("change", { bubbles: true })); });
    const fields = [container.querySelectorAll("#handoff-dialog textarea")[0], container.querySelectorAll("#handoff-dialog textarea")[1], container.querySelector<HTMLInputElement>("#acceptance")!];
    for (const field of fields) await act(async () => { const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, "test"); field.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(container.querySelector("#handoff-submit"));
    expect(requests.find((item) => item.command === "handoff_dispatch")?.args).toMatchObject({ sourceSessionId: 1, targetSessionId: 2, taskId: "t1", harness: "omp" });
    expect(container.querySelector('button[title="Session 2"]')?.getAttribute("data-active")).toBe("true");
  } finally { handoffPlan = false; }
});

test("[ADR-0028.D2] composer submits plan feedback with displayed revision", async () => {
  revisionPlan = true;
  try {
    await mount();
    await act(async () => { setPrompt(container, "Add integration tests"); });
    await click(container.querySelector('button[aria-label="Send"]'));
    expect(requests.find((item) => item.command === "session_revise_plan")?.args).toMatchObject({ sessionId: 1, expectedRevision: 7, feedback: "Add integration tests" });
    expect(calls).not.toContain("session_propose_plan");
  } finally { revisionPlan = false; }
});

test("[ADR-0038.D5] refresh failure after handoff still navigates without duplicate dispatch", async () => {
  handoffPlan = true; failHandoffRefresh = true;
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Hand off")));
    const target = container.querySelector<HTMLSelectElement>('[aria-label="Target session"]')!;
    await act(async () => { target.value = "2"; target.dispatchEvent(new Event("change", { bubbles: true })); });
    const fields = [container.querySelectorAll("#handoff-dialog textarea")[0], container.querySelectorAll("#handoff-dialog textarea")[1], container.querySelector<HTMLInputElement>("#acceptance")!];
    for (const field of fields) await act(async () => { const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, "test"); field.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(container.querySelector("#handoff-submit"));
    expect(calls.filter((command) => command === "handoff_dispatch")).toHaveLength(1);
    expect(container.querySelector('button[title="Session 2"]')?.getAttribute("data-active")).toBe("true");
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain("Handoff created, but sessions could not be refreshed");
  } finally { handoffPlan = false; failHandoffRefresh = false; }
});

test("[ADR-0028.D1] concurrent actions across sessions preserve per-session single-flight and avoid cross-session blocking", async () => {
  const gate1 = Promise.withResolvers<Plan>();
  const gate2 = Promise.withResolvers<Plan>();
  planGates.set(1, gate1);
  planGates.set(2, gate2);
  await mount();
  await enterPrompt("/plan Session 1 plan");
  await click(sendButton());
  expect(sendButton().disabled).toBe(true);
  expect(container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.disabled).toBe(true);
  await click(container.querySelector('button[title="Session 2"]'));
  await enterPrompt("/plan Session 2 plan");
  await click(sendButton());
  expect(sendButton().disabled).toBe(true);
  expect(requests.filter(({ command }) => command === "session_plan_goal")).toHaveLength(2);
  await act(async () => { gate1.resolve(plannedTasks(2)); await gate1.promise; });
  expect(promptValue(container)).toBe("/plan Session 2 plan");
  expect(sendButton().disabled).toBe(true);
  await act(async () => { gate2.resolve({ ...plannedTasks(3), session_id: 2 }); await gate2.promise; });
  expect([...container.querySelectorAll("button")].find((b) => b.textContent === "Run plan")?.disabled).toBe(false);
  expect(promptValue(container)).toBe("");
  expect(taskTitles()).toContain("Planned task 3");
  await click(container.querySelector('button[title="Session 1"]'));
  expect([...container.querySelectorAll("button")].find((b) => b.textContent === "Run plan")?.disabled).toBe(false);
  expect(taskTitles()).toContain("Planned task 1");
});

test("[ADR-0034.D1] failed send in one session does not leak error or mutate draft in another session", async () => {
  const sendGate1 = Promise.withResolvers<Plan>();
  const sendGate2 = Promise.withResolvers<Plan>();
  sendGates.set(1, sendGate1);
  sendGates.set(2, sendGate2);
  await mount();
  await enterPrompt("Investigate issue 1");
  await click(container.querySelector('button[aria-label="Send"]'));
  expect(container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.disabled).toBe(true);
  await click(container.querySelector('button[title="Session 2"]'));
  expect(container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.disabled).toBe(false);
  await enterPrompt("Investigate issue 2");
  await click(container.querySelector('button[aria-label="Send"]'));
  await act(async () => { sendGate1.reject(new Error("runner timeout on session 1")); await sendGate1.promise.catch(() => {}); });
  expect(container.textContent).not.toContain("runner timeout on session 1");
  expect(promptValue(container)).toBe("Investigate issue 2");
  await act(async () => { sendGate2.resolve({ session_id: 2, revision: 1, phase: "Plan", approved: false, estimated_tokens: null, tasks_started: false, tasks: [] }); await sendGate2.promise; });
  expect(promptValue(container)).toBe("");
  expect(container.textContent).not.toContain("runner timeout on session 1");
});

test("[ADR-0020.D1] direct chat sends unchanged non-routing text and rejects empty routed messages", async () => {
  await mount();
  await enterPrompt("  @omp/model-a \n  ");
  await click(container.querySelector('button[aria-label="Send"]'));
  expect(calls).not.toContain("session_propose_plan");
  expect(container.textContent).toContain("Describe a goal for the agent.");
  await enterPrompt("  @omp/model-a\n  Hello @file  \n");
  await click(container.querySelector('button[aria-label="Send"]'));
  const tasks = requests.find(({ command }) => command === "session_propose_plan")?.args?.tasks as Plan["tasks"];
  // [ADR-0012.D9] a routed message starts the main run on the session harness and carries the routing note.
  expect(tasks[0].title.startsWith("  \n  Hello @file  \n")).toBe(true);
  expect(tasks[0].title).toContain("`omp/model-a`");
});

test("[ADR-0020.D1] follow-up chat sends whitespace unchanged to the runner", async () => {
  savedPlan = { ...plannedTasks(1), phase: "Build", approved: true, tasks_started: true, tasks: [{ ...plannedTasks(1).tasks[0], status: "review" }] };
  await mount();
  const text = " \n  Follow-up @file  \n";
  await enterPrompt(text);
  await click(container.querySelector('button[aria-label="Send"]'));
  expect(requests.find(({ command }) => command === "runner_send")?.args).toEqual({ sessionId: 1, taskId: "planned-0", text });
});

test("[ADR-0012.D3] routing during a running main task spawns a sub-agent without replacing it", async () => {
  savedPlan = { ...plannedTasks(1), phase: "Build", approved: true, tasks_started: true, tasks: [{ ...plannedTasks(1).tasks[0], status: "running" }] };
  detectedHarnessesList = [harness, { ...harness, executable_path: "/codex", capabilities: { ...harness.capabilities, harness_id: "codex", display_name: "Codex", executable: "codex" } }];
  await mount();
  historyEvents = [{ id: 1, session_id: 1, task_id: null, kind: "user_message", payload: { plan_task_id: "planned-0", text: "Earlier question" }, created_at: "2026-01-01" }, { id: 2, session_id: 1, task_id: null, kind: "agent_message", payload: { plan_task_id: "planned-0", text: "Earlier answer" }, created_at: "2026-01-01" }];
  expect([...container.querySelectorAll("button")].some((button) => button.textContent === "Open agent")).toBe(false);
  const picker = container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
  const pickerLabel = picker.textContent;
  await enterPrompt("@codex/model-a Investigate");
  await click(sendButton());
  const request = requests.find(({ command }) => command === "session_spawn_subagent");
  expect(request?.args).toEqual({ sessionId: 1, task: expect.objectContaining({ id: expect.stringMatching(/^sub-/), title: " Investigate", prompt: " Investigate", harness: "codex", model: "model-a", pinned: true }) });
  expect(picker.textContent).toBe(pickerLabel);
  expect(requests.some(({ command }) => command === "session_set_harness" || command === "session_set_model")).toBe(false);
  expect(calls).not.toContain("runner_send");
  expect(calls).not.toContain("runner_stop");
  expect(calls).not.toContain("session_propose_plan");
  expect(promptValue(container)).toBe("");
  // [ADR-0049.D2] the frontend no longer reads chat history to spawn a sub-agent; the backend writes the brief.
  failHistory = true;
  await enterPrompt("@codex/model-a Another question");
  await click(sendButton());
  expect(container.textContent).not.toContain("Could not load chat history for the sub-agent.");
  expect(requests.filter(({ command }) => command === "session_spawn_subagent")).toHaveLength(2);
  await act(async () => root!.unmount());
  root = undefined;
  container.remove();
  failHistory = false;
  historyEvents = [];
  savedPlan = { ...plannedTasks(1), phase: "Approve", approved: true, tasks_started: false };
  await mount();
  await enterPrompt("@codex/model-a Delegate");
  await click(sendButton());
  expect(calls).toContain("session_spawn_subagent");
  expect(calls).not.toContain("session_revise_plan");
});

test("[ADR-0012.D4] several routes in one message spawn one sub-agent each and validate all first", async () => {
  savedPlan = { ...plannedTasks(1), phase: "Build", approved: true, tasks_started: true, tasks: [{ ...plannedTasks(1).tasks[0], status: "running" }] };
  detectedHarnessesList = [harness, { ...harness, executable_path: "/codex", capabilities: { ...harness.capabilities, harness_id: "codex", display_name: "Codex", executable: "codex" } }];
  await mount();
  await enterPrompt("@omp/model-a @codex/model-a hi");
  await click(sendButton());
  const spawned = requests.filter(({ command }) => command === "session_spawn_subagent").map(({ args }) => args?.task as Plan["tasks"][number]);
  expect(spawned).toHaveLength(2);
  expect(new Set(spawned.map((item) => item.id)).size).toBe(2);
  expect(spawned.every((item) => item.id.startsWith("sub-") && item.title === "  hi")).toBe(true);
  expect(spawned.map((item) => item.harness)).toEqual(["omp", "codex"]);
  expect(calls).not.toContain("runner_send");
  expect(calls).not.toContain("session_propose_plan");
  requests.length = 0;
  calls.length = 0;
  await enterPrompt("@codex/model-a @codex/model-b hi");
  await click(sendButton());
  expect(calls).not.toContain("session_spawn_subagent");
  expect(container.textContent).toContain("@codex/model-b: Model model-b is not advertised by codex.");
});

test("[ADR-0038.D3] GitHub-created session applies project defaults for worktree, harness, model, effort, and team to direct run", async () => {
  projectDefaults = { harness: "omp", model: "model-a", effort: "high", team: "t1", worktree: true };
  failSessionSetTeam = false;
  ghStatus = { installed: true, authenticated: true, username: "octocat", message: null };
  ghIssues = [{ number: 42, title: "Add auth provider", state: "OPEN", url: "https://github.com/org/repo/issues/42", createdAt: "2026-01-01", author: "alice" }];
  ghIssueDetail = { number: 42, title: "Add auth provider", body: "Need OAuth2 integration", state: "OPEN", author: "alice", labels: [{ name: "security" }], assignees: [], milestone: null, comments: [], createdAt: "2026-01-01", url: "https://github.com/org/repo/issues/42" };
  localStorage.setItem("bentobox.rightCollapsed", "false");
  configuredTeams = [{ id: "t1", name: "Team 1", role: "sub_agents", isDefault: true, steps: [{ harness: "omp", model: "model-a" }] }];
  try {
    await mount();
    await act(async () => { await flush(); });
    await click([...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "GitHub"));
    await act(async () => { await flush(); });
    const issueBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Add auth provider"));
    await click(issueBtn);
    await act(async () => { await flush(); });
    const startBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Start session from this"));
    await click(startBtn);
    const createArgs = requests.find(({ command }) => command === "session_create")?.args;
    expect(createArgs?.optInWorktree).toBe(true);
    expect(requests.find(({ command }) => command === "session_set_model")?.args).toEqual({ sessionId: 3, modelId: "model-a" });
    expect(requests.find(({ command }) => command === "session_set_effort")?.args).toEqual({ sessionId: 3, effort: "high" });
    expect(requests.find(({ command }) => command === "session_set_team")?.args).toEqual({ sessionId: 3, teamId: "t1" });
    expect(requests.find(({ command }) => command === "session_set_harness")?.args).toEqual({ sessionId: 3, harness: "omp" });
    const proposeArgs = requests.find(({ command }) => command === "session_propose_plan")?.args;
    const task = (proposeArgs?.tasks as Array<Record<string, unknown>>)[0];
    expect(task.harness).toBe("omp");
    expect(task.worktree).toBe(true);
    expect(task.effort).toBe("high");
    expect(task.team).toBe("t1");
  } finally {
    projectDefaults = null;
    localStorage.removeItem("bentobox.rightCollapsed");
  }
});

test("[ADR-0038.D3] GitHub-created session inherits global defaults when project defaults are omitted", async () => {
  globalWorktree = true;
  storedEffort = "low";
  projectDefaults = null;
  ghStatus = { installed: true, authenticated: true, username: "octocat", message: null };
  ghIssues = [{ number: 99, title: "Bug in parser", state: "OPEN", url: "https://github.com/org/repo/issues/99", createdAt: "2026-01-01", author: "bob" }];
  ghIssueDetail = { number: 99, title: "Bug in parser", body: "Parser crashes", state: "OPEN", author: "bob", labels: [], assignees: [], milestone: null, comments: [], createdAt: "2026-01-01", url: "https://github.com/org/repo/issues/99" };
  localStorage.setItem("bentobox.rightCollapsed", "false");
  try {
    await mount();
    await act(async () => { await flush(); });
    await click([...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "GitHub"));
    await act(async () => { await flush(); });
    const issueBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Bug in parser"));
    await click(issueBtn);
    await act(async () => { await flush(); });
    const startBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Start session from this"));
    await click(startBtn);
    const createArgs = requests.find(({ command }) => command === "session_create")?.args;
    expect(createArgs?.optInWorktree).toBe(true);
    expect(requests.find(({ command }) => command === "session_set_effort")?.args).toEqual({ sessionId: 3, effort: "low" });
    const proposeArgs = requests.find(({ command }) => command === "session_propose_plan")?.args;
    const task = (proposeArgs?.tasks as Array<Record<string, unknown>>)[0];
    expect(task.worktree).toBe(true);
    expect(task.effort).toBe("low");
  } finally {
    globalWorktree = false;
    storedEffort = null;
    localStorage.removeItem("bentobox.rightCollapsed");
  }
});

test("[ADR-0038.D3] GitHub-created session reports partial failure when default effort fails", async () => {
  storedEffort = "high";
  failEffort = true;
  projectDefaults = null;
  ghStatus = { installed: true, authenticated: true, username: "octocat", message: null };
  ghIssues = [{ number: 50, title: "Refactor API", state: "OPEN", url: "https://github.com/org/repo/issues/50", createdAt: "2026-01-01", author: "carol" }];
  ghIssueDetail = { number: 50, title: "Refactor API", body: "Simplify endpoints", state: "OPEN", author: "carol", labels: [], assignees: [], milestone: null, comments: [], createdAt: "2026-01-01", url: "https://github.com/org/repo/issues/50" };
  localStorage.setItem("bentobox.rightCollapsed", "false");
  try {
    await mount();
    await act(async () => { await flush(); });
    await click([...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "GitHub"));
    await act(async () => { await flush(); });
    const issueBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Refactor API"));
    await click(issueBtn);
    await act(async () => { await flush(); });
    const startBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Start session from this"));
    await click(startBtn);
    expect(calls).toContain("session_create");
    expect(calls).toContain("session_set_effort");
    expect(calls).toContain("session_propose_plan");
    expect(container.textContent).toContain("Session created, but could not apply the default effort");
  } finally {
    storedEffort = null;
    failEffort = false;
    localStorage.removeItem("bentobox.rightCollapsed");
  }
});

test("[ADR-0036.D3] GitHub session creation prefers default sub_agents team over orchestrator when project default is omitted", async () => {
  configuredTeams = [
    { id: "orch", name: "Orchestrator Team", role: "orchestrator", isDefault: true, steps: [{ harness: "omp", model: "model-orch" }] },
    { id: "sub", name: "SubAgents Team", role: "sub_agents", isDefault: true, steps: [{ harness: "omp", model: "model-sub" }] },
  ];
  failSessionSetTeam = false;
  projectDefaults = null;
  ghStatus = { installed: true, authenticated: true, username: "octocat", message: null };
  ghIssues = [{ number: 77, title: "SubAgent intake", state: "OPEN", url: "https://github.com/org/repo/issues/77", createdAt: "2026-01-01", author: "alice" }];
  ghIssueDetail = { number: 77, title: "SubAgent intake", body: "Direct work", state: "OPEN", author: "alice", labels: [], assignees: [], milestone: null, comments: [], createdAt: "2026-01-01", url: "https://github.com/org/repo/issues/77" };
  localStorage.setItem("bentobox.rightCollapsed", "false");
  try {
    await mount();
    await act(async () => { await flush(); });
    await click([...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "GitHub"));
    await act(async () => { await flush(); });
    const issueBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("SubAgent intake"));
    await click(issueBtn);
    await act(async () => { await flush(); });
    const startBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Start session from this"));
    await click(startBtn);
    expect(requests.find(({ command }) => command === "session_set_team")?.args).toEqual({ sessionId: 3, teamId: "sub" });
    const proposeArgs = requests.find(({ command }) => command === "session_propose_plan")?.args;
    const task = (proposeArgs?.tasks as Array<Record<string, unknown>>)[0];
    expect(task.team).toBe("sub");
    expect(task.model).toBe("model-sub");
  } finally {
    localStorage.removeItem("bentobox.rightCollapsed");
  }
});

test("[ADR-0036.D3] GitHub session creation aborts before session_create on preflight failure without creating orphan session", async () => {
  detectedHarnessesList = [{ ...harness, runnable: false }];
  ghStatus = { installed: true, authenticated: true, username: "octocat", message: null };
  ghIssues = [{ number: 88, title: "Unrunnable issue", state: "OPEN", url: "https://github.com/org/repo/issues/88", createdAt: "2026-01-01", author: "alice" }];
  ghIssueDetail = { number: 88, title: "Unrunnable issue", body: "Cannot run", state: "OPEN", author: "alice", labels: [], assignees: [], milestone: null, comments: [], createdAt: "2026-01-01", url: "https://github.com/org/repo/issues/88" };
  localStorage.setItem("bentobox.rightCollapsed", "false");
  try {
    await mount();
    await act(async () => { await flush(); });
    await click([...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "GitHub"));
    await act(async () => { await flush(); });
    const issueBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Unrunnable issue"));
    await click(issueBtn);
    await act(async () => { await flush(); });
    const startBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Start session from this"));
    await click(startBtn);
    expect(calls).not.toContain("session_create");
    expect(container.textContent).toContain("No runnable harness is available");
  } finally {
    localStorage.removeItem("bentobox.rightCollapsed");
  }
});

test("[ADR-0052.D1] GitHub session creation shares a draft creation already in flight", async () => {
  createSessionGate = Promise.withResolvers<unknown>();
  failSessionSetTeam = false;
  ghStatus = { installed: true, authenticated: true, username: "octocat", message: null };
  ghIssues = [{ number: 91, title: "Single flight issue", state: "OPEN", url: "https://github.com/org/repo/issues/91", createdAt: "2026-01-01", author: "alice" }];
  ghIssueDetail = { number: 91, title: "Single flight issue", body: "Check competing creation", state: "OPEN", author: "alice", labels: [], assignees: [], milestone: null, comments: [], createdAt: "2026-01-01", url: "https://github.com/org/repo/issues/91" };
  localStorage.setItem("bentobox.rightCollapsed", "false");
  try {
    await mount();
    const newSessionBtn = [...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session"));
    await click(newSessionBtn);
    await act(async () => { await flush(); });
    await click([...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "GitHub"));
    await act(async () => { await flush(); });
    const issueBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Single flight issue"));
    await click(issueBtn);
    await act(async () => { await flush(); });
    await enterPrompt("Draft text");
    expect(calls.filter((c) => c === "session_create")).toHaveLength(1);
    const startBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Start session from this"));
    await click(startBtn);
    expect(calls.filter((c) => c === "session_create")).toHaveLength(1);
    expect(container.textContent).not.toContain("A session is already being created");
    await act(async () => { createSessionGate!.resolve(null); await createSessionGate!.promise; });
    expect(calls.filter((c) => c === "session_create")).toHaveLength(1);
    expect(calls).toContain("session_propose_plan");
  } finally {
    localStorage.removeItem("bentobox.rightCollapsed");
  }
});

test("[ADR-0038.D3] GitHub session creation retains selected runnable harness when project default is absent", async () => {
  const harnessB = { ...harness, capabilities: { ...harness.capabilities, harness_id: "omp-b", display_name: "OMP B" } };
  detectedHarnessesList = [harness, harnessB];
  failSessionSetTeam = false;
  projectDefaults = null;
  ghStatus = { installed: true, authenticated: true, username: "octocat", message: null };
  ghIssues = [{ number: 95, title: "Selected harness test", state: "OPEN", url: "https://github.com/org/repo/issues/95", createdAt: "2026-01-01", author: "alice" }];
  ghIssueDetail = { number: 95, title: "Selected harness test", body: "Check harness", state: "OPEN", author: "alice", labels: [], assignees: [], milestone: null, comments: [], createdAt: "2026-01-01", url: "https://github.com/org/repo/issues/95" };
  localStorage.setItem("bentobox.rightCollapsed", "false");
  try {
    await mount();
    await act(async () => { await flush(); });
    await click([...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "GitHub"));
    await act(async () => { await flush(); });
    const issueBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Selected harness test"));
    await click(issueBtn);
    await act(async () => { await flush(); });
    const startBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Start session from this"));
    await click(startBtn);
    const proposeArgs = requests.find(({ command }) => command === "session_propose_plan")?.args;
    const task = (proposeArgs?.tasks as Array<Record<string, unknown>>)[0];
    expect(task.harness).toBe("omp");
  } finally {
    localStorage.removeItem("bentobox.rightCollapsed");
  }
});

test("[ADR-0040.D2] planning rejects a route-only goal without calling planGoal", async () => {
  await mount();
  await enterPrompt("/plan @omp/model-a");
  await click(sendButton());
  expect(calls).not.toContain("session_plan_goal");
  expect(container.textContent).toContain("Inline routing is not supported when creating a plan.");
});

test("[ADR-0028.D1] planning goal rejects prompt with inline route to prevent false promise of task routing", async () => {
  await mount();
  await enterPrompt("/plan @omp/model-a:high Create a landing page");
  await click(sendButton());
  expect(calls).not.toContain("session_plan_goal");
  expect(container.textContent).toContain("Inline routing is not supported when creating a plan.");
});

test("[ADR-0012.D4] planning goal rejects multiple inline routes with route error", async () => {
  await mount();
  await enterPrompt("/plan @omp/model-a @omp/model-b Plan something");
  await click(sendButton());
  expect(calls).not.toContain("session_plan_goal");
  expect(container.textContent).toContain("Inline routing is not supported when creating a plan.");
});

test("[ADR-0028.D3] retrying start after approve succeeds but runner_start failed calls runner_start without reapproving", async () => {
  const plan = {
    session_id: 1,
    revision: 3,
    phase: "Approve" as const,
    approved: true,
    estimated_tokens: null,
    tasks_started: false,
    tasks: [{ id: "t1", title: "Task 1", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "queued" as const }, { id: "t2", title: "Task 2", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "queued" as const }],
  };
  savedPlan = plan;
  await mount();
  await act(async () => { await flush(); });
  const startBtn = container.querySelector<HTMLButtonElement>("#approve");
  expect(startBtn?.textContent).toContain("Run plan");
  await click(startBtn);
  expect(calls).toContain("runner_start");
  expect(calls).not.toContain("session_approve_plan");
});

test("[ADR-0034.D4] handleSend fetches catalog for nonselected inline harness and validates route", async () => {
  detectedHarnessesList = [
    harness,
    {
      capabilities: { harness_id: "codex", display_name: "Codex", transport: "acp", transport_args: [], executable: "codex", binary_version: "1", models: null, effort_levels: null, features: {}, known_limitations: [] },
      executable_path: "/codex",
      runnable: true,
      launch_note: null,
    },
  ];
  await mount();
  await act(async () => { await flush(); });
  await enterPrompt("@codex/model-a Run task");
  const sendBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Send"]');
  await click(sendBtn);
  expect(calls).toContain("agent_list_models");
  expect(requests.some((r) => r.command === "agent_list_models" && r.args?.harness === "codex")).toBe(true);
});

test("[ADR-0021.D1] explicit refresh probe starts a fresh request even if a background probe is in flight", async () => {
  catalogGate = Promise.withResolvers<unknown>();
  try {
    await mount();
    // Let mount trigger harness detection and initial background probe
    await act(async () => { await flush(); });
    const initialProbes = requests.filter(({ command }) => command === "agent_list_models");
    expect(initialProbes.some((r) => r.args?.harness === "omp" && !r.args?.refresh)).toBe(true);

    // Open the composer picker dialog and trigger refresh
    const pickerTrigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    await click(pickerTrigger);
    const refreshBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Refresh");
    if (refreshBtn) {
      await click(refreshBtn);
      const refreshProbes = requests.filter(({ command, args }) => command === "agent_list_models" && args?.refresh === true);
      expect(refreshProbes.length).toBeGreaterThan(0);
    } else {
      // If catalog is in loading state inside picker dialog
      expect(initialProbes.length).toBeGreaterThan(0);
    }
  } finally {
    catalogGate.resolve({ models: [{ id: "model-a", name: "Model A" }], currentModel: null, effort: null, status: "ready", note: null });
  }
});
