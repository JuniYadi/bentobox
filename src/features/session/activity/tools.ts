import type { DbEvent, JsonValue } from "../../../../src-tauri/src/db/api";

/** @adr ADR-0057.D5 */
export const VISIBLE_RUNNING_ROWS = 4;

/** @adr ADR-0057.D5 */
export const VISIBLE_PREVIEW_ROWS = 3;

/** The steps a finished turn shows before "Show all": failures first, then the latest. @adr ADR-0057.D5 */
export function previewRows(rows: ActivityRow[], limit = VISIBLE_PREVIEW_ROWS): ActivityRow[] {
  const failed = rows.filter((row) => row.status === "error");
  if (failed.length >= limit) return failed.slice(-limit);
  return [...failed, ...rows.filter((row) => row.status !== "error").slice(failed.length - limit)];
}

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
  /** The harness's own sentence for the call. */
  description?: string;
  startedAt?: number;
  finishedAt?: number;
  /** Pull request opened by this shell command. */
  pullRequest?: { url: string; number: string };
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

/** Unwraps legacy JSON-serialized structured tool outputs (e.g. omp `{"content":[{"type":"text","text":"..."}],"details":{...}}`). @adr ADR-0057.D1 */
export function unwrapStructuredOutput(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return text;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return text;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return text;
  const obj = parsed as Record<string, unknown>;
  const sections: string[] = [];
  if (Array.isArray(obj.content)) {
    const parts = obj.content
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
      .filter((item) => item.type === "text" && typeof item.text === "string")
      .map((item) => (item.text as string).trim())
      .filter(Boolean);
    if (parts.length > 0) sections.push(parts.join("\n"));
  }
  if (obj.details && typeof obj.details === "object" && !Array.isArray(obj.details)) {
    const progress = (obj.details as Record<string, unknown>).progress;
    if (Array.isArray(progress)) {
      const lines: string[] = [];
      for (const entry of progress) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        const rec = entry as Record<string, unknown>;
        if (typeof rec.id !== "string" || !rec.id) continue;
        const status = typeof rec.status === "string" ? rec.status : "unknown";
        const agent = typeof rec.agent === "string" && rec.agent ? ` (${rec.agent})` : "";
        const count = typeof rec.toolCount === "number"
          ? rec.toolCount
          : Array.isArray(rec.recentTools)
          ? rec.recentTools.length
          : 0;
        const tools = count > 0 ? ` · ${count} ${count === 1 ? "tool" : "tools"}` : "";
        lines.push(`- [${status}] ${rec.id}${agent}${tools}`);
      }
      if (lines.length > 0) sections.push(lines.join("\n"));
    }
  }
  return sections.length > 0 ? sections.join("\n") : text;
}

/** @adr ADR-0057.D1 */
export function summarizeTurn(turnEvents: DbEvent[]): TurnActivity {
  const tools = new Map<string, { id: number; name: string; target: string; status: string; output: string; parentToolCallId?: string; description?: string; startedAt?: number; finishedAt?: number }>();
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
      output: typeof data.output === "string" ? unwrapStructuredOutput(data.output) : previous?.output ?? "",
      parentToolCallId,
      description: typeof data.description === "string" ? data.description : previous?.description,
      startedAt: previous?.startedAt ?? (typeof data.started_at_ms === "number" ? data.started_at_ms : undefined),
      finishedAt: typeof data.finished_at_ms === "number" ? data.finished_at_ms : previous?.finishedAt,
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
    const row: ActivityRow = { key: `tool-${key}`, id: tool.id, kind: "tool", status, label: target ? `${tool.name} ${target}` : tool.name, detail: status === "error" ? "failed" : status === "running" ? "running" : "ok", target: tool.target, output: tool.output, tool: tool.name, description: tool.description, startedAt: tool.startedAt, finishedAt: tool.finishedAt, pullRequest: openedPullRequest(tool.name, tool.target, tool.output) };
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
    if (item.kind === "tool_call" || item.kind === "tool_call_update" || item.kind === "plan_update") continue;
    const data = record(item.payload);
    if (item.kind === "permission_resolved") {
      const decision = data.decision === "allow" ? "allowed" : data.decision === "deny" ? "denied" : data.decision === "allow_always" ? "always allowed" : data.decision === "cancelled" ? "cancelled" : "resolved";
      rows.push({ key: `event-${item.id}`, id: item.id, kind: "permission", status: "done", label: `Permission ${decision}${typeof data.request_id === "string" ? ` (request ${data.request_id})` : ""}`, detail: "" });
    } else {
      rows.push({ key: `event-${item.id}`, id: item.id, kind: "note", status: "done", label: typeof data.text === "string" ? firstLine(data.text) || "Thinking" : item.kind === "agent_thought" ? "Thinking" : item.kind, detail: "" });
    }
  }
  rows.sort((a, b) => a.id - b.id);
  const toolCount = tools.size;
  const countLabel = toolCount > 0
    ? `Ran ${toolCount} ${toolCount === 1 ? "tool" : "tools"}`
    : `${turnEvents.length} ${turnEvents.length === 1 ? "step" : "steps"}`;
  return { rows, toolCount, failed, countLabel };
}

/** @adr ADR-0057.D3 */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const pad = (value: number) => String(value).padStart(2, "0");
  return seconds < 3600 ? `${Math.floor(seconds / 60)}m ${pad(seconds % 60)}s` : `${Math.floor(seconds / 3600)}h ${pad(Math.floor(seconds / 60) % 60)}m`;
}

function openedPullRequest(tool: string, command: string, output: string): { url: string; number: string } | undefined {
  if (!isShellTool(tool) || !/\bgh\s+pr\s+create\b/.test(command)) return undefined;
  const match = output.match(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)/);
  return match ? { url: match[0], number: match[1] } : undefined;
}

const VERBS: Record<string, string> = { Edit: "Edited", edit_file: "Edited", Write: "Wrote", write_file: "Wrote" };

/** What a step is called: the harness's description, else a verb and its object, else tool and target. @adr ADR-0057.D3 */
export function stepText(row: ActivityRow): { title: string; strong?: string } {
  if (row.description) return { title: row.description };
  const target = firstLine(row.target ?? "");
  const baseName = target.split("/").filter(Boolean).pop() ?? "";
  if (row.tool === "ToolSearch" && target.startsWith("select:")) return { title: "Loaded tools", strong: target.slice(7).split(",").join(", ") };
  if (row.tool && VERBS[row.tool] && baseName) return { title: VERBS[row.tool], strong: baseName };
  // A bare absolute path shortens to its file name; the full path stays in the detail.
  if (row.tool && target.startsWith("/") && !target.includes(" ") && row.label === `${row.tool} ${target}`) return { title: `${row.tool} ${baseName}` };
  return { title: row.label };
}

/** @adr ADR-0057.D1 */
export const OUTPUT_PREVIEW_CHARS = 600;

/** @adr ADR-0057.D1 */
export function truncateOutput(text: string, limit = OUTPUT_PREVIEW_CHARS): { shown: string; truncated: boolean } {
  return text.length > limit ? { shown: text.slice(0, limit), truncated: true } : { shown: text, truncated: false };
}
