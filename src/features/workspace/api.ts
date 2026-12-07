import { invoke } from "@tauri-apps/api/core";

/** @adr ADR-0003.D1 */
export interface Worktree {
  path: string;
  branch: string | null;
  taskId?: string | null;
  instance?: string | null;
  updatedAtSecs?: number | null;
}

/** @adr ADR-0038.D2 */
export interface WorktreeDiffSummary {
  filesChanged: number;
  additions: number;
  deletions: number;
  diff: string;
  incomplete: boolean;
}

/** @adr ADR-0038.D2 */
export interface MergeWorktreeResult {
  success: boolean;
  message: string;
}

/** @adr ADR-0003.D1 */
export interface CreateWorktreeResult {
  worktree: Worktree;
  warnings: string[];
}

/** @adr ADR-0003.D1 */
export function createWorktree(repoPath: string, taskId: string, baseBranch: string, enabled: boolean): Promise<CreateWorktreeResult | null> {
  return invoke("create_worktree", { repoPath, taskId, baseBranch, enabled });
}

/** @adr ADR-0003.D1 */
export function listWorktrees(repoPath: string, enabled: boolean): Promise<Worktree[]> {
  return invoke("list_worktrees", { repoPath, enabled });
}

/** @adr ADR-0030.D4 */
export function worktreeDiskUsage(repoPath: string, path: string): Promise<number | null> {
  return invoke("worktree_disk_usage", { repoPath, path });
}

/** @adr ADR-0038.D2 */
export function listSessionWorktrees(repoPath: string, sessionId: number): Promise<Worktree[]> {
  return invoke("list_session_worktrees", { repoPath, sessionId });
}

/** @adr ADR-0003.D1 */
export function removeWorktree(repoPath: string, taskId: string, path: string, instance: string, force: boolean, enabled: boolean): Promise<void> {
  return invoke("remove_worktree", { repoPath, taskId, path, instance, force, enabled });
}

/** @adr ADR-0030.D4 */
export interface PruneResult {
  removed: string[];
  failures: { path: string; error: string }[];
}

/** @adr ADR-0030.D4 */
export interface ConfirmedWorktree { path: string; instance: string }

/** @adr ADR-0030.D4 */
export function pruneWorktrees(repoPath: string, confirmed: ConfirmedWorktree[]): Promise<PruneResult> {
  return invoke("workspace_prune_worktrees", { repoPath, confirmed });
}

/** @adr ADR-0030.D4 */
export function pruneCandidates(repoPath: string): Promise<Worktree[]> {
  return invoke("workspace_prune_candidates", { repoPath });
}

/** @adr ADR-0035.D4 */
export function openWorktreeInEditor(sessionId: number, taskId: string): Promise<void> {
  return invoke("open_worktree_in_editor", { sessionId, taskId });
}

/** @adr ADR-0035.D4 */
export type EditorBlock = "no_editor" | "editor_missing" | "invalid_worktree";

/** @adr ADR-0035.D4 */
export interface EditorStatus {
  available: boolean;
  reason: EditorBlock | null;
}

/** @adr ADR-0035.D4 */
export function worktreeEditorAvailable(sessionId: number, taskId: string): Promise<EditorStatus> {
  return invoke("worktree_editor_available", { sessionId, taskId });
}

/** @adr ADR-0038.D2 */
export function getWorktreeDiff(repoPath: string, sessionId: number, taskId: string, baseBranch: string): Promise<WorktreeDiffSummary> {
  return invoke<WorktreeDiffSummary>("worktree_diff_command", { repoPath, sessionId, taskId, baseBranch });
}

/** @adr ADR-0038.D2 */
export function mergeWorktree(repoPath: string, sessionId: number, taskId: string, baseBranch: string): Promise<MergeWorktreeResult> {
  return invoke<MergeWorktreeResult>("merge_worktree_command", { repoPath, sessionId, taskId, baseBranch });
}

/** @adr ADR-0038.D2 */
export function discardWorktreeWithBackup(repoPath: string, sessionId: number, taskId: string): Promise<void> {
  return invoke("discard_worktree_with_backup", { repoPath, sessionId, taskId });
}

/** @adr ADR-0038.D2 */
export function getRepoBranch(repoPath: string): Promise<string> {
  return invoke("get_repo_branch", { repoPath });
}

/** @adr ADR-0038.D6 */
export interface AdoptionContender {
  sessionId: number;
  sessionTitle: string;
  taskId: string;
  taskTitle: string;
  taskStatus: string;
}

/** @adr ADR-0038.D6 */
export interface AdoptionCandidate {
  sessionId: number;
  sessionTitle: string;
  repository: string;
  taskId: string;
  taskTitle: string;
  taskStatus: string;
  revision: number;
  path: string;
  branch: string;
  instance: string;
  head: string;
  baseline: string;
  baselineSource: "recorded" | "mergeBase" | "historical" | "unavailable";
  dirty: boolean;
  ahead: number;
  evidenceKind: "markerless" | "interrupted" | "priorRevision" | "legacyIncarnationUnknown" | "unknown";
  evidenceRevision: number | null;
  contenders: AdoptionContender[];
  blocked: string | null;
  confirmation: string;
}

/** @adr ADR-0038.D6 */
export function worktreeAdoptionCandidates(sessionId: number, baseBranch: string): Promise<AdoptionCandidate[]> {
  return invoke("worktree_adoption_candidates", { sessionId, baseBranch });
}

/** @adr ADR-0038.D6 */
export function adoptWorktree(candidate: AdoptionCandidate): Promise<void> {
  return invoke("adopt_worktree", { candidate, affirmed: true });
}

/** @adr ADR-0065.D1 */
export interface SourceBase {
  reference: string;
  commit: string;
  fetched: boolean;
  dirtyFiles: number;
  warning: string | null;
}

/** @adr ADR-0065.D1 */
export function worktreeSourcePreview(projectId: number): Promise<SourceBase> {
  return invoke<SourceBase>("worktree_source_preview", { projectId });
}
