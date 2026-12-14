import type { DetectedHarness, ModelCatalog, ModelOption } from "../agent/api";
import type { InlineRoute } from "../routing/parser";
import type { DbEvent } from "../../../src-tauri/src/db/api";
import type { Team } from "../teams/api";
import type { Plan, PlanTask } from "./types";

/** @adr ADR-0017.D4 */
export interface SendStateInput {
  text: string;
  harness: string | null;
  plan: Plan | null;
}

/** @adr ADR-0017.D4 */
export interface SendStateResult {
  enabled: boolean;
  reason: string | null;
}

/** @adr ADR-0017.D4 */
export interface ComposerHarnessOption {
  harnessId: string;
  displayName: string;
  runnable: boolean;
  disabledReason: string | null;
  launchNote: string | null;
  harness: DetectedHarness;
}

/** @adr ADR-0017.D4 */
export function buildOneTaskPlan(text: string, harnessId: string, worktree: boolean, uniqueSuffix: string, model?: string | null, options?: { team?: string; pinned?: boolean; effort?: string | null }): PlanTask[] {
  return [
    {
      id: `task-${uniqueSuffix}`,
      title: text,
      team: options?.team ?? "",
      ...(options?.pinned ? { pinned: true } : {}),
      harness: harnessId,
      ...(model !== undefined ? { model } : {}),
      ...(options?.effort !== undefined ? { effort: options.effort } : {}),
      worktree,
      files: [],
      dependencies: [],
      estimated_tokens: null,
      status: "queued",
    },
  ];
}

/** @adr ADR-0012.D3 */
export function isSubAgent(task: PlanTask): boolean {
  return task.id.startsWith("sub-");
}

/** @adr ADR-0012.D3 */
export function primaryTasks(plan: Plan | null | undefined): PlanTask[] {
  return plan?.tasks.filter((task) => !isSubAgent(task)) ?? [];
}

/** @adr ADR-0044.D1 */
export function runningSubAgents(plan: Plan | null | undefined): PlanTask[] {
  return plan?.tasks.filter((task) => isSubAgent(task) && (task.status === "running" || task.status === "queued")) ?? [];
}

const MAX_DERIVED_SUBAGENT_TITLE_CHARS = 60;

/** @adr ADR-0089.D1 */
export function summarizeSubAgentTitle(text: string, maxChars = MAX_DERIVED_SUBAGENT_TITLE_CHARS): string {
  const firstLine = text.split(/\r?\n/).map((line) => line.trim()).find((line) => line.length > 0) ?? "";
  const collapsed = firstLine.replace(/\s+/g, " ").trim();
  const chars = Array.from(collapsed);
  if (chars.length <= maxChars) return collapsed;
  const limit = Math.max(1, maxChars - 1);
  const prefix = chars.slice(0, limit).join("");
  const lastSpace = prefix.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(limit / 2) ? prefix.slice(0, lastSpace) : prefix;
  return `${cut.trimEnd()}…`;
}

/** @adr ADR-0012.D3 */
export function buildSubAgentTask(text: string, harnessId: string, worktree: boolean, uniqueSuffix: string, model?: string | null, effort?: string | null): PlanTask {
  return { id: `sub-${uniqueSuffix}`, title: summarizeSubAgentTitle(text), team: "", pinned: true, prompt: text, harness: harnessId, ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}), worktree, files: [], dependencies: [], estimated_tokens: null, status: "queued" };
}

/** @adr ADR-0012.D1 */
export function unavailableRouteDecision(harness: string, runnable: boolean, action: "ask" | "fallback"): { useFallback: boolean; error: string | null } {
  if (runnable) return { useFallback: false, error: null };
  if (action === "fallback") return { useFallback: true, error: null };
  return { useFallback: false, error: `${harness} is unavailable. Remove the route to send with the session team or selected harness.` };
}

/** @adr ADR-0022.D2 */
export function validateHarnessRoute(route: Extract<InlineRoute, { kind: "harness" }>, catalog: ModelCatalog | "loading" | "error" | undefined): string | null {
  if (!catalog || catalog === "loading") return `Model catalog for ${route.harness} is still loading.`;
  if (catalog === "error" || catalog.status !== "ready") return `Model catalog for ${route.harness} is unavailable.`;
  if (!catalog.models.some((model) => model.id === route.model)) return `Model ${route.model} is not advertised by ${route.harness}.`;
  if (route.effort !== null && (!catalog.effort || (catalog.effort.kind === "boolean" ? route.effort !== "true" && route.effort !== "false" : !catalog.effort.options.some((option) => option.id === route.effort)))) return `Effort ${route.effort} is not advertised by ${route.harness}.`;
  return null;
}

/** @adr ADR-0012.D4 */
export interface ResolvedSendRoute { error: null; harness: string; model: string | null; team: string; pinned: boolean }

