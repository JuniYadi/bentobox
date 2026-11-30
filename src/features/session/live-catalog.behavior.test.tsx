import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { Chat as ChatType } from "./ChatView";
import type { TooltipProvider as TooltipProviderType } from "../../components/ui/tooltip";
import type { DetectedHarness, ModelCatalog } from "../agent/api";
import type { DbEvent } from "../../../src-tauri/src/db/api";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const tauriInvoke = mock(async (_command: string, _args?: unknown): Promise<unknown> => []);
Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke: tauriInvoke } });
// Another test file mocks this module process-wide; keep every other export and bind invoke to this file's mock.
const tauriCore = await import("@tauri-apps/api/core");
mock.module("@tauri-apps/api/core", () => ({ ...tauriCore, invoke: tauriInvoke }));
let createRoot: typeof CreateRootType;
let Chat: typeof ChatType;
let TooltipProvider: typeof TooltipProviderType;
let root: Root | undefined;
let container: HTMLDivElement;
// React DOM must load after registering the test document.
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ Chat } = await import("./ChatView")); ({ TooltipProvider } = await import("../../components/ui/tooltip")); });
afterEach(async () => { if (root) await act(async () => root?.unmount()); root = undefined; container?.remove(); });
afterAll(async () => { await GlobalRegistrator.unregister(); });

test("[ADR-0032.D1] live advertised models override missing, loading, error, and stale probe results", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "a", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [{ id: 1, session_id: 1, task_id: null, kind: "session_models", payload: { plan_task_id: "t1", available: [{ id: "live", name: "Live Model" }], current: "live" }, created_at: "2026-11-28" }];
  const harness: DetectedHarness = { capabilities: { harness_id: "a", display_name: "Alpha", executable: "a", transport: "acp", transport_args: [], binary_version: null, models: null, effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] }, executable_path: "a", runnable: true, launch_note: null };
  const stale: ModelCatalog = { status: "auth_required", note: "Sign in", currentModel: null, models: [], effort: null };
  for (const probe of [undefined, "loading" as const, "error" as const, stale]) {
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => root!.render(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} harnesses={[harness]} selectedHarness="a" modelCatalog={probe} pickerCatalogs={probe === undefined ? {} : { a: probe }} onProbePicker={() => {}} /></TooltipProvider>));
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
    expect(container.querySelector('[aria-label="Models"]')?.textContent).toContain("Live Model");
    await act(async () => root!.unmount()); root = undefined; container.remove();
  }
  const cached: ModelCatalog = { ...stale, status: "ready", note: null, models: [{ id: "old", name: "Old Cached Model" }] };
  const emptyEvents: DbEvent[] = [{ ...events[0], payload: { plan_task_id: "t1", available: [], current: null } }];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(<TooltipProvider><Chat session={session} plan={plan} events={emptyEvents} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} harnesses={[harness]} selectedHarness="a" modelCatalog={cached} pickerCatalogs={{ a: cached }} onProbePicker={() => {}} /></TooltipProvider>));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
  const list = container.querySelector('[aria-label="Models"]')!;
  expect(list.textContent).toContain("Model selection not advertised");
  expect(list.textContent).not.toContain("Old Cached Model");
});

test("[ADR-0032.D1] an explicit null live model does not fall back to a persisted selection", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: "saved-model", effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "a", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const harness: DetectedHarness = { capabilities: { harness_id: "a", display_name: "Alpha", executable: "a", transport: "acp", transport_args: [], binary_version: null, models: null, effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] }, executable_path: "a", runnable: true, launch_note: null };
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const render = async (events: DbEvent[]) => act(async () => root!.render(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} harnesses={[harness]} selectedHarness="a" pickerCatalogs={{}} onProbePicker={() => {}} /></TooltipProvider>));
  await render([]);
  expect(container.querySelector('[aria-haspopup="dialog"]')?.textContent).toContain("saved-model");
  await render([{ id: 1, session_id: 1, task_id: null, kind: "session_models", payload: { plan_task_id: "t1", available: [], current: null }, created_at: "2026-11-28" }]);
  expect(container.querySelector('[aria-haspopup="dialog"]')?.textContent).toContain("Default model");
  await render([{ id: 2, session_id: 1, task_id: null, kind: "session_model_changed", payload: { plan_task_id: "t1", current: null }, created_at: "2026-11-28" }]);
  expect(container.querySelector('[aria-haspopup="dialog"]')?.textContent).toContain("Default model");
});
