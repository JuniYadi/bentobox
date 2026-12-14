import type { JsonValue } from "../../../src-tauri/src/db/api";

export interface PermissionDiff {
  path: string;
  diff: string;
  pathEscaped: boolean;
  lineEndingsIncomplete: boolean;
}

const DIFF_CONTROLS_RE = /[\\\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
const PATH_CONTROLS_RE = /[\\\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
const OPERATION_CONTROLS_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

const DIFF_TOOL_KINDS = new Set(["edit", "delete", "move"]);

function escapeChar(c: string): string {
  return c === "\\" ? "\\\\" : `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;
}

/** Escape backslashes, newlines, and control/bidi characters in file paths. @adr ADR-0027.D3 */
export function escapePathControls(text: string): string {
  return text.replace(PATH_CONTROLS_RE, escapeChar);
}

/** Escape backslashes and control/bidi characters (preserving newlines) in diff previews. @adr ADR-0027.D3 */
export function escapeDiffControls(text: string): string {
  return text.replace(DIFF_CONTROLS_RE, escapeChar);
}

/** Escape invisible/bidi control characters in operation titles while preserving newlines, tabs, and backslashes. @adr ADR-0027.D3 */
export function sanitizeOperationText(text: string): string {
  return text.replace(OPERATION_CONTROLS_RE, escapeChar);
}

/** Format the empty-diff notice, omitting it for non-file-edit tool kinds. @adr ADR-0027.D3 */
export function permissionDiffUnavailableMessage(payload: Record<string, JsonValue>, diffs: PermissionDiff[]): string | null {
  if (diffs.length) return "Proposed diff unavailable: size limit exceeded.";
  if (payload.proposed_diffs_truncated === true) return "No proposed diff could be displayed.";
  if (payload.proposed_diffs_unavailable === true) return "Proposed diff unavailable: the permission request did not include content.";
  if (typeof payload.tool_kind === "string" && !DIFF_TOOL_KINDS.has(payload.tool_kind)) return null;
  return "No proposed diff provided by the agent.";
}

/** Format a command or MCP permission prefix for button tooltips. @adr ADR-0088.D3 */
export function formatPermissionPrefixLabel(prefix: string[], isMcp: boolean): string {
  if (isMcp && prefix[0] === "mcp" && prefix.length >= 2) {
    return `mcp:${prefix.slice(1).join(":")}`;
  }
  return prefix.join(" ");
}
