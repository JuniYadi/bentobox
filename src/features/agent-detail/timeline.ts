import type { DbEvent, JsonValue } from "../../../src-tauri/src/db/api";
import { dbEvents } from "../../../src-tauri/src/db/api";
import type { PlanTask } from "../session/types";

/** @adr ADR-0017.D2 */
export type TimelineItemType =
  | "handoff"
  | "tool"
  | "permission"
  | "task_state"
  | "agent_message"
  | "agent_thought"
  | "queued_message"
  | "user_message"
  | "undelivered_message"
  | "diff";

/** @adr ADR-0017.D2 */
export interface TimelineItem {
  type: TimelineItemType;
  event: DbEvent;
}

/** @adr ADR-0017.D2 */
export const disabledAgentControls = {
  Pause: "ACP protocol does not support pausing agent execution.",
  Stop: "Stop is only available while the task is queued, running or in review.",
  "Take over": "Take over is a separate workflow (ADR-0010) and is not available yet.",
  Allow: "Permission response is only available for pending requests offering allow.",
  Deny: "Permission response is only available for pending requests offering deny.",
} as const;

/** @adr ADR-0018.D4 */
export function isPermissionPending(events: DbEvent[], requestId: string, taskStatus: string): boolean {
  if (taskStatus !== "running" && taskStatus !== "review") return false;
  const isResolved = events.some((event) => {
    if (event.kind !== "permission_resolved") return false;
    const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload)
      ? (event.payload as Record<string, JsonValue>)
      : null;
    return String(payload?.request_id) === requestId;
  });
  return !isResolved;
}

/** @adr ADR-0017.D2 */
export function getPermissionResolution(events: DbEvent[], requestId: string): "allow" | "deny" | "allow_always" | "cancelled" | null {
  for (const event of events) {
    if (event.kind === "permission_resolved") {
      const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload)
        ? (event.payload as Record<string, JsonValue>)
        : null;
      if (String(payload?.request_id) === requestId) {
        const decision = payload?.decision;
        if (decision === "allow" || decision === "deny" || decision === "allow_always" || decision === "cancelled") {
          return decision;
        }
      }
    }
  }
  return null;
}


/**
 * Attributes events to a plan task using the explicit payload IDs.
 *
 * @adr ADR-0016.D4
 */
export function taskEvents(events: DbEvent[], task: PlanTask): DbEvent[] {
  return events.filter((event) => {
    if (event.kind === "subagent_result") return false;
    const payload = event.payload !== null && typeof event.payload === "object" && !Array.isArray(event.payload)
      ? event.payload as Record<string, JsonValue>
      : null;
    return payload?.plan_task_id === task.id || payload?.task_id === task.id;
  });
}

/** @adr ADR-0018.D4 */
/** @adr ADR-0044.D1 */
export function partitionChatTimeline(events: DbEvent[], task: PlanTask): { chatItems: DbEvent[]; activityItems: DbEvent[] } {
  const chatItems: DbEvent[] = [];
  const activityItems: DbEvent[] = [];
  const relevant = taskEvents(events, task).filter((event) => !(event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) && event.payload.synthetic === true));
  let lastEventWasAgentMessage = false;

  const resolvedMessageIds = new Set<string>();
  const resolvedTexts: string[] = [];
  for (const event of relevant) {
    if (event.kind === "user_message" || event.kind === "undelivered_message") {
      const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload as Record<string, JsonValue> : {};
      if (typeof payload.message_id === "string" && payload.message_id.length > 0) {
        resolvedMessageIds.add(payload.message_id);
      }
      if (typeof payload.text === "string") {
        resolvedTexts.push(payload.text);
      }
    }
  }

  for (const event of relevant) {
    if (event.kind === "team_runtime_changed" || event.kind === "team_step") continue;
    const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload as Record<string, JsonValue> : {};
    const requestId = String(payload.request_id ?? event.id);
    const chat = typeof payload.parent_tool_call_id !== "string" && (event.kind === "user_message" || event.kind === "queued_message" || event.kind === "agent_message" || event.kind === "undelivered_message" || (event.kind === "permission_request" && isPermissionPending(relevant, requestId, task.status)));

    if (chat) {
      if (event.kind === "queued_message") {
        const messageId = typeof payload.message_id === "string" ? payload.message_id : null;
        const text = typeof payload.text === "string" ? payload.text : null;
        if (messageId && resolvedMessageIds.has(messageId)) {
          continue;
        }
        if (!messageId && text !== null) {
          const matchIndex = resolvedTexts.indexOf(text);
          if (matchIndex !== -1) {
            resolvedTexts.splice(matchIndex, 1);
            continue;
          }
        }
      }

      if (event.kind === "agent_message" && lastEventWasAgentMessage && chatItems.length > 0) {
        const prev = chatItems[chatItems.length - 1];
        const prevPayload = prev.payload && typeof prev.payload === "object" && !Array.isArray(prev.payload) ? prev.payload as Record<string, JsonValue> : {};
        const itemPayload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload as Record<string, JsonValue> : {};
        const prevText = typeof prevPayload.text === "string" ? prevPayload.text : "";
        const itemText = typeof itemPayload.text === "string" ? itemPayload.text : "";
        chatItems[chatItems.length - 1] = {
          ...prev,
          payload: {
            ...prevPayload,
            text: `${prevText}${itemText}`,
          },
        };
      } else {
        chatItems.push(event);
      }
      lastEventWasAgentMessage = event.kind === "agent_message";
    } else {
      activityItems.push(event);
      lastEventWasAgentMessage = false;
    }
  }

  return { chatItems, activityItems };
}

