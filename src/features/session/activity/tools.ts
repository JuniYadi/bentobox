import type { DbEvent, JsonValue } from "../../../../src-tauri/src/db/api";

/** @adr ADR-0057.D1 */
export const VISIBLE_RUNNING_ROWS = 4;

/** @adr ADR-0057.D1 */
export const VISIBLE_PREVIEW_ROWS = 3;

/** @adr ADR-0057.D1 */
export const LABEL_PREVIEW_CHARS = 50;

/** @adr ADR-0057.D1 */
export interface ActivityRow {
  key: string;
  id: number;
  kind: "tool" | "permission" | "note";
  status: "running" | "error" | "done";
  label: string;
  detail: string;
  /** Full command/target (tool rows only). */
  target?: string;
  /** Tool output when the event carries it. */
  output?: string;
  /** Tool name (tool rows only). */
  tool?: string;
  /** Nested child activity rows grouped by `parent_tool_call_id`. */
  children?: ActivityRow[];
}

/** True for tools that run a shell command, so their output reads as a terminal. @adr ADR-0073.D2 */
export function isShellTool(name: string | undefined): boolean {
  return /^(bash|shell|sh|zsh|terminal|execute|run_command|run_shell_command|exec_command|command)$/i.test(name ?? "");
}

/** Concatenated `agent_thought` text of a turn. @adr ADR-0073.D1 */
export function thoughtText(turnEvents: DbEvent[]): string {
  return turnEvents.filter((item) => item.kind === "agent_thought").map((item) => { const p = item.payload; return p && typeof p === "object" && !Array.isArray(p) && typeof p.text === "string" ? p.text : ""; }).join("").trim();
}

/** @adr ADR-0057.D1 */
export interface TurnActivity {
  rows: ActivityRow[];
  toolCount: number;
  failed: number;
  countLabel: string;
}

function record(value: JsonValue): Record<string, JsonValue> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, JsonValue> : {};
}

/** @adr ADR-0057.D1 */
export function firstLine(text: string): string {
  return text.split("\n").find((line) => line.trim())?.trim() ?? "";
}

