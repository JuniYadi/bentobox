import { expect, test } from "bun:test";
import type { DbEvent } from "../../../src-tauri/src/db/api";
import { slotWait, waitReason } from "./timeline";

const task = { id: "t1", title: "Hello", team: "", harness: "claude", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
const waiting = (id: number, payload: Record<string, unknown>): DbEvent => ({ id, session_id: 1, task_id: null, kind: "task_waiting", payload: { plan_task_id: "t1", ...payload } as DbEvent["payload"], created_at: "2026-12-10" });

test("[ADR-0083.D2] a waiting task reports its harness usage and its unsent message", () => {
  const wait = slotWait([waiting(1, { waiting: true, harness: "claude", running: 10, limit: 10, text: "Hello" })], task);
  expect(wait).toEqual({ harness: "claude", running: 10, limit: 10, pendingText: "Hello" });
  expect(waitReason(wait, task)).toBe("Waiting for claude: 10 of 10 running. It starts when a slot frees.");
});

test("[ADR-0083.D2] the latest event wins and a message already in the chat is not repeated", () => {
  expect(slotWait([waiting(1, { waiting: true, text: "Hello" }), waiting(2, { waiting: false })], task)).toBeNull();
  const resumed: DbEvent = { id: 1, session_id: 1, task_id: null, kind: "user_message", payload: { plan_task_id: "t1", text: "continue" }, created_at: "2026-12-10" };
  expect(slotWait([resumed, waiting(2, { waiting: true, harness: "claude", text: "Hello" })], task)?.pendingText).toBeNull();
});

test("[ADR-0083.D2] a queued task with no slot wait still says why it waits; a finished task says nothing", () => {
  expect(waitReason(null, { ...task, status: "queued" })).toBe("Waiting for earlier tasks to finish.");
  expect(slotWait([waiting(1, { waiting: true })], { ...task, status: "review" })).toBeNull();
  expect(waitReason(null, task)).toBeNull();
});
