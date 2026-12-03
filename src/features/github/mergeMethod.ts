import type { GhMergeMethod } from "./api";

const KEY = "bentobox:github:merge-method";

/** @adr ADR-0043.D4 */
export function loadMergeMethod(): GhMergeMethod | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === "merge" || value === "squash" || value === "rebase" ? value : null;
  } catch {
    return null;
  }
}

/** @adr ADR-0043.D4 */
export function saveMergeMethod(method: GhMergeMethod): void {
  try { localStorage.setItem(KEY, method); } catch { /* storage unavailable: the choice lasts for this tab only */ }
}
