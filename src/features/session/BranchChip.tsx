import { useEffect, useState } from "react";
import { GitBranch } from "lucide-react";
import { getGitHubWorkspaceStatus } from "../github/api";

export interface BranchChipProps {
  repoPath?: string;
  /** True when the session runs in its own worktree. */
  worktree?: boolean;
  /** Hides the worktree switch for a project that is not a Git repository. */
  nonGit?: boolean;
  disabled?: boolean;
  onToggleWorktree?: () => void;
}

/** Current branch plus the Run in worktree switch, shown under the composer so the header stays one line on small screens. @adr ADR-0066.D3 */
export function BranchChip({ repoPath, worktree = false, nonGit = false, disabled = false, onToggleWorktree }: BranchChipProps) {
  const [branch, setBranch] = useState("");
  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (!repoPath) { setBranch(""); return; }
      void getGitHubWorkspaceStatus(repoPath).then(([name]) => { if (active) setBranch(name); }).catch(() => { if (active) setBranch(""); });
    };
    refresh();
    window.addEventListener("bentobox-branch-changed", refresh);
    return () => { active = false; window.removeEventListener("bentobox-branch-changed", refresh); };
  }, [repoPath]);
  const showBranch = !worktree && branch !== "";
  if (nonGit || (!showBranch && !onToggleWorktree)) return null;
  return <span data-feature="CHAT-BRANCH" className="inline-flex min-w-0 items-center gap-2">
    {showBranch && <span className="inline-flex min-w-0 items-center gap-1" title={`Branch ${branch}`}><GitBranch className="size-3 shrink-0" aria-hidden="true" /><span className="truncate font-mono">{branch}</span></span>}
    {onToggleWorktree && <button type="button" data-feature="CHAT-WORKTREE" role="switch" aria-checked={worktree} disabled={disabled} onClick={onToggleWorktree} title={worktree ? "This session runs in its own git worktree. Click to run in the project checkout." : "Click to run this session in its own git worktree."} className={`shrink-0 rounded-full border px-2 py-0.5 leading-4 disabled:opacity-50 ${worktree ? "border-foreground/40 bg-muted text-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}>Worktree{worktree ? " on" : ""}</button>}
  </span>;
}
