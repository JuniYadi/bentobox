import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { DbEvent } from "../../../src-tauri/src/db/api";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | undefined;
let container: HTMLDivElement;
let createRoot: typeof CreateRootType;
let Chat: typeof import("./ChatView").Chat;
let TooltipProvider: typeof import("../../components/ui/tooltip").TooltipProvider;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ TooltipProvider } = await import("../../components/ui/tooltip"));
  ({ Chat } = await import("./ChatView"));
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
const task = { id: "t1", title: "Fix the login bug", team: "", harness: "claude", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };

async function render(events: DbEvent[], stopped: string[] = []) {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} onStop={(id) => stopped.push(id)} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
}

test("[ADR-0083.D2] a message waiting for a harness slot shows the message, the harness usage and Stop instead of Thinking", async () => {
  const stopped: string[] = [];
  await render([
    { id: 1, session_id: 1, task_id: null, kind: "task_waiting", payload: { plan_task_id: "t1", waiting: true, harness: "claude", running: 3, limit: 3, text: "Fix the login bug" }, created_at: "2026-12-10" },
  ], stopped);
  const card = container.querySelector("[data-chat-role='slot-wait']");
  expect(card?.textContent).toContain("Waiting for claude: 3 of 3 running");
  expect(container.textContent).not.toContain("Thinking...");
  const pending = container.querySelector("[data-chat-role='user'][data-pending='true']");
  expect(pending?.textContent).toContain("Fix the login bug");
  const stop = [...card!.querySelectorAll("button")].find((button) => button.textContent === "Stop")!;
  await act(async () => stop.click());
  expect(stopped).toEqual(["t1"]);
});

test("[ADR-0083.D2] the waiting card goes away once the slot is reserved", async () => {
  await render([
    { id: 1, session_id: 1, task_id: null, kind: "task_waiting", payload: { plan_task_id: "t1", waiting: true, harness: "claude", running: 3, limit: 3, text: "Fix the login bug" }, created_at: "2026-12-10" },
    { id: 2, session_id: 1, task_id: null, kind: "task_waiting", payload: { plan_task_id: "t1", waiting: false, harness: "claude" }, created_at: "2026-12-10" },
    { id: 3, session_id: 1, task_id: null, kind: "user_message", payload: { plan_task_id: "t1", text: "Fix the login bug" }, created_at: "2026-12-10" },
  ]);
  expect(container.querySelector("[data-chat-role='slot-wait']")).toBeNull();
  expect(container.querySelectorAll("[data-chat-role='user']").length).toBe(1);
});
