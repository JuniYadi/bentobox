import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { AgentDetailView as DetailType } from "./AgentDetailView";
import type { DbEvent } from "../../../src-tauri/src/db/api";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const response = Promise.withResolvers<void>();
const respond = mock(() => response.promise);
Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, writable: true, value: { invoke: respond } });
let root: Root | undefined;
let container: HTMLDivElement;
let createRoot: typeof CreateRootType;
let AgentDetailView: typeof DetailType;
beforeAll(async () => {
  // Load React DOM only after registering the test document.
  ({ createRoot } = await import("react-dom/client"));
  ({ AgentDetailView } = await import("./AgentDetailView"));
});
afterEach(async () => { if (root) await act(async () => root?.unmount()); root = undefined; container?.remove(); });
afterAll(async () => { delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__; delete (window as { __TAURI_EVENT_PLUGIN_INTERNALS__?: unknown }).__TAURI_EVENT_PLUGIN_INTERNALS__; await GlobalRegistrator.unregister(); });

test("[ADR-0026.D1] agent detail disables every choice while a permission decision is pending", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [{ id: 1, session_id: 1, task_id: null, kind: "permission_request", payload: { plan_task_id: "t1", request_id: "r1", operation: "Write", allow_always: true }, created_at: "2026-11-28" }];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<AgentDetailView session={session} plan={plan} task={task} events={events} onBack={() => {}} />); });
  const buttons = [...container.querySelectorAll("button")];
  const deny = buttons.find((button) => button.getAttribute("aria-label") === "Deny");
  const allow = buttons.find((button) => button.getAttribute("aria-label") === "Allow");
  const always = buttons.find((button) => button.textContent === "Always allow");
  expect(deny && allow && always).toBeTruthy();
  await act(async () => { deny!.click(); allow!.click(); });
  expect(respond).toHaveBeenCalledTimes(1);
  expect([deny!.disabled, allow!.disabled, always!.disabled]).toEqual([true, true, true]);
  await act(async () => { response.resolve(); await response.promise; });
  expect([deny!.disabled, allow!.disabled, always!.disabled]).toEqual([false, false, false]);
});

test("[ADR-0012.D8] the session breadcrumb segment returns to the chat", async () => {
  const session = { id: 1, title: "My session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "completed" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  let backs = 0;
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<AgentDetailView session={session} plan={plan} task={task} events={[]} onBack={() => { backs += 1; }} />); });
  const link = [...container.querySelectorAll('nav[aria-label="Breadcrumb"] button')].find((b) => b.textContent === "My session") as HTMLButtonElement;
  await act(async () => { link.click(); });
  expect(backs).toBe(1);
});
