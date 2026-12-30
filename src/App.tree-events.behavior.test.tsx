import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type AppType from "./App";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const project = { id: 1, name: "Project", rootPath: "/repo", isGit: true, createdAt: "2026-01-01" };
const sessions = [1, 2].map((id) => ({ id, title: `Session ${id}`, workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] }));
let summaries = sessions.map(({ id, title }) => ({ id, title, phase: null as string | null, lastActivityAt: "2026-01-01", state: "active", taskStatuses: [] as string[] }));
let events: Array<{ id: number; session_id: number; task_id: null; kind: string; payload: object; created_at: string }> = [];
let calls: string[] = [];
let eventCalls: Array<{ sessionId: number; afterId: number }> = [];
let eventFailures = 0;
let treeFailures = 0;
let eventGate: { sessionId: number; promise: Promise<void>; resolve: () => void } | null = null;
let treeGate: { promise: Promise<void>; resolve: () => void } | null = null;
let callbacks = new Map<number, (event: unknown) => void>();
let listeners = new Map<string, number[]>();
let callbackId = 0;
Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
  transformCallback: (callback: (event: unknown) => void) => { const id = ++callbackId; callbacks.set(id, callback); return id; },
  invoke: async (command: string, args?: Record<string, unknown>) => {
    calls.push(command);
    switch (command) {
      case "plugin:event|listen": { const name = args!.event as string; listeners.set(name, [...listeners.get(name) ?? [], args!.handler as number]); return args!.handler; }
      case "project_tree": { if (treeFailures > 0) { treeFailures--; throw new Error("tree unavailable"); } const snapshot = summaries.map((item) => ({ ...item, taskStatuses: [...item.taskStatuses] })); if (treeGate) { const gate = treeGate; treeGate = null; await gate.promise; } return [{ project, sessions: snapshot }]; }
      case "project_unassigned_sessions": case "teams_list": case "favorites_list": case "harness_settings_list": case "list_detected_harnesses": return [];
      case "session_list": return sessions;
      case "session_get_plan": return null;
      case "db_events": { eventCalls.push({ sessionId: Number(args?.sessionId), afterId: Number(args?.afterId) }); if (eventFailures > 0 && args?.sessionId === 2) { eventFailures--; throw new Error("events unavailable"); } if (eventGate && eventGate.sessionId === args?.sessionId) { const gate = eventGate; eventGate = null; await gate.promise; } return events.filter((event) => event.session_id === args?.sessionId && event.id > Number(args?.afterId)).slice(0, Number(args?.limit)); }
      case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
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
afterEach(async () => { if (root) await act(async () => root?.unmount()); root = undefined; container?.remove(); callbacks.clear(); listeners.clear(); events = []; treeGate = null; eventGate = null; eventFailures = 0; treeFailures = 0; eventCalls = []; summaries = summaries.map((item) => ({ ...item, phase: null, taskStatuses: [] })); localStorage.clear(); });
afterAll(async () => { await GlobalRegistrator.unregister(); });
async function mount() {
  calls = []; container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<App />); });
  const projectButton = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Project"));
  if (!container.querySelector('button[title="Session 2"]')) await act(async () => { projectButton!.click(); });
}
async function notify(sessionId: number, kind: string) {
  const event = { id: events.length + 1, session_id: sessionId, task_id: null, kind, payload: {}, created_at: "2026-01-01" };
  events.push(event);
  for (const id of listeners.get("runner:event") ?? []) callbacks.get(id)?.({ payload: { sessionId, eventId: event.id } });
}
async function settle(ms = 320) { const { promise, resolve } = Promise.withResolvers<void>(); setTimeout(resolve, ms); await act(async () => { await promise; }); }

test("[ADR-0052.D1] notification navigation discards an empty draft without creating a session", async () => {
  await mount();
  const newSession = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("New session"));
  await act(async () => { newSession!.click(); });
  await act(async () => {
    for (const id of listeners.get("navigate_session") ?? []) callbacks.get(id)?.({ payload: 2 });
  });
  expect(calls).not.toContain("session_create");
  expect(container.querySelector('button[title="Session 2"]')?.getAttribute("data-active")).toBe("true");
});

test("[ADR-0027.D1] background task, permission and plan notices refresh authoritative tree glyphs", async () => {
  await mount();
  for (const [kind, phase, statuses, glyph] of [
    ["task_state", "Build", ["running"], "running"],
    ["permission_request", "Review", [], "needs-approval"],
    ["permission_resolved", "Build", [], "planning"],
    ["plan_update", "Rejected", [], null], // idle has no mark [ADR-0052.D7]
  ] as const) {
    summaries[1] = { ...summaries[1], phase, taskStatuses: [...statuses] };
    await act(async () => { await notify(2, kind); });
    await settle();
    const row = container.querySelector('button[title="Session 2"]')!.closest('li')!;
    if (glyph) expect(row.querySelector(`[aria-label="${glyph}"]`)).not.toBeNull();
    else expect(row.querySelector('[role="img"]')).toBeNull();
  }
});

