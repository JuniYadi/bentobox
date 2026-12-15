import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";

/** @adr ADR-0008.D1 */
export interface GhStatus {
  installed: boolean;
  authenticated: boolean;
  username?: string;
  accounts?: string[];
  message: string;
}

/** @adr ADR-0036.D1 */
export interface GhComment {
  id?: string | number;
  author?: { login?: string } | string;
  body?: string;
  createdAt?: string;
}

/** @adr ADR-0036.D1 */
export interface GhLabel {
  id?: string | number;
  name: string;
  color?: string;
  description?: string;
}

/** @adr ADR-0036.D1 */
export interface GhAssignee {
  login: string;
  name?: string;
}

/** @adr ADR-0036.D1 */
export interface GhMilestone {
  title: string;
}

/** @adr ADR-0036.D2 */
export interface GhStatusCheck {
  name?: string;
  context?: string;
  state?: string;
  status?: string;
  conclusion?: string;
}

/** @adr ADR-0036.D2 */
export interface GhFile {
  path: string;
  additions?: number;
  deletions?: number;
}

/** @adr ADR-0008.D1 */
export interface GhIssue {
  number: number;
  title: string;
  state: string;
  url: string;
  author?: { login?: string } | string;
  createdAt?: string;
  comments?: number | GhComment[] | { totalCount?: number };
}

/** @adr ADR-0008.D1 */
export interface GhPullRequest {
  number: number;
  title: string;
  state: string;
  url: string;
  author?: { login?: string } | string;
  createdAt?: string;
  headRefName?: string;
  isDraft?: boolean;
  comments?: number | GhComment[] | { totalCount?: number };
  statusCheckRollup?: GhStatusCheck[];
}

/** @adr ADR-0036.D2 */
export interface GhItemDetail {
  number: number;
  title: string;
  state: string;
  url: string;
  author?: { login?: string } | string;
  body?: string;
  createdAt?: string;
  labels?: GhLabel[];
  assignees?: GhAssignee[];
  milestone?: GhMilestone | null;
  comments?: GhComment[];
  baseRefName?: string;
  headRefName?: string;
  isDraft?: boolean;
  mergeable?: "MERGEABLE" | "CONFLICTING" | "UNKNOWN" | string;
  reviewDecision?: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | string;
  reviews?: Array<{ author?: { login?: string }; state?: string }>;
  statusCheckRollup?: GhStatusCheck[];
  files?: GhFile[];
  additions?: number;
  deletions?: number;
}

/** @adr ADR-0008.D1 */
export function checkGitHubStatus(): Promise<GhStatus> {
  return invoke<GhStatus>("gh_check_status");
}

/** @adr ADR-0036.D2 */
export type GhCiState = "passing" | "pending" | "failing";

/** @adr ADR-0036.D2 */
export function classifyGhCheck(check: GhStatusCheck): GhCiState {
  const state = (check.conclusion || check.state || check.status || "").toLowerCase();
  if (
    [
      "failure",
      "failing",
      "error",
      "timed_out",
      "action_required",
      "cancelled",
      "canceled",
      "startup_failure",
      "stale",
    ].includes(state)
  ) {
    return "failing";
  }
  if (["pending", "in_progress", "queued", "expected", "waiting", "requested"].includes(state)) {
    return "pending";
  }
  if (["success", "passed", "neutral", "skipped"].includes(state)) {
    return "passing";
  }
  return "pending";
}

/** @adr ADR-0036.D2 */
export function getCiRollupStatus(checks?: GhStatusCheck[] | null): GhCiState | null {
  if (!checks || checks.length === 0) return null;
  const classified = checks.map(classifyGhCheck);
  if (classified.some((s) => s === "failing")) {
    return "failing";
  }
  if (classified.some((s) => s === "pending")) {
    return "pending";
  }
  return "passing";
}

