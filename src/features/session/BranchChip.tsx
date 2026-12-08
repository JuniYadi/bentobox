import { useEffect, useRef, useState } from "react";
import { ChevronDown, GitBranch } from "lucide-react";
import { getGitHubWorkspaceStatus } from "../github/api";
import { gitStatus } from "../git/api";
import { BranchSwitcherPopover } from "../git/BranchSwitcherPopover";

export interface BranchChipProps {
  repoPath?: string;
  /** True when the session runs in its own worktree. */
  worktree?: boolean;
  /** Hides the worktree switch for a project that is not a Git repository. */
  nonGit?: boolean;
  disabled?: boolean;
  onToggleWorktree?: () => void;
}

/** Current branch plus dirty/sync status, branch switcher, and Run in worktree switch. @adr ADR-0066.D3 @adr ADR-0078.D3 */
export function BranchChip({ repoPath, worktree = false, nonGit = false, disabled = false, onToggleWorktree }: BranchChipProps) {
  const [branch, setBranch] = useState("");
  const [dirty, setDirty] = useState(false);
  const [ahead, setAhead] = useState(0);
  const [behind, setBehind] = useState(0);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (!repoPath) {
        setBranch("");
        setDirty(false);
        setAhead(0);
        setBehind(0);
        return;
      }
      void getGitHubWorkspaceStatus(repoPath)
        .then(([name]) => { if (active) setBranch(name); })
        .catch(() => { if (active) setBranch(""); });
      void gitStatus(repoPath)
        .then((s) => {
          if (!active) return;
          if (s.branch) setBranch(s.branch);
          setDirty(s.staged.length + s.unstaged.length + s.untracked.length + s.conflicted.length > 0);
          setAhead(s.ahead);
          setBehind(s.behind);
        })
        .catch(() => { /* git_status_command may be unmocked in non-git tests */ });
    };
    refresh();
    window.addEventListener("bentobox-branch-changed", refresh);
    return () => { active = false; window.removeEventListener("bentobox-branch-changed", refresh); };
  }, [repoPath]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const showBranch = !worktree && branch !== "";
  if (nonGit || (!showBranch && !onToggleWorktree)) return null;
  return (
    <span ref={containerRef} data-feature="CHAT-BRANCH" className="relative inline-flex min-w-0 items-center gap-2">
      {showBranch && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          title={`Branch ${branch}${dirty ? " (dirty)" : ""}`}
          className="inline-flex min-w-0 items-center gap-1 rounded px-1 py-0.5 hover:bg-accent"
        >
          <GitBranch className="size-3 shrink-0" aria-hidden="true" />
          <span className="truncate font-mono">{branch}</span>
          {dirty && <span aria-label="Uncommitted changes" className="size-1.5 shrink-0 rounded-full bg-amber-500" />}
          {(ahead > 0 || behind > 0) && (
            <span className="shrink-0 text-[10px] text-muted-foreground">
              {ahead > 0 ? `↑${ahead}` : ""}
              {behind > 0 ? ` ↓${behind}` : ""}
            </span>
          )}
          <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      )}
      {open && repoPath && (
        <div className="absolute bottom-full left-0 z-50 mb-1">
          <BranchSwitcherPopover
            repoPath={repoPath}
            dirty={dirty}
            onClose={() => setOpen(false)}
            onSwitched={() => {}}
          />
        </div>
      )}
      {onToggleWorktree && (
        <button
          type="button"
          data-feature="CHAT-WORKTREE"
          role="switch"
          aria-checked={worktree}
          disabled={disabled}
          onClick={onToggleWorktree}
          title={worktree ? "This session runs in its own git worktree. Click to run in the project checkout." : "Click to run this session in its own git worktree."}
          className={`shrink-0 rounded-full border px-2 py-0.5 leading-4 disabled:opacity-50 ${worktree ? "border-foreground/40 bg-muted text-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}
        >
          Worktree{worktree ? " on" : ""}
        </button>
      )}
    </span>
  );
}
