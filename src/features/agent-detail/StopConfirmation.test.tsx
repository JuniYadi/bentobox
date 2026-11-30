import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, mock, test } from "bun:test";
import { act } from "react";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0037.D2] stopping an agent requires confirmation and cancel does not stop it", async () => {
  const response = Promise.withResolvers<void>();
  const invoke = mock(() => response.promise);
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke } });
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { AgentDetailView } = await import("./AgentDetailView");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  await act(async () => root.render(<AgentDetailView session={session} plan={plan} task={task} events={[]} onBack={() => {}} />));
  const stop = container.querySelector<HTMLButtonElement>('button[aria-label="Stop"]')!;
  await act(async () => stop.click());
  expect(invoke).toHaveBeenCalledTimes(0);
  const cancel = [...document.querySelectorAll("button")].find((button) => button.textContent === "Cancel")!;
  await act(async () => cancel.click());
  expect(invoke).toHaveBeenCalledTimes(0);
  await act(async () => stop.click());
  await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(0);
  await act(async () => stop.click());
  const confirm = [...document.querySelectorAll("button")].find((button) => button.textContent === "Stop agent")!;
  await act(async () => { confirm.click(); confirm.click(); });
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(confirm.disabled).toBe(true);
  expect(stop.disabled).toBe(true);
  await act(async () => { response.resolve(); await response.promise; });
  await act(async () => root.unmount());
  container.remove();
});