/** @adr ADR-0036.D1 */
export function listGitHubIssues(projectPath?: string, query?: string, state?: string, assigned?: boolean): Promise<GhIssue[]> {
  return invoke<GhIssue[]>("gh_list_issues", { projectPath, query, state, assigned });
}

/** @adr ADR-0036.D1 */
export function listGitHubPullRequests(projectPath?: string, query?: string, state?: string, assigned?: boolean): Promise<GhPullRequest[]> {
  return invoke<GhPullRequest[]>("gh_list_prs", { projectPath, query, state, assigned });
}

/** @adr ADR-0036.D2 @adr ADR-0081.D2 */
export function getGitHubDetail(projectPath: string, kind: "issue" | "pr", number: number, url?: string): Promise<GhItemDetail> {
  return invoke<GhItemDetail>("gh_get_detail", { projectPath, kind, number, ...(url ? { url } : {}) });
}

/** @adr ADR-0036.D3 @adr ADR-0081.D2 */
export function executeGitHubItemAction(projectPath: string, kind: "issue" | "pr", number: number, action: "checkout" | "ready" | "reopen", url?: string): Promise<void> {
  return invoke<void>("gh_item_action", { projectPath, kind, number, action, ...(url ? { url } : {}) });
}

/** @adr ADR-0043.D1 */
export type GhMergeMethod = "merge" | "squash" | "rebase";

/** @adr ADR-0043.D1 @adr ADR-0081.D2 */
export function mergeGitHubPullRequest(projectPath: string, number: number, method: GhMergeMethod, url?: string): Promise<void> {
  return invoke<void>("gh_merge_pr", { projectPath, number, method, ...(url ? { url } : {}) });
}

/** @adr ADR-0081.D1 */
export function handleGitHubPrMerged(pr: { number?: number; url?: string }, projectPath?: string): Promise<number[]> {
  return invoke<number[]>("gh_handle_pr_merged", {
    ...(pr.url ? { url: pr.url } : {}),
    ...(pr.number !== undefined ? { number: pr.number } : {}),
    ...(projectPath ? { projectPath } : {}),
  });
}

/** @adr ADR-0081.D1 */
export function syncOpenSessionPrs(): Promise<number[]> {
  return invoke<number[]>("gh_sync_open_session_prs");
}

/** @adr ADR-0043.D2 */
export interface GhMergeMethods {
  mergeCommitAllowed: boolean;
  squashMergeAllowed: boolean;
  rebaseMergeAllowed: boolean;
}

/** @adr ADR-0043.D2 @adr ADR-0081.D2 */
export function getGitHubMergeMethods(projectPath: string, repo?: string): Promise<GhMergeMethods> {
  return invoke<GhMergeMethods>("gh_repo_merge_methods", { projectPath, ...(repo ? { repo } : {}) });
}

/** @adr ADR-0036.D3 */
export function getGitHubWorkspaceStatus(projectPath: string): Promise<[string, boolean]> {
  return invoke("gh_workspace_status", { projectPath });
}

/** @adr ADR-0072.D2 */
export interface GhFileDiff {
  path: string;
  diff: string;
  unavailable: boolean;
}

/** @adr ADR-0072.D2 @adr ADR-0081.D2 */
export function getGitHubPrDiff(projectPath: string, number: number, url?: string): Promise<GhFileDiff[]> {
  return invoke<GhFileDiff[]>("gh_pr_diff", { projectPath, number, ...(url ? { url } : {}) });
}

/** @adr ADR-0008.D1 */
export async function openGitHubUrl(url: string): Promise<void> {
  try {
    await openUrl(url);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

const repoNames = new Map<string, Promise<string>>();

/** @adr ADR-0041.D2 */
export function getGitHubRepoName(projectPath: string): Promise<string> {
  let cached = repoNames.get(projectPath);
  if (!cached) {
    cached = invoke<string>("gh_repo_name", { projectPath });
    repoNames.set(projectPath, cached);
    cached.catch(() => { if (repoNames.get(projectPath) === cached) repoNames.delete(projectPath); });
  }
  return cached;
}