/**
 * Returns a usage task ID only when explicitly recorded and unambiguous.
 *
 * @adr ADR-0016.D4
 */
export function mappedTaskId(events: DbEvent[], task: PlanTask): number | null {
  const ids = new Set<number>();
  for (const event of taskEvents(events, task)) {
    const payload = event.payload !== null && typeof event.payload === "object" && !Array.isArray(event.payload)
      ? event.payload as Record<string, JsonValue>
      : null;
    if (typeof payload?.usage_task_id === "number" && Number.isSafeInteger(payload.usage_task_id)) {
      ids.add(payload.usage_task_id);
    }
  }
  return ids.size === 1 ? ids.values().next().value ?? null : null;
}

/**
 * Builds the timeline from actual events only.
 * Unknown or unrecognised event kinds are omitted.
 *
 * @adr ADR-0017.D2
 */
export function buildTimeline(events: DbEvent[], task: PlanTask): TimelineItem[] {
  const relevant = taskEvents(events, task);
  const items: TimelineItem[] = [];
  const toolIndexes = new Map<string, number>();
  const queuedIds = new Set(partitionChatTimeline(events, task).chatItems.filter((event) => event.kind === "queued_message").map((event) => event.id));

  for (const event of relevant) {
    if (event.kind === "handoff") {
      items.push({ type: "handoff", event });
    } else if (event.kind === "tool_call") {
      const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload as Record<string, JsonValue> : {};
      const id = typeof payload.tool_call_id === "string" && payload.tool_call_id ? payload.tool_call_id : null;
      const index = id === null ? undefined : toolIndexes.get(id);
      if (index === undefined) {
        if (id !== null) toolIndexes.set(id, items.length);
        items.push({ type: "tool", event });
      } else {
        const previous = items[index].event;
        const previousPayload = previous.payload && typeof previous.payload === "object" && !Array.isArray(previous.payload) ? previous.payload as Record<string, JsonValue> : {};
        const updates = Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== null));
        items[index] = { type: "tool", event: { ...previous, payload: { ...previousPayload, ...updates } } };
      }
    } else if (event.kind === "tool" || event.kind === "tool_activity") {
      items.push({ type: "tool", event });
    } else if (event.kind === "queued_message" && queuedIds.has(event.id)) {
      items.push({ type: "queued_message", event });
    } else if (event.kind === "user_message" || event.kind === "undelivered_message") {
      items.push({ type: event.kind, event });
    } else if (event.kind === "file_changed" && event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) && typeof event.payload.diff === "string") {
      items.push({ type: "diff", event });
    } else if (event.kind === "permission_request" || event.kind === "permission") {
      items.push({ type: "permission", event });
    } else if (event.kind === "task_state") {
      items.push({ type: "task_state", event });
    } else if (event.kind === "agent_message") {
      items.push({ type: "agent_message", event });
    } else if (event.kind === "agent_thought") {
      items.push({ type: "agent_thought", event });
    }
  }

  return items;
}

/**
 * Aggregates recorded diffs and retains latest legacy per-file snapshots.
 * Returns null when counts are unavailable.
 *
 * @adr ADR-0016.D4
 */
