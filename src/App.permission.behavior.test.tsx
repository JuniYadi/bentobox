import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type AppType from "./App";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const project = { id: 1, name: "Project", rootPath: "/repo", isGit: true, createdAt: "2026-01-01" };
const summaries = [{ id: 1, title: "Session 1", phase: null, lastActivityAt: "2026-01-01", state: "active", taskStatuses: [] }];
const sessions = [{ id: 1, title: "Session 1", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] }];
const task = { id: "t1", title: "Work", team: "", harness: "a", model: null, effort: null, worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" };
const plan = { session_id: 1, revision: 1, phase: "Build", approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
const events = [{ id: 1, session_id: 1, task_id: null, kind: "permission_request", payload: { plan_task_id: "t1", request_id: "r1", operation: "Write", allow_always: true }, created_at: "2026-01-01" }];
let gate = Promise.withResolvers<void>();
let responses: unknown[] = [];
Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { transformCallback: () => 1, invoke: async (command: string, args?: { sessionId?: number }) => {
  switch (command) {
    case "project_tree": return [{ project, sessions: summaries }];
    case "project_unassigned_sessions": case "teams_list": case "favorites_list": case "harness_settings_list": case "list_detected_harnesses": return [];
    case "session_list": return sessions;
    case "session_get_plan": return args?.sessionId === 1 ? plan : null;
    case "db_events": return args?.sessionId === 1 ? events : [];
    case "runner_respond_permission": responses.push(args); return gate.promise;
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

async function renderApp() {
  gate = Promise.withResolvers<void>(); gate.promise.catch(() => {}); responses = [];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(<App />));
  const section = () => container.querySelector('[aria-label="Pending permission"]')!;
  const button = (label: string) => [...section().querySelectorAll("button")].find((item) => item.textContent?.trim() === label) as HTMLButtonElement;
  return { section, button };
}

test("[ADR-0034.D5] one permission click locks every decision and sends a single response", async () => {
  const { section, button } = await renderApp();
  expect(section()).not.toBeNull();
  // Two clicks in the same tick: only the ref guard can stop the second before React re-renders.
  await act(async () => { button("Allow").click(); button("Deny").click(); });
  expect(responses).toEqual([{ sessionId: 1, taskId: "t1", requestId: "r1", decision: "allow" }]);
  for (const label of ["Deny", "Allow", "Always allow"]) expect(button(label).disabled).toBe(true);
  expect(section().textContent).toContain("Answering…");
  await act(async () => { button("Always allow").click(); });
  expect(responses).toHaveLength(1);
  await act(async () => { gate.resolve(); await gate.promise; });
  for (const label of ["Deny", "Allow", "Always allow"]) expect(button(label).disabled).toBe(false);
  expect(section().textContent).toContain("Waiting for your response");
});

test("[ADR-0034.D5] a rejected permission response unlocks the decisions and reports the failure", async () => {
  const { button } = await renderApp();
  await act(async () => { button("Deny").click(); });
  await act(async () => { gate.reject(new Error("request expired")); await gate.promise.catch(() => {}); });
  expect(container.textContent).toContain("Could not respond to permission: Error: request expired");
  expect(button("Allow").disabled).toBe(false);
  expect(responses).toHaveLength(1);
});
