import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { TeamStep } from "../teams/api";

/** @adr ADR-0017.D3 */
export interface TeamStepRuntimeStatus {
  stepIndex: number;
  step: TeamStep;
  reason: string | null;
}

/** @adr ADR-0017.D3 */
export interface RunningTeamStatus {
  sessionId: number;
  taskId: string;
  teamId: string;
  teamName: string;
  active: TeamStepRuntimeStatus | null;
  skipped: TeamStepRuntimeStatus[];
}

/** @adr ADR-0017.D3 */
export interface TeamRuntimeSnapshot {
  tasks: RunningTeamStatus[];
  orchestrating: boolean;
  unattributedTasks: boolean;
}

/** @adr ADR-0017.D3 */
export function runnerRunningTeamStatus(): Promise<TeamRuntimeSnapshot> {
  return invoke("runner_running_team_status");
}

/** @adr ADR-0017.D3 */
export function runnerStart(sessionId: number): Promise<string[]> {
  return invoke("runner_start", { sessionId });
}
const stopping = new Map<string, Promise<void>>();

/** @adr ADR-0017.D3 */
export function runnerStop(sessionId: number, taskId: string): Promise<void> {
  const key = `${sessionId}:${taskId}`;
  const pending = stopping.get(key);
  if (pending) return pending;
  const request = invoke<void>("runner_stop", { sessionId, taskId }).finally(() => stopping.delete(key));
  stopping.set(key, request);
  return request;
}

/** @adr ADR-0037.D6 */
export function notifyRunnableCommand(sessionId: number, title: string, command: string, onlyWhenUnfocused: boolean): Promise<void> {
  return invoke<void>("notify_runnable_command", { sessionId, title, command, onlyWhenUnfocused }).catch(() => {});
}

/** @adr ADR-0079.D3 */
export type PermissionDecision = "allow" | "deny" | "allow_always" | "allow_always_project" | "allow_always_user";

/** @adr ADR-0018.D3 */
/** @adr ADR-0079.D3 */
export function runnerRespondPermission(sessionId: number, taskId: string, requestId: string, decision: PermissionDecision): Promise<void> {
  return invoke("runner_respond_permission", { sessionId, taskId, requestId, decision });
}

/** @adr ADR-0018.D2 */
export function runnerSend(sessionId: number, taskId: string, text: string): Promise<void> {
  return invoke("runner_send", { sessionId, taskId, text });
}
/** Records the targets named in a routed message so the main agent may start them. @adr ADR-0012.D9 */
export function runnerAllowSubagentTargets(sessionId: number, targets: string[], request: string | null): Promise<void> {
  return invoke("runner_allow_subagent_targets", { sessionId, targets, request });
}
/** @adr ADR-0027.D3 */
export function runnerRetry(sessionId: number, taskId: string): Promise<void> {
  return invoke("runner_retry", { sessionId, taskId });
}


/** @adr ADR-0018.D3 */
export function runnerSetMode(sessionId: number, taskId: string, modeId: string): Promise<void> {
  return invoke("runner_set_mode", { sessionId, taskId, modeId });
}

/** @adr ADR-0021.D2 */
export function runnerSetModel(sessionId: number, taskId: string, modelId: string): Promise<void> {
  return invoke("runner_set_model", { sessionId, taskId, modelId });
}

/** @adr ADR-0032.D2 */
export function runnerResetModel(sessionId: number, taskId: string): Promise<void> {
  return invoke("runner_reset_model", { sessionId, taskId });
}

/** @adr ADR-0022.D1 */
export function runnerSetEffort(sessionId: number, taskId: string, effortId: string | null): Promise<void> {
  return invoke("runner_set_effort", { sessionId, taskId, effortId });
}

/** @adr ADR-0018.D5 */
export function onSessionTitle(handler: (event: { sessionId: number; title: string }) => void): Promise<() => void> {
  return listen<{ sessionId: number; title: string }>("session:title", (event) => handler(event.payload));
}

/** @adr ADR-0017.D3 */
export function onRunnerEvent(handler: (event: { sessionId: number; eventId: number }) => void): Promise<() => void> {
  return listen<{ sessionId: number; eventId: number }>("runner:event", (event) => handler(event.payload));
}

/** @adr ADR-0017.D3 */
export interface StreamChunkNotice {
  sessionId: number;
  taskId: string;
  kind: string;
  text: string;
  parentToolCallId?: string;
  flushed: boolean;
  eventId?: number;
}

/** @adr ADR-0017.D3 */
export function onRunnerStream(handler: (event: StreamChunkNotice) => void): Promise<() => void> {
  return listen<StreamChunkNotice>("runner:stream", (event) => handler(event.payload));
}
