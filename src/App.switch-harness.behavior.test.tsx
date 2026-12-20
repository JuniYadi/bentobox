import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type AppType from "./App";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const project = { id: 1, name: "Project", rootPath: "/repo", isGit: true, createdAt: "2026-12-09" };
const summary = { id: 1, title: "Session 1", phase: "Review", lastActivityAt: "2026-12-09", state: "active", taskStatuses: ["review"] };
const makeHarness = (id: string, name: string) => ({
  runnable: true,
  executable_path: `/${id}`,
  launch_note: null,
  capabilities: { harness_id: id, display_name: name, transport: "acp", transport_args: [], executable: id, binary_version: "1", models: null, effort_levels: null, features: {}, known_limitations: [] },
});
const agyModels = [{ id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }];
const codexModels = [{ id: "gpt-5.3-codex", name: "GPT-5.3 Codex" }];
const initialTask = { id: "t1", title: "Work", team: "", harness: "agy", model: "gemini-4-hydrogen", effort: "medium", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "review" };
const initialPlan = { session_id: 1, revision: 1, phase: "Review", approved: true, estimated_tokens: null, tasks_started: true, tasks: [initialTask] };
const events = [{ id: 1, session_id: 1, task_id: null, kind: "session_models", payload: { plan_task_id: "t1", available: agyModels, current: "gemini-4-hydrogen" }, created_at: "2026-12-09" }];

let currentPlan = initialPlan;
let currentSession = { id: 1, title: "Session 1", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, harness: "agy" as string | null, model: "gemini-4-hydrogen" as string | null, effort: "medium" as string | null, team: null, subAgents: [] };
const calls: { command: string; args?: Record<string, unknown> }[] = [];

Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
Object.defineProperty(window, "__TAURI_INTERNALS__", {
  configurable: true,
  value: {
    transformCallback: () => 1,
    invoke: async (command: string, args?: Record<string, unknown>) => {
      calls.push({ command, args });
      switch (command) {
        case "project_tree": return [{ project, sessions: [summary] }];
        case "project_unassigned_sessions": case "teams_list": case "favorites_list": case "harness_settings_list": return [];
        case "session_list": return [currentSession];
        case "session_get_plan": return currentPlan;
        case "db_events": return events;
        case "list_detected_harnesses": return [makeHarness("agy", "Antigravity"), makeHarness("codex", "OpenAI Codex")];
        case "agent_list_models":
          return args?.harness === "codex"
            ? { status: "ready", note: null, currentModel: "gpt-5.3-codex", models: codexModels, effort: null }
            : { status: "ready", note: null, currentModel: "gemini-4-hydrogen", models: agyModels, effort: null };
        case "session_set_harness":
          currentSession = { ...currentSession, harness: (args?.harness as string | null) ?? null };
          return null;
        case "session_set_model":
          currentSession = { ...currentSession, model: (args?.model as string | null) ?? null };
          return null;
        case "session_set_effort":
          currentSession = { ...currentSession, effort: (args?.effort as string | null) ?? null };
          return null;
        case "session_cancel_plan":
          currentPlan = { ...currentPlan, phase: "Cancelled", approved: false, tasks: currentPlan.tasks.map((t) => ({ ...t, status: "cancelled" })) };
          return currentPlan;
        case "session_propose_plan":
          currentPlan = { session_id: 1, revision: currentPlan.revision + 1, phase: "Plan", approved: false, estimated_tokens: null, tasks_started: false, tasks: args?.tasks as typeof currentPlan.tasks };
          return currentPlan;
        case "session_approve_plan":
          currentPlan = { ...currentPlan, phase: "Approve", approved: true };
          return currentPlan;
        case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
        case "plugin:event|listen": return 1;
        default: return null;
      }
    },
  },
});

let root: Root | undefined;
let container: HTMLDivElement;
let createRoot: typeof CreateRootType;
let App: typeof AppType;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ default: App } = await import("./App"));
});
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
});
afterAll(async () => {
  await GlobalRegistrator.unregister();
});

