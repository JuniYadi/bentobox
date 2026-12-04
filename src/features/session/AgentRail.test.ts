import { expect, test } from "bun:test";
import { activeAgents } from "./AgentRail";
import type { PlanTask } from "./types";

const task = (id: string, status: PlanTask["status"]): PlanTask => ({ id, title: id, team: "", harness: "claude", worktree: false, files: [], dependencies: [], estimated_tokens: null, status });

/** [ADR-0046.D1] */
test("[ADR-0046.D1] only running and queued agents are listed, and none before the plan starts", () => {
  const tasks = [task("a", "running"), task("b", "queued"), task("c", "completed"), task("d", "failed"), task("e", "cancelled"), task("f", "review")];
  expect(activeAgents(tasks, true).map((item) => item.id)).toEqual(["a", "b"]);
  expect(activeAgents(tasks, false)).toEqual([]);
  expect(activeAgents(undefined, true)).toEqual([]);
});
