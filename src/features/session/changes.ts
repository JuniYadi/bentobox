import type { DbEvent } from "../../../src-tauri/src/db/api";

/** One file an agent changed, summed over its `file_changed` events. @adr ADR-0053.D2 */
export interface ChangedFile {
  path: string;
  additions: number | null;
  deletions: number | null;
  diff: string;
  diffUnavailable: boolean;
}

/**
 * Files changed by `file_changed` events with `afterId < id < beforeId`, newest change first.
 * Callers pass events already scoped to one task; a null count means the backend could not count.
 * @adr ADR-0053.D2
 */
export function changedFiles(events: DbEvent[], afterId = 0, beforeId = Infinity): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  const ordered = events.filter((event) => event.kind === "file_changed" && event.id > afterId && event.id < beforeId).sort((a, b) => a.id - b.id);
  for (const event of ordered) {
    const data = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload : {};
    const path = typeof data.path === "string" ? data.path : "";
    if (!path) continue;
    const diff = typeof data.diff === "string" ? data.diff : "";
    const additions = typeof data.additions === "number" ? data.additions : null;
    const deletions = typeof data.deletions === "number" ? data.deletions : null;
    const known = files.get(path);
    // Re-insert so the most recently changed file ends up last, then reverse below.
    files.delete(path);
    files.set(path, known
      ? {
        path,
        additions: known.additions === null || additions === null ? null : known.additions + additions,
        deletions: known.deletions === null || deletions === null ? null : known.deletions + deletions,
        diff: known.diff && diff ? `${known.diff}\n${diff}` : known.diff || diff,
        diffUnavailable: known.diffUnavailable || typeof data.diff !== "string",
      }
      : { path, additions, deletions, diff, diffUnavailable: typeof data.diff !== "string" });
  }
  return [...files.values()].reverse();
}

/** Total added and deleted lines; null when any file could not be counted. @adr ADR-0053.D2 */
export function changeTotals(files: ChangedFile[]): { additions: number | null; deletions: number | null } {
  const sum = (pick: (file: ChangedFile) => number | null) => files.reduce<number | null>((total, file) => {
    const value = pick(file);
    return total === null || value === null ? null : total + value;
  }, 0);
  return { additions: sum((file) => file.additions), deletions: sum((file) => file.deletions) };
}

/** "+A −D", or "" when the counts are unknown. @adr ADR-0053.D2 */
export function formatLines(additions: number | null, deletions: number | null): string {
  return additions === null || deletions === null ? "" : `+${additions} −${deletions}`;
}
