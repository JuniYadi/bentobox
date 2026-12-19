import { invoke } from "@tauri-apps/api/core";
import { Plan, PlanTask } from "./types";
import { runnerStart } from "../runner/api";
import type { Handoff } from "../handoff/api";

/** @adr ADR-0010.D1 */
export function proposePlan(sessionId: number, tasks: PlanTask[]): Promise<Plan> {
  return invoke("session_propose_plan", { sessionId, tasks });
}

/** @adr ADR-0012.D3 */
export function spawnSubAgent(sessionId: number, task: PlanTask): Promise<Plan> {
  return invoke("session_spawn_subagent", { sessionId, task });
}

/** @adr ADR-0018.D1 */
export async function startDirectRun(sessionId: number, tasks: PlanTask[]): Promise<Plan> {
  const proposed = await proposePlan(sessionId, tasks);
  const approved = await approvePlan(sessionId, proposed.revision);
  await runnerStart(sessionId);
  return approved;
}

/** @adr ADR-0010.D1 */
export function revisePlan(sessionId: number, tasks: PlanTask[], feedback: string | null, expectedRevision: number): Promise<Plan> {
  return invoke("session_revise_plan", { sessionId, tasks, feedback, expectedRevision });
}

/** @adr ADR-0028.D2 */
export function planGoal(sessionId: number, goal: string): Promise<Plan> {
  return invoke("session_plan_goal", { sessionId, goal });
}

/** @adr ADR-0038.D5 */
export function handoffPreview(sourceSessionId: number, taskId: string, handoff: Handoff): Promise<string> {
  return invoke("handoff_preview", { sourceSessionId, taskId, handoff });
}

/** @adr ADR-0038.D5 */
export function handoffDispatch(sourceSessionId: number, taskId: string, targetSessionId: number | null, harness: string, model: string | null, handoff: Handoff): Promise<{ session_id: number; task_id: string }> {
  return invoke("handoff_dispatch", { sourceSessionId, taskId, targetSessionId, harness, model, handoff });
}

/** @adr ADR-0010.D1 */
export function approvePlan(sessionId: number, expectedRevision: number): Promise<Plan> {
  return invoke("session_approve_plan", { sessionId, expectedRevision });
}

/** @adr ADR-0010.D1 */
export function rejectPlan(sessionId: number): Promise<Plan> {
  return invoke("session_reject_plan", { sessionId });
}

/** @adr ADR-0010.D1 */
export function transitionPlanTask(sessionId: number, taskId: string, next: string): Promise<Plan> {
  return invoke("session_task_transition", { sessionId, taskId, next });
}

/** @adr ADR-0010.D1 */
export function getPlan(sessionId: number): Promise<Plan | null> {
  return invoke("session_get_plan", { sessionId });
}

/** @adr ADR-0010.D1 */
export function cancelPlan(sessionId: number): Promise<Plan> {
  return invoke("session_cancel_plan", { sessionId });
}

/** @adr ADR-0010.D1 */
export function acceptPlan(sessionId: number): Promise<Plan> {
  return invoke("session_accept_plan", { sessionId });
}

/** @adr ADR-0010.D1 */
export interface SessionSummary {
  id: number;
  title: string;
  workspacePath: string;
  optInWorktree: boolean;
  conciseReplies: boolean;
  model: string | null;
  effort: string | null;
  team: string | null;
  harness: string | null;
  createdAt: string;
}

/** @adr ADR-0010.D1 */
export function createSession(title: string, projectId: number, optInWorktree: boolean, workspacePath?: string): Promise<SessionSummary> {
  return invoke("session_create", { title, projectId, workspacePath: workspacePath ?? null, optInWorktree });
}

/** @adr ADR-0010.D1 */
export function listSessions(): Promise<SessionSummary[]> {
  return invoke("session_list");
}

/** @adr ADR-0037.D6 */
export function sessionRename(sessionId: number, title: string): Promise<void> {
  return invoke("session_rename", { sessionId, title });
}

/** @adr ADR-0037.D6 */
export function sessionArchive(sessionId: number, archived: boolean): Promise<void> {
  return invoke("session_archive", { sessionId, archived });
}

/** @adr ADR-0081.D1 */
export function sessionSetSticky(sessionId: number, sticky: boolean): Promise<void> {
  return invoke("session_set_sticky", { sessionId, sticky });
}

/** @adr ADR-0037.D6 */
export function sessionDelete(sessionId: number): Promise<void> {
  return invoke("session_delete", { sessionId });
}

/** @adr ADR-0010.D1 */
/** @adr ADR-0032.D4 */
export function setSessionWorktree(id: number, enabled: boolean): Promise<SessionSummary> {
  return invoke("session_set_worktree", { id, enabled });
}

/** @adr ADR-0020.D2 */
/** @adr ADR-0032.D4 */
export function sessionSetConcise(sessionId: number, enabled: boolean): Promise<void> {
  return invoke("session_set_concise", { sessionId, enabled });
}

/** @adr ADR-0021.D2 */
export function sessionSetModel(sessionId: number, modelId: string | null): Promise<void> {
  return invoke("session_set_model", { sessionId, modelId });
}

/** @adr ADR-0022.D1 */
export function sessionSetEffort(sessionId: number, effort: string | null): Promise<void> {
  return invoke("session_set_effort", { sessionId, effort });
}

/** @adr ADR-0012.D1 */
export function sessionSetTeam(sessionId: number, teamId: string | null): Promise<void> {
  return invoke("session_set_team", { sessionId, teamId });
}

/** @adr ADR-0038.D3 */
export function sessionSetHarness(sessionId: number, harness: string | null): Promise<void> {
  return invoke("session_set_harness", { sessionId, harness });
}

/** Filesystem facts for one picked attachment path. @adr ADR-0048.D1 */
export interface AttachmentStat {
  path: string;
  size: number | null;
  file: boolean;
}

/** Size and file kind for each picked path, reported by the backend. @adr ADR-0048.D1 */
export function attachmentStats(paths: string[]): Promise<AttachmentStat[]> {
  return invoke("attachment_stats", { paths });
}

/** @adr ADR-0047.D2 */
export interface ForkedSession {
  session_id: number;
  task_id: string;
  branch: string;
  commit: string;
  uncommitted: boolean;
}

/** Starts a new session whose first task branches from the tip of the source agent's branch. @adr ADR-0047.D2 */
export function forkFromBranch(sourceSessionId: number, taskId: string, prompt: string): Promise<ForkedSession> {
  return invoke("session_fork_from_branch", { sourceSessionId, taskId, prompt });
}
