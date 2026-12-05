import { expect, test } from "bun:test";
import type { DbEvent } from "../../../src-tauri/src/db/api";
import { changedFiles, changeTotals, formatLines } from "./changes";
import { recentAgents } from "./AgentRail";
import type { PlanTask } from "./types";

const event = (id: number, payload: Record<string, unknown>, kind = "file_changed") => ({ id, kind, payload, created_at: "2026-12-05T00:00:00Z" }) as unknown as DbEvent;
const task = (id: string, status: PlanTask["status"]): PlanTask => ({ id, title: id, team: "", harness: "claude", worktree: false, files: [], dependencies: [], estimated_tokens: null, status });

test("[ADR-0053.D2] changed files sum per path, newest first, and stay inside the turn", () => {
  const files = changedFiles([
    event(1, { path: "old.ts", additions: 9, deletions: 9, diff: "x" }),
    event(3, { path: "a.ts", additions: 2, deletions: 1, diff: "d1" }),
    event(4, { path: "b.ts", additions: 1, deletions: 0 }),
    event(5, { path: "a.ts", additions: 3, deletions: 0, diff: "d2" }),
    event(6, { path: "later.ts", additions: 1, deletions: 1, diff: "y" }),
    event(7, { text: "ignored" }, "agent_message"),
  ], 2, 6);
  expect(files.map((file) => file.path)).toEqual(["a.ts", "b.ts"]);
  expect(files[0]).toMatchObject({ additions: 5, deletions: 1, diff: "d1\nd2" });
  expect(files[1].diffUnavailable).toBe(true);
  expect(formatLines(changeTotals(files).additions, changeTotals(files).deletions)).toBe("+6 −1");
});

test("[ADR-0053.D2] an uncounted file makes the total unknown instead of wrong", () => {
  const files = changedFiles([event(1, { path: "a.ts", additions: null, deletions: null, diff: "" }), event(2, { path: "b.ts", additions: 1, deletions: 1, diff: "" })]);
  expect(formatLines(changeTotals(files).additions, changeTotals(files).deletions)).toBe("");
});

test("[ADR-0053.D2] a stopped or finished agent stays as a recent card until dismissed", () => {
  const tasks = [task("a", "cancelled"), task("b", "running"), task("c", "completed"), task("d", "failed")];
  expect(recentAgents(tasks, new Set(["a", "b", "d"]), new Set(["d"])).map((item) => item.id)).toEqual(["a"]);
  expect(recentAgents(tasks, new Set(), new Set())).toEqual([]);
});