export function deriveDiffStats(events: DbEvent[], task: PlanTask): { additions: number; deletions: number } | null {
  const files = new Map<string, { id: number; additions: number; deletions: number }>();
  for (const event of taskEvents(events, task)) {
    if (event.kind !== "file_changed" && event.kind !== "change_applied" && event.kind !== "applied_change") continue;
    const payload = event.payload !== null && typeof event.payload === "object" && !Array.isArray(event.payload)
      ? event.payload as Record<string, JsonValue>
      : null;
    if (!payload || typeof payload.path !== "string") continue;
    if (event.kind === "file_changed" && typeof payload.diff === "string") {
      if (typeof payload.additions !== "number" || typeof payload.deletions !== "number") return null;
      const previous = files.get(payload.path);
      files.set(payload.path, { id: event.id, additions: (previous?.additions ?? 0) + payload.additions, deletions: (previous?.deletions ?? 0) + payload.deletions });
      continue;
    }
    const additions = payload.additions ?? payload.diff_additions;
    const deletions = payload.deletions ?? payload.diff_deletions;
    if (typeof additions !== "number" && typeof deletions !== "number") continue;
    const previous = files.get(payload.path);
    if (!previous || event.id > previous.id) {
      files.set(payload.path, {
        id: event.id,
        additions: typeof additions === "number" ? additions : 0,
        deletions: typeof deletions === "number" ? deletions : 0,
      });
    }
  }
  if (files.size === 0) return null;
  let additions = 0;
  let deletions = 0;
  for (const file of files.values()) {
    additions += file.additions;
    deletions += file.deletions;
  }
  return { additions, deletions };
}

/**
 * Derives timer string (e.g. "0:42") from event timestamps or duration payloads.
 * Returns null if timestamps cannot derive a duration.
 *
 * @adr ADR-0016.D4
 */
export function deriveTimer(events: DbEvent[], task: PlanTask): string | null {
  const relevant = taskEvents(events, task);
  if (relevant.length === 0) return null;

  for (const event of relevant) {
    const payload = event.payload !== null && typeof event.payload === "object" && !Array.isArray(event.payload)
      ? (event.payload as Record<string, JsonValue>)
      : null;
    if (typeof payload?.duration_seconds === "number") {
      const minutes = Math.floor(payload.duration_seconds / 60);
      const seconds = Math.floor(payload.duration_seconds % 60);
      return `${minutes}:${seconds.toString().padStart(2, "0")}`;
    }
    if (typeof payload?.timer === "string") {
      return payload.timer;
    }
  }

  const timestamps = relevant
    .map((event) => Date.parse(event.created_at))
    .filter((time) => !Number.isNaN(time));

  if (timestamps.length >= 2) {
    const start = Math.min(...timestamps);
    const end = Math.max(...timestamps);
    const elapsedSeconds = Math.max(0, Math.floor((end - start) / 1000));
    const minutes = Math.floor(elapsedSeconds / 60);
    const seconds = elapsedSeconds % 60;
    return `${minutes}:${seconds.toString().padStart(2, "0")}`;
  }

  return null;
}