/** @adr ADR-0012.D1 */
export function resolveSendRoute(input: { route: InlineRoute | null; selectedHarness: string | null; sessionTeam: string | null; sessionModel: string | null; teams: Team[]; runnableHarnesses: string[]; unavailableAction: "ask" | "fallback" }):
  | { error: string; harness?: never; model?: never; team?: never; pinned?: never }
  | ResolvedSendRoute {
  if (input.route?.kind === "team") {
    const name = input.route.name;
    const team = input.teams.find((item) => item.name === name);
    if (!team?.steps[0]) return { error: "The selected team has no steps." };
    return { error: null, harness: team.steps[0].harness, model: team.steps[0].model, team: team.id, pinned: false };
  }
  if (input.route?.kind === "harness") {
    const route = input.route;
    const decision = unavailableRouteDecision(route.harness, input.runnableHarnesses.includes(route.harness), input.unavailableAction);
    if (decision.error) return { error: decision.error };
    if (!decision.useFallback) return { error: null, harness: route.harness, model: route.model, team: "", pinned: true };
  }
  if (input.sessionTeam) {
    const first = input.teams.find((item) => item.id === input.sessionTeam)?.steps[0];
    if (!first) return { error: "The session team is unavailable. Select a team or choose No team." };
    return { error: null, harness: first.harness, model: first.model, team: input.sessionTeam, pinned: false };
  }
  if (!input.selectedHarness) return { error: "Select a harness or session team for fallback." };
  return { error: null, harness: input.selectedHarness, model: input.sessionModel, team: "", pinned: false };
}

/** Returns the goal of a `/plan <goal>` prompt (empty when no goal follows), or null for any other prompt.
 * @adr ADR-0040.D2 */
export function parsePlanCommand(text: string): string | null {
  const trimmed = text.trim();
  return /^\/plan(?:\s|$)/.test(trimmed) ? trimmed.slice(5).trim() : null;
}

/** A direct one-task run is settled when its primary task ended and no sub-agent is still working. A sub-agent parked in `review` is idle, so it does not keep the plan in progress; the next message or `/plan` replaces it.
 * @adr ADR-0040.D2 */
export function settledDirectRun(plan: Plan | null | undefined): boolean {
  const tasks = primaryTasks(plan);
  const task = tasks.length === 1 ? tasks[0] : null;
  const ended = (status: string) => status === "completed" || status === "failed" || status === "cancelled";
  return (plan?.phase === "Review" || plan?.phase === "Build") && task !== null && ended(task.status) && plan.tasks.every((item) => isSubAgent(item) ? ended(item.status) || item.status === "review" : ended(item.status));
}

/** An approved plan whose only unfinished tasks are still waiting in "queued": nothing runs, so it must not trap the user.
 * @adr ADR-0056.D3 */
export function queuedOnlyPlan(plan: Plan | null | undefined): boolean {
  if (!plan?.approved || !(plan.phase === "Approve" || plan.phase === "Build")) return false;
  const live = plan.tasks.filter((task) => task.status !== "completed" && task.status !== "failed" && task.status !== "cancelled");
  return live.length > 0 && live.every((task) => task.status === "queued");
}

