import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type AppType from "./App";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const project = { id: 1, name: "Project", rootPath: "/repo", isGit: true, createdAt: "2026-01-01" };
const summaries = [1, 2].map((id) => ({ id, title: `Session ${id}`, phase: null, lastActivityAt: "2026-01-01", state: "active", taskStatuses: [] }));
const harness = { runnable: true, executable_path: "/agent", launch_note: null, capabilities: { harness_id: "a", display_name: "Alpha", transport: "acp", transport_args: [], executable: "a", binary_version: "1", models: null, effort_levels: null, features: {}, known_limitations: [] } };
const task = { id: "t1", title: "Work", team: "", harness: "a", model: "old", effort: "high", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" };
const plan = { session_id: 1, revision: 1, phase: "Build", approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
const modes = [{ id: "old", name: "Old" }, { id: "new", name: "New" }];
const effort = { configId: "thought", kind: "select", current: "high", options: [{ id: "high", name: "High", description: null }, { id: "low", name: "Low", description: null }] };
const events = [{ id: 1, session_id: 1, task_id: null, kind: "session_models", payload: { plan_task_id: "t1", available: modes, current: "old" }, created_at: "2026-01-01" }, { id: 2, session_id: 1, task_id: null, kind: "session_efforts", payload: { plan_task_id: "t1", configId: "thought", kind: "select", current: "high", available: effort.options }, created_at: "2026-01-01" }];
let persistedEffort: string | null = "high";
let gate = Promise.withResolvers<void>();
let calls: string[] = [];
Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { transformCallback: () => 1, invoke: async (command: string, args?: { sessionId?: number }) => {
  calls.push(command);
  switch (command) {
    case "project_tree": return [{ project, sessions: summaries }];
    case "project_unassigned_sessions": case "teams_list": case "favorites_list": case "harness_settings_list": return [];
    case "session_list": return [1, 2].map((id) => ({ id, title: `Session ${id}`, workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: id === 1 ? "old" : null, effort: id === 1 ? persistedEffort : "xhigh", team: null, subAgents: [] }));
    case "session_get_plan": return args?.sessionId === 1 ? plan : null;
    case "db_events": return args?.sessionId === 1 ? events : [];
    case "list_detected_harnesses": return [harness];
    case "agent_list_models": return { status: "ready", note: null, currentModel: "old", models: modes, effort };
    case "runner_set_model": await gate.promise; persistedEffort = null; return null;
    case "runner_set_effort": persistedEffort = "max"; return null;
    case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
    case "plugin:event|listen": return 1;
    default: return null;
  }
} } });
let root: Root | undefined;
let container: HTMLDivElement;
let createRoot: typeof CreateRootType;
let App: typeof AppType;
// React DOM and the app must load after DOM registration.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ default: App } = await import("./App")); });
afterEach(async () => { if (root) await act(async () => root?.unmount()); root = undefined; container?.remove(); });
afterAll(async () => { await GlobalRegistrator.unregister(); });

test("[ADR-0032.D2] live model changes synchronize reset effort to the original session after switching", async () => {
  persistedEffort = "high"; gate = Promise.withResolvers<void>(); calls = [];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(<App />));
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
  const next = [...container.querySelectorAll<HTMLElement>('[role="option"]')].find((row) => row.textContent?.includes("New"))!;
  await act(async () => next.click());
  expect(calls).toContain("runner_set_model");
  await act(async () => container.querySelector<HTMLButtonElement>('button[title="Session 2"]')!.click());
  await act(async () => { gate.resolve(); await gate.promise; await Promise.resolve(); await Promise.resolve(); });
  expect(container.querySelector('button[aria-haspopup="dialog"]')?.textContent).toContain("xhigh");
  await act(async () => container.querySelector<HTMLButtonElement>('button[title="Session 1"]')!.click());
  expect(container.querySelector('button[aria-haspopup="dialog"]')?.textContent).not.toContain("high");
});

test("[ADR-0032.D2] a live effort selection reflects the agent's persisted response", async () => {
  persistedEffort = "high"; gate = Promise.withResolvers<void>(); calls = [];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(<App />));
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
  const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
  const list = container.querySelector<HTMLElement>('[aria-label="Models"]')!;
  const row = [...list.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent?.includes("Old"))!;
  dialog.getBoundingClientRect = () => DOMRect.fromRect({ x: 500, y: 50, width: 400, height: 300 });
  list.getBoundingClientRect = () => DOMRect.fromRect({ x: 600, y: 80, width: 300, height: 200 });
  row.getBoundingClientRect = () => DOMRect.fromRect({ x: 600, y: 100, width: 300, height: 28 });
  await act(async () => row.focus());
  const flyout = document.querySelector<HTMLElement>('[aria-label="Effort"]')!;
  await act(async () => [...flyout.querySelectorAll("button")].find((button) => button.textContent?.includes("Low"))!.click());
  expect(calls).toContain("runner_set_effort");
  expect(container.querySelector('button[aria-haspopup="dialog"]')?.textContent).toContain("max");
});