/** @adr ADR-0035.D1 */
export function progressElapsed(events: DbEvent[], task: PlanTask, now: number): string | null {
  const states = taskEvents(events, task).filter((event) => event.kind === "task_state" && event.payload && typeof event.payload === "object" && !Array.isArray(event.payload));
  const start = states.find((event) => (event.payload as Record<string, JsonValue>).status === "running");
  if (!start) return null;
  const startMs = Date.parse(start.created_at);
  if (!Number.isFinite(startMs)) return null;
  let endMs = now;
  if (task.status !== "running") {
    const end = [...states].reverse().find((event) => (event.payload as Record<string, JsonValue>).status === task.status);
    if (!end) return null;
    endMs = Date.parse(end.created_at);
    if (!Number.isFinite(endMs)) return null;
  }
  const seconds = Math.max(0, Math.floor((endMs - startMs) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** @adr ADR-0017.D2 */
export interface IncrementalEventsResult {
  events: DbEvent[];
  truncated: boolean;
}

/** @adr ADR-0017.D2 */
export function mergeEvents(existing: DbEvent[], incoming: DbEvent[], cap = 5000): { events: DbEvent[]; truncated: boolean } {
  const seen = new Set<number>();
  const merged: DbEvent[] = [];
  let truncated = false;

  for (const event of existing) {
    if (!seen.has(event.id)) {
      if (merged.length >= cap) {
        truncated = true;
        break;
      }
      seen.add(event.id);
      merged.push(event);
    }
  }

  for (const event of incoming) {
    if (!seen.has(event.id)) {
      if (merged.length >= cap) {
        truncated = true;
        break;
      }
      seen.add(event.id);
      merged.push(event);
    }
  }

  merged.sort((a, b) => a.id - b.id);
  return { events: merged, truncated };
}

/**
 * Fetches session events across pages, retaining the first 5,000 and reporting truncation.
 *
 * @adr ADR-0016.D4
 */
export async function loadSessionEvents(sessionId: number): Promise<IncrementalEventsResult> {
  const events: DbEvent[] = [];
  const limit = 200;
  const maxEvents = 5000;
  let afterId = 0;

  while (events.length < maxEvents) {
    const fetchCount = Math.min(limit, maxEvents - events.length);
    const page = await dbEvents(sessionId, afterId, fetchCount);
    if (page.length === 0) return { events, truncated: false };
    events.push(...page);
    afterId = page[page.length - 1].id;
    if (page.length < fetchCount) return { events, truncated: false };
  }
  return { events, truncated: (await dbEvents(sessionId, afterId, 1)).length > 0 };
}

/**
 * Incrementally appends session events after the given afterId.
 * Caps at 5,000 events per session without throwing or dropping loaded events.
 *
 * @adr ADR-0017.D2
 */
export async function fetchIncrementalEvents(
  sessionId: number,
  currentEvents: DbEvent[]
): Promise<IncrementalEventsResult> {
  let { events, truncated } = mergeEvents([], currentEvents);
  if (truncated || events.length >= 5000) {
    return { events, truncated: true };
  }

  const limit = 200;
  const maxEvents = 5000;
  let afterId = events.length > 0 ? events[events.length - 1].id : 0;

  while (events.length < maxEvents) {
    const fetchCount = Math.min(limit, maxEvents - events.length);
    const page = await dbEvents(sessionId, afterId, fetchCount);
    if (page.length === 0) return { events, truncated };

    const merged = mergeEvents(events, page, maxEvents);
    events = merged.events;
    afterId = page[page.length - 1].id;
    if (merged.truncated) {
      return { events, truncated: true };
    }
    if (page.length < fetchCount) return { events, truncated };
  }

  if ((await dbEvents(sessionId, afterId, 1)).length > 0) {
    return { events, truncated: true };
  }
  return { events, truncated };
}

/** Why a started task has not begun work yet; null once its harness slot is reserved. @adr ADR-0083.D2 */
export interface SlotWait {
  harness: string;
  running: number | null;
  limit: number | null;
  /** The message waiting to be sent, when the chat has no copy of it yet. */
  pendingText: string | null;
}

/** Reads the latest `task_waiting` event of a task that has not finished. @adr ADR-0083.D2 */
export function slotWait(events: DbEvent[], task: PlanTask): SlotWait | null {
  if (task.status !== "running" && task.status !== "queued") return null;
  const own = taskEvents(events, task);
  const latest = [...own].reverse().find((event) => event.kind === "task_waiting");
  const payload = latest?.payload && typeof latest.payload === "object" && !Array.isArray(latest.payload) ? latest.payload as Record<string, JsonValue> : null;
  if (!payload || payload.waiting !== true) return null;
  const hasMessage = own.some((event) => event.kind === "user_message");
  return {
    harness: typeof payload.harness === "string" && payload.harness ? payload.harness : task.harness,
    running: typeof payload.running === "number" ? payload.running : null,
    limit: typeof payload.limit === "number" ? payload.limit : null,
    pendingText: !hasMessage && typeof payload.text === "string" && payload.text.trim() ? payload.text : null,
  };
}

/** The sentence shown while a task waits, so a queue is never silent. @adr ADR-0083.D2 */
export function waitReason(wait: SlotWait | null, task: PlanTask): string | null {
  if (wait) {
    const usage = wait.running !== null && wait.limit !== null ? `: ${wait.running} of ${wait.limit} running` : "";
    return `Waiting for ${wait.harness}${usage}. It starts when a slot frees.`;
  }
  return task.status === "queued" ? "Waiting for earlier tasks to finish." : null;
}
