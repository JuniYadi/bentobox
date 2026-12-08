import { invoke } from "@tauri-apps/api/core";

export interface GitFileChange {
  path: string;
  origPath: string | null;
  status: string;
  staged: boolean;
}

export interface GitStatusResult {
  branch: string | null;
  oid: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  inProgress: string | null;
  canUndoCommit: boolean;
  lastCommitSubject: string | null;
  staged: GitFileChange[];
  unstaged: GitFileChange[];
  untracked: GitFileChange[];
  conflicted: GitFileChange[];
}

export interface GitBranchInfo {
  name: string;
  isRemote: boolean;
  isCurrent: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  worktreePath: string | null;
}

export interface GitGraphCommit {
  graph: string;
  hash: string;
  shortHash: string;
  parents: string[];
  subject: string;
  author: string;
  relativeTime: string;
  refs: string[];
  worktrees: string[];
}

export interface GitCommitFile {
  status: string;
  path: string;
}

export interface GitCommitDetail {
  hash: string;
  shortHash: string;
  subject: string;
  body: string;
  author: string;
  relativeTime: string;
  files: GitCommitFile[];
}

export interface DiffHunk {
  header: string;
  body: string;
  patch: string;
}

/** Splits a unified diff into individual apply-ready hunk patches. @adr ADR-0078.D2 */
export function splitDiffHunks(diffText: string): DiffHunk[] {
  if (!diffText.trim()) return [];
  const lines = diffText.split("\n");
  const fileHeaderLines: string[] = [];
  const hunks: DiffHunk[] = [];
  let currentHeader = "";
  let currentLines: string[] = [];
  let inHunk = false;

  for (const line of lines) {
    if (line.startsWith("@@ ")) {
      if (inHunk && currentHeader) {
        const body = currentLines.join("\n");
        hunks.push({
          header: currentHeader,
          body,
          patch: `${fileHeaderLines.join("\n")}\n${body}\n`,
        });
      }
      inHunk = true;
      currentHeader = line;
      currentLines = [line];
    } else if (!inHunk) {
      if (
        line.startsWith("diff --git ") ||
        line.startsWith("--- ") ||
        line.startsWith("+++ ") ||
        line.startsWith("index ") ||
        line.startsWith("new file mode ") ||
        line.startsWith("deleted file mode ")
      ) {
        fileHeaderLines.push(line);
      }
    } else {
      currentLines.push(line);
    }
  }

  if (inHunk && currentHeader) {
    const body = currentLines.join("\n");
    hunks.push({
      header: currentHeader,
      body,
      patch: `${fileHeaderLines.join("\n")}\n${body}\n`,
    });
  }

  return hunks;
}

/** @adr ADR-0078.D4 */
export const gitStatus = (repoPath: string) =>
  invoke<GitStatusResult>("git_status_command", { repoPath });

/** @adr ADR-0078.D4 */
export const gitFileDiff = (
  repoPath: string,
  filePath: string,
  staged: boolean,
  untracked: boolean,
) => invoke<string>("git_file_diff_command", { repoPath, filePath, staged, untracked });

/** @adr ADR-0078.D4 */
export const gitStageFile = (repoPath: string, filePath: string) =>
  invoke<void>("git_stage_file_command", { repoPath, filePath });

/** @adr ADR-0078.D4 */
export const gitUnstageFile = (repoPath: string, filePath: string) =>
  invoke<void>("git_unstage_file_command", { repoPath, filePath });

/** @adr ADR-0078.D4 */
export const gitStageAll = (repoPath: string) =>
  invoke<void>("git_stage_all_command", { repoPath });

/** @adr ADR-0078.D4 */
export const gitUnstageAll = (repoPath: string) =>
  invoke<void>("git_unstage_all_command", { repoPath });

/** @adr ADR-0078.D4 */
export const gitApplyHunk = (
  repoPath: string,
  patch: string,
  cached: boolean,
  reverse: boolean,
) => invoke<void>("git_apply_hunk_command", { repoPath, patch, cached, reverse });

/** @adr ADR-0078.D4 */
export const gitDiscardFile = (
  repoPath: string,
  filePath: string,
  untracked: boolean,
) => invoke<void>("git_discard_file_command", { repoPath, filePath, untracked });

/** @adr ADR-0078.D4 */
export const gitDiscardAll = (repoPath: string) =>
  invoke<void>("git_discard_all_command", { repoPath });

/** @adr ADR-0078.D4 */
export const gitCommit = (
  repoPath: string,
  summary: string,
  description: string,
  amend: boolean,
  noVerify: boolean,
  signoff: boolean,
) =>
  invoke<string>("git_commit_command", {
    repoPath,
    summary,
    description,
    amend,
    noVerify,
    signoff,
  });

/** @adr ADR-0078.D4 */
export const gitUndoLastCommit = (repoPath: string) =>
  invoke<void>("git_undo_last_commit_command", { repoPath });

/** @adr ADR-0078.D4 */
export const gitListBranches = (repoPath: string) =>
  invoke<GitBranchInfo[]>("git_list_branches_command", { repoPath });

/** @adr ADR-0078.D4 */
export const gitCheckoutBranch = (
  repoPath: string,
  branch: string,
  stashFirst: boolean,
) => invoke<void>("git_checkout_branch_command", { repoPath, branch, stashFirst });

/** @adr ADR-0078.D4 */
export const gitCreateBranch = (
  repoPath: string,
  branch: string,
  startPoint?: string,
) => invoke<void>("git_create_branch_command", { repoPath, branch, startPoint });

/** @adr ADR-0078.D4 */
export const gitFetch = (repoPath: string) =>
  invoke<string>("git_fetch_command", { repoPath });

/** @adr ADR-0078.D4 */
export const gitPull = (repoPath: string, rebase: boolean) =>
  invoke<string>("git_pull_command", { repoPath, rebase });

/** @adr ADR-0078.D4 */
export const gitPush = (repoPath: string, forceWithLease: boolean) =>
  invoke<string>("git_push_command", { repoPath, forceWithLease });

/** @adr ADR-0078.D4 */
export const gitResolveConflict = (
  repoPath: string,
  filePath: string,
  strategy: "ours" | "theirs" | "both",
) => invoke<void>("git_resolve_conflict_command", { repoPath, filePath, strategy });

/** @adr ADR-0078.D4 */
export const gitAbortOperation = (repoPath: string) =>
  invoke<void>("git_abort_operation_command", { repoPath });

/** @adr ADR-0078.D4 */
export const gitContinueOperation = (repoPath: string) =>
  invoke<void>("git_continue_operation_command", { repoPath });

/** @adr ADR-0078.D4 */
export const gitLogGraph = (
  repoPath: string,
  allBranches: boolean,
  limit = 60,
) => invoke<GitGraphCommit[]>("git_log_graph_command", { repoPath, allBranches, limit });

/** @adr ADR-0078.D4 */
export const gitCommitDetail = (repoPath: string, hash: string) =>
  invoke<GitCommitDetail>("git_commit_detail_command", { repoPath, hash });

/** @adr ADR-0078.D4 */
export const gitCommitFileDiff = (
  repoPath: string,
  hash: string,
  filePath: string,
) => invoke<string>("git_commit_file_diff_command", { repoPath, hash, filePath });