test("[ADR-0027.D1] token bursts are batched without querying the project tree", async () => {
  await mount();
  calls = [];
  await act(async () => { for (let i = 0; i < 30; i++) await notify(2, "agent_message"); });
  await settle();
  expect(calls.filter((command) => command === "project_tree")).toHaveLength(0);
  expect(calls.filter((command) => command === "db_events")).toHaveLength(1);
});

test("[ADR-0027.D1] a later state notice is not lost behind an in-flight refresh", async () => {
  await mount();
  const gate = Promise.withResolvers<void>();
  treeGate = gate;
  summaries[1] = { ...summaries[1], phase: "Build", taskStatuses: ["running"] };
  await act(async () => { await notify(2, "task_state"); });
  await settle();
  summaries[1] = { ...summaries[1], phase: "Review", taskStatuses: [] };
  await act(async () => { await notify(2, "permission_request"); gate.resolve(); });
  await settle();
  expect(container.querySelector('button[title="Session 2"]')?.closest('li')?.querySelector('[aria-label="needs-approval"]')).not.toBeNull();
});

test("[ADR-0027.D1] transient event query failure requeues the batch alongside newer background activity", async () => {
  await mount();
  eventFailures = 1;
  summaries[1] = { ...summaries[1], phase: "Build", taskStatuses: ["running"] };
  await act(async () => { await notify(2, "task_state"); });
  await settle();
  summaries[1] = { ...summaries[1], phase: "Review", taskStatuses: [] };
  await act(async () => { await notify(2, "permission_request"); });
  await settle(650);
  expect(container.querySelector('button[title="Session 2"]')?.closest('li')?.querySelector('[aria-label="needs-approval"]')).not.toBeNull();
});

test("[ADR-0027.D1] transient tree reload failure retries without another notice", async () => {
  await mount();
  calls = [];
  treeFailures = 1;
  summaries[1] = { ...summaries[1], phase: "Build", taskStatuses: ["running"] };
  await act(async () => { await notify(2, "task_state"); });
  await settle(950);
  expect(calls.filter((command) => command === "project_tree")).toHaveLength(2);
  expect(container.querySelector('button[title="Session 2"]')?.closest('li')?.querySelector('[aria-label="running"]')).not.toBeNull();
});

test("[ADR-0027.D1] persistent failures stop retrying until another background notice", async () => {
  await mount();
  eventCalls = [];
  eventFailures = 10;
  await act(async () => { await notify(2, "task_state"); });
  await settle(2100);
  expect(eventCalls.filter((call) => call.sessionId === 2)).toHaveLength(3);
  await settle(400);
  expect(eventCalls.filter((call) => call.sessionId === 2)).toHaveLength(3);
  eventFailures = 0;
  summaries[1] = { ...summaries[1], phase: "Build", taskStatuses: ["running"] };
  await act(async () => { await notify(2, "agent_message"); });
  await settle();
  expect(container.querySelector('button[title="Session 2"]')?.closest('li')?.querySelector('[aria-label="running"]')).not.toBeNull();
});

test("[ADR-0027.D1] active polling handles its own events while background notices coalesce", async () => {
  await mount();
  eventCalls = [];
  calls = [];
  summaries[0] = { ...summaries[0], phase: "Build", taskStatuses: ["running"] };
  summaries[1] = { ...summaries[1], phase: "Review", taskStatuses: [] };
  await act(async () => { await notify(1, "task_state"); for (let i = 0; i < 20; i++) await notify(2, "agent_message"); await notify(2, "permission_request"); });
  await settle(700);
  expect(eventCalls.filter((call) => call.sessionId === 1)).toHaveLength(1);
  expect(eventCalls.filter((call) => call.sessionId === 2)).toHaveLength(1);
  expect(container.querySelector('button[title="Session 1"]')?.closest('li')?.querySelector('[aria-label="running"]')).not.toBeNull();
  expect(container.querySelector('button[title="Session 2"]')?.closest('li')?.querySelector('[aria-label="needs-approval"]')).not.toBeNull();
});

test("[ADR-0027.D1] an old active poll cannot refresh after selecting another session", async () => {
  await mount();
  const gate = Promise.withResolvers<void>();
  eventGate = { sessionId: 1, ...gate };
  calls = [];
  await act(async () => { await notify(1, "task_state"); });
  await settle();
  await act(async () => { (container.querySelector('button[title="Session 2"]') as HTMLButtonElement).click(); });
  await act(async () => { gate.resolve(); });
  await settle();
  expect(calls.filter((command) => command === "project_tree")).toHaveLength(0);
});
