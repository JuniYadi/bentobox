import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import type AppType from "./App";
import type { createRoot as CreateRootType } from "react-dom/client";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const sessions = [1, 2].map((id) => ({ id, title: `Session ${id}`, workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] }));
const project = { id: 1, name: "Project", rootPath: "/repo", isGit: true, createdAt: "2026-01-01" };
const summaries = sessions.map((item) => ({ id: item.id, title: item.title, phase: null, lastActivityAt: "2026-01-01", state: "active", taskStatuses: [] }));
const harness = { runnable: true, executable_path: "/omp", launch_note: null, capabilities: { harness_id: "omp", display_name: "OMP", transport: "acp", transport_args: [], executable: "omp", binary_version: "1", models: null, effort_levels: null, features: {}, known_limitations: [] } };
let modelGate = Promise.withResolvers<void>();
let sendGate = Promise.withResolvers<never>();
let persistedModel: string | null = null;
let calls: string[] = [];
let requests: Array<{ command: string; args: Record<string, unknown> | undefined }> = [];
let storedEffort: string | null = null;
let failEffort = false;
let failTeam = false;
let globalWorktree = false;
let projectDefaults: { harness: string | null; model: string | null; effort: string | null; team: string | null; worktree: boolean } | null = null;
let createdSession = false;
let handoffPlan = false;
let revisionPlan = false;
let failHandoffRefresh = false;
Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, writable: true, value: { unregisterListener: () => {} } });
Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, writable: true, value: {
  transformCallback: () => 1,
  invoke: async (command: string, args?: Record<string, unknown>) => {
    calls.push(command); requests.push({ command, args });
    switch (command) {
      case "project_tree": return [{ project, sessions: createdSession ? [...summaries, { id: 3, title: "New session", phase: null, lastActivityAt: "2026-01-01", state: "active", taskStatuses: [] }] : summaries }];
      case "project_unassigned_sessions": case "db_events": case "favorites_list": case "harness_settings_list": return [];
      case "teams_list": return failTeam ? [{ id: "t1", name: "Default", role: "orchestrator", isDefault: true, steps: [] }] : [];
      case "session_set_effort": if (failEffort) throw new Error("effort unsupported"); return null;
      case "session_set_team": throw new Error("team unavailable");
      case "session_list": if (failHandoffRefresh && calls.includes("handoff_dispatch")) throw new Error("session refresh failed"); return sessions.map((session) => ({ ...session, model: session.id === 1 ? persistedModel : null }));
      case "session_create": createdSession = true; return { ...sessions[0], id: 3, title: "New session" };
      case "project_settings_get": return projectDefaults;
      case "settings_get": return args?.key === "routing.default_effort" ? storedEffort : args?.key === "worktrees.default_opt_in" ? globalWorktree : null;
      case "session_get_plan": return (handoffPlan || revisionPlan) && args?.sessionId === 1 ? { session_id: 1, revision: 7, phase: revisionPlan ? "Plan" : "Review", approved: !revisionPlan, estimated_tokens: null, tasks_started: !revisionPlan, tasks: [{ id: "t1", title: "Completed work", team: "", harness: "omp", worktree: true, files: ["src/a.ts"], dependencies: [], estimated_tokens: null, status: revisionPlan ? "queued" : "completed" }, { id: "t2", title: "Other work", team: "", harness: "omp", worktree: true, files: [], dependencies: [], estimated_tokens: null, status: revisionPlan ? "queued" : "completed" }] } : null;
      case "session_revise_plan": return { session_id: 1, revision: 8, phase: "Plan", approved: false, estimated_tokens: null, tasks_started: false, tasks: args?.tasks };
      case "handoff_preview": return "Rendered handoff";
      case "handoff_changed_files": return ["src/changed.ts"];
      case "handoff_dispatch": return { session_id: 2, task_id: "new-task" };
      case "list_detected_harnesses": return [harness];
      case "agent_list_models": return { models: [{ id: "model-a", name: "Model A" }], currentModel: null, effort: null, status: "ready", note: null };
      case "session_set_model": return modelGate.promise;
      case "session_propose_plan": return sendGate.promise;
      case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
      case "plugin:event|listen": return 1;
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
afterEach(async () => { if (root) await act(async () => root?.unmount()); root = undefined; container?.remove(); });
afterAll(async () => { delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__; delete (window as { __TAURI_EVENT_PLUGIN_INTERNALS__?: unknown }).__TAURI_EVENT_PLUGIN_INTERNALS__; await GlobalRegistrator.unregister(); });
async function mount() {
  calls = []; requests = []; createdSession = false; container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<App />); });
}
async function click(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => { element!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
}

test("[ADR-0026.D1] picker completion updates its original session, not the current session", async () => {
  modelGate = Promise.withResolvers<void>();
  await mount();
  await click(container.querySelector('button[aria-haspopup="dialog"]'));
  const option = [...container.querySelectorAll('[role="option"]')].find((element) => element.textContent?.includes("Model A"));
  await click(option);
  expect(calls).toContain("session_set_model");
  await click(container.querySelector('button[title="Session 2"]'));
  await act(async () => { modelGate.resolve(); await modelGate.promise; await Promise.resolve(); await Promise.resolve(); });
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
  await act(async () => { modelGate.reject(new Error("picker failed")); await modelGate.promise.catch(() => {}); await Promise.resolve(); await Promise.resolve(); });
  expect(container.textContent).not.toContain("picker failed");
  expect(calls.filter((command) => command === "session_list").length).toBeGreaterThan(1);
  await click(container.querySelector('button[title="Session 1"]'));
  expect(container.querySelector('button[aria-haspopup="dialog"]')?.textContent).toContain("Model A");
  persistedModel = null;
});

test("[ADR-0026.D1] a failed send cannot show an error in a newly selected session", async () => {
  sendGate = Promise.withResolvers<never>();
  await mount();
  const input = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Prompt"]');
  expect(input).toBeTruthy();
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Investigate this"); input!.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(container.querySelector('button[aria-label="Send"]'));
  expect(calls).toContain("session_propose_plan");
  await click(container.querySelector('button[title="Session 2"]'));
  await act(async () => { sendGate.reject(new Error("send failed")); await sendGate.promise.catch(() => {}); });
  expect(container.textContent).not.toContain("send failed");
  expect(container.querySelector('button[title="Session 2"]')?.getAttribute("data-active")).toBe("true");
});

test("[ADR-0030.D4] a new session writes no effort when no default is saved", async () => {
  await mount();
  const button = [...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session"));
  await click(button);
  expect(calls).toContain("session_create");
  expect(calls).not.toContain("session_set_effort");
});

test("[ADR-0030.D4] a failed default effort still activates the new session and reports the partial failure", async () => {
  storedEffort = "high"; failEffort = true;
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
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
    expect(requests.find(({ command }) => command === "session_set_effort")?.args).toEqual({ sessionId: 3, effort: "high" });
  } finally { storedEffort = null; }
});

test("[ADR-0038.D3] PICK-11 new sessions honor explicit project worktree settings over global defaults", async () => {
  globalWorktree = true;
  projectDefaults = { harness: null, model: null, effort: null, team: null, worktree: false };
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
    expect(requests.find(({ command }) => command === "session_create")?.args?.optInWorktree).toBe(false);
  } finally { projectDefaults = null; globalWorktree = false; }
});

test("[ADR-0038.D3] PICK-11 a project without settings inherits the global worktree default", async () => {
  globalWorktree = true;
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
    expect(requests.find(({ command }) => command === "session_create")?.args?.optInWorktree).toBe(true);
  } finally { globalWorktree = false; }
});

test("[ADR-0038.D3] PICK-11 a project can enable worktrees when the global default is off", async () => {
  projectDefaults = { harness: null, model: null, effort: null, team: null, worktree: true };
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
    expect(requests.find(({ command }) => command === "session_create")?.args?.optInWorktree).toBe(true);
  } finally { projectDefaults = null; }
});

test("[ADR-0038.D3] all failed default setters are reported without hiding the new session", async () => {
  projectDefaults = { harness: null, model: null, effort: "low", team: "t1", worktree: false };
  storedEffort = "high"; failEffort = true;
  try {
    await mount();
    await click([...container.querySelectorAll("button")].find((element) => element.textContent?.includes("New session")));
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
    const input = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Prompt"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Add integration tests"); input.dispatchEvent(new Event("input", { bubbles: true })); });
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