/** @adr ADR-0057.D1 */
export function summarizeTurn(turnEvents: DbEvent[]): TurnActivity {
  const tools = new Map<string, { id: number; name: string; target: string; status: string; output: string; parentToolCallId?: string }>();
  for (const item of turnEvents) {
    if (item.kind !== "tool_call" && item.kind !== "tool_call_update") continue;
    const data = record(item.payload);
    const key = typeof data.tool_call_id === "string" && data.tool_call_id ? data.tool_call_id : `event:${item.id}`;
    const previous = tools.get(key);
    const parentToolCallId = typeof data.parent_tool_call_id === "string" && data.parent_tool_call_id ? data.parent_tool_call_id : previous?.parentToolCallId;
    tools.set(key, {
      id: previous?.id ?? item.id,
      name: typeof data.tool === "string" && data.tool ? data.tool : previous?.name ?? item.kind,
      target: typeof data.target === "string" ? data.target : previous?.target ?? "",
      status: typeof data.status === "string" ? data.status : previous?.status ?? "in_progress",
      output: typeof data.output === "string" ? data.output : previous?.output ?? "",
      parentToolCallId,
    });
  }
  const rows: ActivityRow[] = [];
  const toolRowsById = new Map<string, ActivityRow>();
  const childEntries: Array<{ parentId: string; row: ActivityRow }> = [];
  const counts = new Map<string, number>();
  let failed = 0;
  for (const [key, tool] of tools) {
    counts.set(tool.name, (counts.get(tool.name) ?? 0) + 1);
    const status = tool.status === "failed" ? "error" : tool.status === "completed" ? "done" : "running";
    if (status === "error") failed += 1;
    const target = firstLine(tool.target);
    const row: ActivityRow = { key: `tool-${key}`, id: tool.id, kind: "tool", status, label: target ? `${tool.name} ${target}` : tool.name, detail: status === "error" ? "failed" : status === "running" ? "running" : "ok", target: tool.target, output: tool.output, tool: tool.name };
    toolRowsById.set(key, row);
    if (tool.parentToolCallId && tools.has(tool.parentToolCallId)) {
      childEntries.push({ parentId: tool.parentToolCallId, row });
    } else {
      rows.push(row);
    }
  }
  for (const { parentId, row } of childEntries) {
    const parent = toolRowsById.get(parentId);
    if (!parent) continue;
    parent.children ??= [];
    parent.children.push(row);
  }
  for (const parent of toolRowsById.values()) {
    if (!parent.children?.length) continue;
    parent.children.sort((a, b) => a.id - b.id);
    if (parent.status === "done" && parent.children.some((child) => child.status === "running")) {
      parent.status = "running";
      parent.detail = "running";
    } else if (parent.status === "done" && parent.children.some((child) => child.status === "error")) {
      parent.status = "error";
      parent.detail = "failed";
    }
  }
  for (const item of turnEvents) {
    if (item.kind === "tool_call" || item.kind === "tool_call_update") continue;
    const data = record(item.payload);
    if (item.kind === "permission_resolved") {
      const decision = data.decision === "allow" ? "allowed" : data.decision === "deny" ? "denied" : data.decision === "allow_always" ? "always allowed" : data.decision === "cancelled" ? "cancelled" : "resolved";
      rows.push({ key: `event-${item.id}`, id: item.id, kind: "permission", status: "done", label: `Permission ${decision}${typeof data.request_id === "string" ? ` (request ${data.request_id})` : ""}`, detail: "" });
    } else {
      rows.push({ key: `event-${item.id}`, id: item.id, kind: "note", status: "done", label: typeof data.text === "string" ? firstLine(data.text) || "Thinking" : item.kind === "agent_thought" ? "Thinking" : item.kind, detail: "" });
    }
  }
  rows.sort((a, b) => a.id - b.id);
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  const toolCount = tools.size;
  const countLabel = toolCount > 0
    ? `Ran ${toolCount} ${toolCount === 1 ? "tool" : "tools"}: ${ranked.slice(0, 3).map(([name, count]) => `${name} x${count}`).join(", ")}${ranked.length > 3 ? `, +${ranked.length - 3} more` : ""}`
    : `${turnEvents.length} ${turnEvents.length === 1 ? "step" : "steps"}`;
  return { rows, toolCount, failed, countLabel };
}

/** @adr ADR-0057.D1 */
export function windowRows(rows: ActivityRow[], limit = VISIBLE_RUNNING_ROWS): { visible: ActivityRow[]; earlier: number } {
  const earlier = Math.max(0, rows.length - limit);
  return { visible: rows.slice(earlier), earlier };
}

/** @adr ADR-0057.D1 */
export function failuresFirst(rows: ActivityRow[]): ActivityRow[] {
  return [...rows.filter((row) => row.status === "error"), ...rows.filter((row) => row.status !== "error")];
}

/** @adr ADR-0057.D1 */
export function previewRows(rows: ActivityRow[], limit = VISIBLE_PREVIEW_ROWS): ActivityRow[] {
  const failed = rows.filter((row) => row.status === "error");
  if (failed.length >= limit) return failed.slice(-limit);
  const rest = rows.filter((row) => row.status !== "error");
  const tailCount = limit - failed.length;
  return [...failed, ...rest.slice(-tailCount)];
}

/** @adr ADR-0057.D1 */
export const OUTPUT_PREVIEW_CHARS = 600;

/** @adr ADR-0057.D1 */
export function truncateOutput(text: string, limit = OUTPUT_PREVIEW_CHARS): { shown: string; truncated: boolean } {
  return text.length > limit ? { shown: text.slice(0, limit), truncated: true } : { shown: text, truncated: false };
}
