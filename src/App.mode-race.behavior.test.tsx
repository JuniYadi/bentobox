import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type AppType from "./App";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const project = { id: 1, name: "Project", rootPath: "/repo", isGit: true, createdAt: "2026-01-01" };
const summaries = [1, 2].map((id) => ({ id, title: `Session ${id}`, phase: null, lastActivityAt: "2026-01-01", state: "active", taskStatuses: [] }));
const sessions = [1, 2].map((id) => ({ id, title: `Session ${id}`, workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] }));
const task = { id: "t1", title: "Work", team: "", harness: "a", model: null, effort: null, worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" };
const plan = { session_id: 1, revision: 1, phase: "Build", approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
const events = [{ id: 1, session_id: 1, task_id: null, kind: "session_modes", payload: { plan_task_id: "t1", available: [{ id: "code", name: "Code" }, { id: "ask", name: "Ask" }], current: "code" }, created_at: "2026-01-01" }];
let gate = Promise.withResolvers<void>();
let calls: string[] = [];
Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { transformCallback: () => 1, invoke: async (command: string, args?: { sessionId?: number }) => {
  calls.push(command);
  switch (command) {
    case "project_tree": return [{ project, sessions: summaries }];
    case "project_unassigned_sessions": case "teams_list": case "favorites_list": case "harness_settings_list": case "list_detected_harnesses": return [];
    case "session_list": return sessions;
    case "session_get_plan": return args?.sessionId === 1 ? plan : null;
    case "db_events": return args?.sessionId === 1 ? events : [];
    case "runner_set_mode": return gate.promise;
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

test("[ADR-0032.D4] a failed mode change does not leak into a newly selected session", async () => {
  gate = Promise.withResolvers<void>(); calls = [];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(<App />));
  // Happy DOM cannot resolve the sidebar provider's self-referential CSS variables during menu positioning.
  const sidebar = container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
  sidebar.style.setProperty("--sidebar-width", "16rem");
  sidebar.style.setProperty("--sidebar-width-icon", "3rem");
  const trigger = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Mode: Code"))!;
  await act(async () => trigger.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true })));
  const ask = [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.includes("Ask")) as HTMLElement;
  await act(async () => ask.click());
  expect(calls).toContain("runner_set_mode");
  await act(async () => container.querySelector<HTMLButtonElement>('button[title="Session 2"]')!.click());
  await act(async () => { gate.reject(new Error("mode failed")); await gate.promise.catch(() => {}); });
  expect(container.textContent).not.toContain("mode failed");
  expect(container.querySelector('button[title="Session 2"]')?.getAttribute("data-active")).toBe("true");
});

test("[ADR-0032.D4] a mode failure remains visible in its originating session", async () => {
  gate = Promise.withResolvers<void>(); calls = [];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(<App />));
  const sidebar = container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
  sidebar.style.setProperty("--sidebar-width", "16rem");
  sidebar.style.setProperty("--sidebar-width-icon", "3rem");
  const trigger = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Mode: Code"))!;
  await act(async () => trigger.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true })));
  const ask = [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent?.includes("Ask")) as HTMLElement;
  await act(async () => ask.click());
  await act(async () => { gate.reject(new Error("mode failed")); await gate.promise.catch(() => {}); });
  expect(container.textContent).toContain("Could not change mode: Error: mode failed");
});