/** @adr ADR-0018.D1 */
export function sendState({ text, harness, plan }: SendStateInput): SendStateResult {
  const inProgressPhases: Plan["phase"][] = ["Plan", "Approve", "Build", "Review"];
  const tasks = primaryTasks(plan);
  const task = tasks.length === 1 ? tasks[0] : null;
  const routedSubAgent = !!task && !!plan?.approved && (plan.phase === "Approve" || plan.phase === "Build" || plan.phase === "Review") && /(?:^|[\s(])@(?:team:[^\s]+|[^\s/]+\/[^\s]+)/.test(text);
  if (plan && inProgressPhases.includes(plan.phase) && !settledDirectRun(plan) && !queuedOnlyPlan(plan) && !routedSubAgent && !(task && (task.status === "running" || task.status === "review"))) {
    return { enabled: false, reason: `Plan in progress (${plan.phase}). Complete or cancel it before starting a new goal.` };
  }
  if (!harness) {
    return {
      enabled: false,
      reason: "Select an ACP harness to run this goal.",
    };
  }
  if (!text.trim()) {
    return {
      enabled: false,
      reason: "Describe a goal for the agent.",
    };
  }
  return {
    enabled: true,
    reason: null,
  };
}

/** @adr ADR-0017.D4 */
export function getComposerHarnessOptions(harnesses: DetectedHarness[]): ComposerHarnessOption[] {
  return harnesses.map((h) => {
    const acp = h.capabilities.transport.toLowerCase() === "acp";
    return {
      harnessId: h.capabilities.harness_id,
      displayName: h.capabilities.display_name,
      runnable: acp && h.runnable,
      disabledReason: !acp ? "offline" : h.runnable ? null : (h.launch_note || "offline"),
      launchNote: h.launch_note,
      harness: h,
    };
  });
}

/** @adr ADR-0021.D2 */
export type ModelPickerStatus = "loading" | "ready" | "unadvertised" | "auth_required" | "unavailable" | "timeout" | "error";

/** @adr ADR-0021.D2 */
export interface ModelPickerState {
  status: ModelPickerStatus;
  message: string | null;
  models: ModelOption[];
  retry: boolean;
  note: string | null;
}

/** @adr ADR-0021.D2 */
export function modelPickerState(
  value: ModelCatalog | "loading" | "error" | undefined | null
): ModelPickerState {
  if (value === undefined || value === null || value === "loading") {
    return { status: "loading", message: "Loading models…", models: [], retry: false, note: null };
  }
  if (value === "error") {
    return { status: "error", message: "Could not load models", models: [], retry: true, note: null };
  }
  if (value.status === "auth_required") {
    return { status: "auth_required", message: "Sign in to list models", models: [], retry: false, note: value.note ?? null };
  }
  if (value.status === "timeout" || value.status === "unavailable") {
    return { status: value.status, message: "Could not load models", models: [], retry: true, note: value.note ?? null };
  }
  if (value.status === "unadvertised" || value.models.length === 0) {
    return { status: "unadvertised", message: "Model selection not advertised by this agent", models: [], retry: false, note: value.note ?? null };
  }
  return { status: "ready", message: null, models: value.models, retry: false, note: value.note ?? null };
}


/** @adr ADR-0021.D2 */
export function getModelDisplayName(modelId: string | null | undefined, models: ModelOption[]): string {
  if (!modelId) return "Default model";
  const found = models.find((m) => m.id === modelId);
  return found ? found.name : modelId;
}


/** @adr ADR-0020.D2 */
export interface ToggleSessionConciseState<S extends { id: number; conciseReplies: boolean } = { id: number; conciseReplies: boolean }> {
  sessions: S[];
  error: string | null;
}

/** @adr ADR-0020.D2 */
export async function toggleSessionConcise<S extends { id: number; conciseReplies: boolean }>(
  sessionId: number,
  mutateState: (updater: (prev: ToggleSessionConciseState<S>) => ToggleSessionConciseState<S>) => void,
  invokeApi: (sessionId: number, enabled: boolean) => Promise<void>
): Promise<boolean> {
  let previousValue = false;
  let nextValue = true;

  mutateState((prev) => {
    const currentSession = prev.sessions.find((s) => s.id === sessionId);
    previousValue = currentSession?.conciseReplies ?? false;
    nextValue = !previousValue;
    return {
      ...prev,
      sessions: prev.sessions.map((s) => (s.id === sessionId ? { ...s, conciseReplies: nextValue } : s)),
      error: null,
    };
  });

  try {
    await invokeApi(sessionId, nextValue);
    return true;
  } catch (reason) {
    mutateState((prev) => {
      const currentSession = prev.sessions.find((s) => s.id === sessionId);
      // Only roll back if the session still holds the attempted value from this toggle
      if (currentSession && currentSession.conciseReplies === nextValue) {
        return {
          ...prev,
          sessions: prev.sessions.map((s) => (s.id === sessionId ? { ...s, conciseReplies: previousValue } : s)),
          error: `Could not update concise setting: ${String(reason)}`,
        };
      }
      return {
        ...prev,
        error: `Could not update concise setting: ${String(reason)}`,
      };
    });
    return false;
  }
}

/** The target text the main agent passes to spawn_subagent: `harness/model[:effort]` or `team:name`.
 * @adr ADR-0012.D9 */
export function routeTarget(route: InlineRoute): string {
  return route.kind === "team" ? `team:${route.name}` : `${route.harness}/${route.model}${route.effort ? `:${route.effort}` : ""}`;
}

/** The fixed note added after the user's text so the main agent starts the sub-agents itself.
 * @adr ADR-0012.D9 */
export function routingNote(routes: InlineRoute[]): string {
  const targets = routes.map((route) => `\`${routeTarget(route)}\``).join(", ");
  return `\n\n[BentoBox routing note] The user tagged ${targets} for this task. Do not forward the raw message directly. First, gather any needed context/data, summarize what is relevant, and craft a clear, focused prompt for each target. Then assign the task with \`spawn_subagent\` and monitor it via \`subagent_status\` and \`read_subagent\`, steering it if it drifts. If a sub-agent fails, hits a limit, or stays stuck, stop it and prompt the user to hand off to another model or harness (with a recommendation). When it finishes, summarize the reply and respond to the user.`;
}

/** True once the task's agent was started with the orchestration tools (its latest session recorded `orchestration_ready`).
 * @adr ADR-0012.D9 */
export function orchestrationReady(events: DbEvent[] | null | undefined, taskId: string): boolean {
  let ready = false;
  for (const event of events ?? []) {
    if ((event.payload as { plan_task_id?: unknown } | null)?.plan_task_id !== taskId) continue;
    if (event.kind === "orchestration_ready") ready = true;
    else if (event.kind === "orchestration_unavailable") ready = false;
  }
  return ready;
}

/** Splits the routing note off a recorded user message so the chat shows what the user typed plus the named targets.
 * @adr ADR-0012.D9 */
export function splitRoutingNote(text: string): { text: string; targets: string[] } {
  const marker = "\n\n[BentoBox routing note] ";
  const index = text.indexOf(marker);
  if (index < 0) return { text, targets: [] };
  const firstSentence = text.slice(index + marker.length).split(". ")[0] ?? "";
  const targets = [...firstSentence.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
  return { text: text.slice(0, index), targets };
}
