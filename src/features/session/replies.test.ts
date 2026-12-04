import { expect, test } from "bun:test";
import type { DbEvent, JsonValue } from "../../../src-tauri/src/db/api";
import { forkOrigin, lastAgentReply } from "./replies";
import type { PlanTask } from "./types";

const task = (id: string): PlanTask => ({ id, title: id, team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" });
const event = (id: number, kind: string, payload: Record<string, JsonValue>): DbEvent => ({ id, session_id: 1, task_id: null, kind, payload, created_at: "2026-12-04T00:00:00Z" });

/** [ADR-0047.D1] */
test("[ADR-0047.D1] the newest reply of that agent wins and other agents' replies are ignored", () => {
  const own = task("t1");
  const events = [
    event(1, "agent_message", { plan_task_id: "t1", text: "first" }),
    event(2, "agent_message", { plan_task_id: "t2", text: "not mine" }),
    event(3, "agent_message", { plan_task_id: "t1", text: "  " }),
    event(4, "user_message", { plan_task_id: "t1", text: "prompt" }),
    event(5, "agent_message", { plan_task_id: "t1", text: "latest" }),
  ];
  expect(lastAgentReply(events, own)).toBe("latest");
  expect(lastAgentReply(events.filter((item) => item.id !== 5), own)).toBe("first");
  expect(lastAgentReply([], own)).toBeNull();
  expect(lastAgentReply([event(6, "agent_message", { plan_task_id: "t1", text: "   " })], own)).toBeNull();
});

/** [ADR-0047.D2] */
test("[ADR-0047.D2] a fork origin comes from its session_forked event and is absent otherwise", () => {
  const forked = [event(1, "session_forked", { branch: "bentobox/task-1", commit: "abc1234def", source: 2, task: "task-1" })];
  expect(forkOrigin(forked)).toEqual({ branch: "bentobox/task-1", commit: "abc1234def" });
  expect(forkOrigin([event(1, "user_message", { text: "Branch: main @ abc1234\n\nContinue" })])).toBeNull();
  expect(forkOrigin([event(1, "session_forked", { branch: "", commit: "abc" })])).toBeNull();
  expect(forkOrigin([])).toBeNull();
});
