import type { DbEvent } from "../../../src-tauri/src/db/api";
import { taskEvents } from "../agent-detail/timeline";
import type { PlanTask } from "./types";

/** The agent's most recent reply text, or null when it has not replied. @adr ADR-0047.D1 */
export function lastAgentReply(events: DbEvent[], task: PlanTask): string | null {
  let reply: string | null = null;
  for (const event of taskEvents(events, task)) {
    if (event.kind !== "agent_message") continue;
    if (!event.payload || typeof event.payload !== "object" || Array.isArray(event.payload)) continue;
    const text = event.payload.text;
    if (typeof text === "string" && text.trim()) reply = text;
  }
  return reply;
}

/** Writes text to the clipboard; resolves false when the clipboard is unavailable. @adr ADR-0047.D1 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export interface ForkOrigin { branch: string; commit: string }

/** The branch and commit a fork session was started from, read from its `session_forked` event. @adr ADR-0047.D2 */
export function forkOrigin(events: DbEvent[]): ForkOrigin | null {
  for (const event of events) {
    if (event.kind !== "session_forked") continue;
    if (!event.payload || typeof event.payload !== "object" || Array.isArray(event.payload)) continue;
    const { branch, commit } = event.payload as Record<string, unknown>;
    if (typeof branch === "string" && branch && typeof commit === "string" && commit) return { branch, commit };
  }
  return null;
}