test("[ADR-0018.D1] switching harness from a review task updates the picker model and starts a new run on send", async () => {
  calls.length = 0;
  currentPlan = initialPlan;
  currentSession = { id: 1, title: "Session 1", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, harness: "agy", model: "gemini-4-hydrogen", effort: "medium", team: null, subAgents: [] };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(<App />));

  const trigger = () => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
  expect(trigger().textContent).toContain("Gemini 4 Hydrogen");

  await act(async () => trigger().click());
  const codexNav = [...container.querySelectorAll<HTMLButtonElement>('nav[data-slot="model-selector-harnesses"] button')].find((button) => button.textContent?.includes("OpenAI Codex"))!;
  await act(async () => codexNav.click());
  const codexModel = [...container.querySelectorAll<HTMLElement>('[role="option"]')].find((row) => row.textContent?.includes("GPT-5.3 Codex"))!;
  await act(async () => codexModel.click());

  expect(trigger().textContent).toContain("OpenAI Codex");
  expect(trigger().textContent).toContain("GPT-5.3 Codex");
  expect(trigger().textContent).not.toContain("Gemini 4 Hydrogen");
  expect(calls.some((call) => call.command === "runner_set_model")).toBe(false);

  const editor = container.querySelector<HTMLElement>('[data-feature="PROMPT-EDITOR"] .cm-content')!;
  await act(async () => {
    editor.textContent = "continue";
    editor.dispatchEvent(new InputEvent("input", { bubbles: true }));
  });
  await act(async () => {
    container.querySelector<HTMLFormElement>("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

  expect(calls.some((call) => call.command === "runner_send")).toBe(false);
  expect(calls.some((call) => call.command === "session_cancel_plan")).toBe(true);
  const propose = calls.find((call) => call.command === "session_propose_plan");
  expect(propose).toBeDefined();
  expect((propose!.args?.tasks as { harness: string; model: string | null }[])[0]).toMatchObject({ harness: "codex", model: "gpt-5.3-codex" });
  expect(calls.some((call) => call.command === "runner_start")).toBe(true);
});

test("[ADR-0018.D1] switching harness from a running task cancels the old plan and starts a new run on send", async () => {
  calls.length = 0;
  currentPlan = { ...initialPlan, phase: "Build", tasks: [{ ...initialTask, status: "running" }] };
  currentSession = { id: 1, title: "Session 1", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, harness: "agy", model: "gemini-4-hydrogen", effort: "medium", team: null, subAgents: [] };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(<App />));

  const trigger = () => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
  expect(trigger().textContent).toContain("Gemini 4 Hydrogen");

  await act(async () => trigger().click());
  const codexNav = [...container.querySelectorAll<HTMLButtonElement>('nav[data-slot="model-selector-harnesses"] button')].find((button) => button.textContent?.includes("OpenAI Codex"))!;
  await act(async () => codexNav.click());
  const codexModel = [...container.querySelectorAll<HTMLElement>('[role="option"]')].find((row) => row.textContent?.includes("GPT-5.3 Codex"))!;
  await act(async () => codexModel.click());

  expect(trigger().textContent).toContain("OpenAI Codex");
  expect(trigger().textContent).toContain("GPT-5.3 Codex");
  expect(trigger().textContent).not.toContain("Gemini 4 Hydrogen");
  expect(calls.some((call) => call.command === "runner_set_model")).toBe(false);

  const editor = container.querySelector<HTMLElement>('[data-feature="PROMPT-EDITOR"] .cm-content')!;
  await act(async () => {
    editor.textContent = "continue on codex";
    editor.dispatchEvent(new InputEvent("input", { bubbles: true }));
  });
  await act(async () => {
    container.querySelector<HTMLFormElement>("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

  expect(calls.some((call) => call.command === "runner_send")).toBe(false);
  expect(calls.some((call) => call.command === "session_cancel_plan")).toBe(true);
  const propose = calls.find((call) => call.command === "session_propose_plan");
  expect(propose).toBeDefined();
  expect((propose!.args?.tasks as { harness: string; model: string | null }[])[0]).toMatchObject({ harness: "codex", model: "gpt-5.3-codex" });
  expect(calls.some((call) => call.command === "runner_start")).toBe(true);
});
