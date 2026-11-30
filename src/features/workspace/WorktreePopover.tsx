import { useEffect, useState, useRef } from "react";
import { GitBranch, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  listWorktrees,
  getWorktreeDiff,
  mergeWorktree,
  openWorktreeInEditor,
  worktreeEditorAvailable,
  type EditorBlock,
  type EditorStatus,
  discardWorktreeWithBackup,
  getRepoBranch,
  type Worktree,
  type WorktreeDiffSummary,
} from "@/features/workspace/api";
import type { PlanTask } from "@/features/session/types";

/** @adr ADR-0038.D2 */
export interface WorktreePopoverProps {
  repoPath?: string;
  baseBranch?: string;
  tasks?: PlanTask[];
  activeBranch?: string | null;
  worktreeEnabled?: boolean;
  onViewDiff?: (taskId: string) => void;
  onNotice?: (message: string) => void;
  isOpen: boolean;
  onClose: () => void;
  onToggle: () => void;
}

interface WorktreeRowData {
  worktree: Worktree;
  taskId: string;
  taskTitle: string;
  taskStatus: string;
  diffSummary?: WorktreeDiffSummary;
  isStale: boolean;
  isRunning: boolean;
}

const EDITOR_REASONS: Record<EditorBlock, string> = {
  no_editor: "Set an editor in Settings, General",
  editor_missing: "The configured editor was not found. Check Settings, General",
  invalid_worktree: "This worktree can no longer be opened",
};

/** @adr ADR-0038.D2 */
export function WorktreePopover({
  repoPath,
  baseBranch,
  tasks = [],
  activeBranch,
  worktreeEnabled,
  onViewDiff,
  onNotice,
  isOpen,
  onClose,
  onToggle,
}: WorktreePopoverProps) {
  const [worktrees, setWorktrees] = useState<Worktree[]>([]);
  const [editorStatuses, setEditorStatuses] = useState<Record<string, EditorStatus>>({});
  const [rowSummaries, setRowSummaries] = useState<Record<string, WorktreeDiffSummary>>({});
  const [loading, setLoading] = useState(false);
  const [mergeConfirmTaskId, setMergeConfirmTaskId] = useState<string | null>(null);
  const [discardConfirmTaskId, setDiscardConfirmTaskId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [resolvedBaseBranch, setResolvedBaseBranch] = useState(baseBranch ?? "");
  const [expandedDiffTaskId, setExpandedDiffTaskId] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (baseBranch) { setResolvedBaseBranch(baseBranch); return; }
    setResolvedBaseBranch("");
    if (repoPath) {
      void getRepoBranch(repoPath)
        .then(setResolvedBaseBranch)
        .catch((error) => setActionError(`Could not determine repository branch: ${String(error)}`));
    }
  }, [repoPath, baseBranch]);
  const reloadWorktrees = () => {
    if (!repoPath || !resolvedBaseBranch) return;
    setLoading(true);
    listWorktrees(repoPath, true)
      .then(async (wts) => {
        setWorktrees(wts);
        const summaries: Record<string, WorktreeDiffSummary> = {};
        for (const wt of wts) {
          const tId = wt.taskId || (wt.branch ? wt.branch.replace("bentobox/", "") : null);
          if (tId) {
            try {
              const diff = await getWorktreeDiff(repoPath, tId, resolvedBaseBranch);
              summaries[tId] = diff;
            } catch (error) {
              setActionError(`Could not load diff for ${tId}: ${String(error)}`);
            }
          }
        }
        setRowSummaries(summaries);
        setLoading(false);
      })
      .catch((error) => { setActionError(`Could not load worktrees: ${String(error)}`); setLoading(false); });
  };

  useEffect(() => {
    if (!isOpen || !repoPath) return;
    reloadWorktrees();
  }, [isOpen, repoPath, resolvedBaseBranch]);
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setEditorStatuses({});
    for (const worktree of worktrees) {
      void worktreeEditorAvailable(worktree.path).then((status) => {
        if (active) setEditorStatuses((current) => ({ ...current, [worktree.path]: status }));
      }).catch((error: unknown) => {
        if (active) setActionError(`Could not check editor availability: ${String(error)}`);
      });
    }
    return () => { active = false; };
  }, [isOpen, worktrees]);
  // Handle escape and outside-click
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't close popover on Escape if confirmation dialog is open
      if (e.key === "Escape" && mergeConfirmTaskId === null && discardConfirmTaskId === null) {
        onClose();
      }
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node) &&
        mergeConfirmTaskId === null &&
        discardConfirmTaskId === null
      ) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen, onClose, mergeConfirmTaskId, discardConfirmTaskId]);

  const rows: WorktreeRowData[] = worktrees.map((wt) => {
    const taskId = wt.taskId || (wt.branch ? wt.branch.replace("bentobox/", "") : "unknown");
    const matchingTask = tasks.find((t) => t.id === taskId);
    const taskTitle = matchingTask ? matchingTask.title : taskId;
    const taskStatus = matchingTask ? matchingTask.status : "ready";
    const isRunning = matchingTask?.status === "running" || matchingTask?.status === "review";
    const nowSecs = Math.floor(Date.now() / 1000);
    const isStale = wt.updatedAtSecs ? nowSecs - wt.updatedAtSecs > 7 * 86400 : false;
    return {
      worktree: wt,
      taskId,
      taskTitle,
      taskStatus,
      diffSummary: rowSummaries[taskId],
      isStale,
      isRunning,
    };
  });

  const handleMerge = async (taskId: string) => {
    if (!repoPath || !resolvedBaseBranch) return;
    try {
      setActionError(null);
      const res = await mergeWorktree(repoPath, taskId, resolvedBaseBranch);
      if (!res.success) {
        setActionError(`Merge conflict/error: ${res.message}`);
      } else {
        onNotice?.(`Merged ${taskId} into ${resolvedBaseBranch}`);
        setMergeConfirmTaskId(null);
        reloadWorktrees();
      }
    } catch (e) {
      setActionError(`Merge failed: ${String(e)}`);
    }
  };

  const handleDiscard = async (taskId: string) => {
    if (!repoPath) return;
    try {
      setActionError(null);
      await discardWorktreeWithBackup(repoPath, taskId);
      setDiscardConfirmTaskId(null);
      onNotice?.(`Discarded worktree for ${taskId} (backup saved)`);
      reloadWorktrees();
    } catch (e) {
      setActionError(`Discard failed: ${String(e)}`);
    }
  };

  const handleOpenEditor = async (path: string, branchName: string) => {
    try {
      setActionError(null);
      await openWorktreeInEditor(path);
      onNotice?.(`Open in editor requested for ${branchName}.`);
    } catch (e) {
      setActionError(`Could not open in editor: ${String(e)}`);
    }
  };


  return (
    <div className="relative" ref={popoverRef}>
      <Button
        id="worktree-button"
        variant="outline"
        size="sm"
        data-feature="WT-2"
        aria-expanded={isOpen}
        aria-controls="worktree-popover"
        onClick={onToggle}
        className="inline-flex w-fit shrink-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs font-medium"
      >
        <GitBranch className="size-3.5" />
        <span>{worktreeEnabled === false ? "Worktrees off" : activeBranch ? <>Worktree · <span className="font-mono">{activeBranch}</span></> : "Worktree"} ⌄</span>
      </Button>

      {isOpen && (
        <section
          id="worktree-popover"
          aria-label="Session worktrees"
          className="absolute right-0 top-9 z-50 w-96 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-lg"
        >
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Session worktrees</h2>
            <Button
              variant="ghost"
              size="icon"
              data-feature="WT-2"
              data-close="worktree-popover"
              aria-label="Close worktrees"
              onClick={onClose}
              className="h-6 w-6"
            >
              <X className="size-4" />
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Isolated branches for this session</p>

          {actionError && (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {actionError}
            </p>
          )}

          <div className="mt-2 max-h-80 divide-y divide-border overflow-y-auto">
            {loading && rows.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">Loading worktrees…</p>
            ) : rows.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">No active worktrees.</p>
            ) : (
              rows.map((row) => {
                const branchName = row.worktree.branch ?? `bentobox/${row.taskId}`;
                const editorStatus = editorStatuses[row.worktree.path];
                const editorReason = editorStatus && !editorStatus.available ? EDITOR_REASONS[editorStatus.reason ?? "invalid_worktree"] : null;
                return (
                  <div key={row.worktree.path} className="grid gap-1 py-2.5">
                    {row.isStale && (
                      <div className="flex items-start gap-2 pt-1 text-xs text-warning">
                        <span className="mt-1 size-2 shrink-0 rounded-full bg-warning" />
                        <span>
                          <strong>Stale worktree</strong>: finished &gt;7 days ago.
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-medium">{branchName}</span>
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span
                          className={`size-2 shrink-0 rounded-full ${
                            row.taskStatus === "completed" || row.taskStatus === "ready"
                              ? "bg-success"
                              : row.taskStatus === "running"
                              ? "bg-warning"
                              : "bg-muted-foreground"
                          }`}
                        />
                        <span className="capitalize">{row.taskStatus}</span>
                      </span>
                    </div>

                    <div className="text-xs text-foreground">{row.taskTitle}</div>

                    {row.diffSummary ? (
                      <div className="font-mono text-xs text-muted-foreground">
                        +{row.diffSummary.additions} −{row.diffSummary.deletions} · {row.diffSummary.filesChanged} files
                      </div>
                    ) : null}

                    <div className="-ml-1 flex flex-wrap gap-1 pt-1">
                      <Button
                        variant="outline"
                        size="xs"
                        data-feature="WT-3"
                        data-goto="agent-progress"
                        onClick={() => {
                          setExpandedDiffTaskId((curr) => (curr === row.taskId ? null : row.taskId));
                          onViewDiff?.(row.taskId);
                        }}
                      >
                        View diff
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        data-feature="WT-4"
                        disabled={row.isRunning}
                        onClick={() => setMergeConfirmTaskId(row.taskId)}
                      >
                        Merge into {resolvedBaseBranch}
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        data-feature="WT-5"
                        disabled={!editorStatus?.available}
                        aria-describedby={editorReason ? `editor-reason-${row.taskId}` : undefined}
                        onClick={() => handleOpenEditor(row.worktree.path, branchName)}
                      >
                        Open in editor
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        data-feature="WT-6"
                        disabled={row.isRunning}
                        onClick={() => setDiscardConfirmTaskId(row.taskId)}
                      >
                        Discard
                      </Button>
                    </div>
                    {editorReason && <p id={`editor-reason-${row.taskId}`} className="text-xs text-muted-foreground">{editorReason}</p>}

                    {expandedDiffTaskId === row.taskId && (
                      <div className="mt-2 rounded border border-border bg-muted/40 p-2 font-mono text-[11px] text-foreground">
                        <div className="mb-1 flex items-center justify-between text-muted-foreground">
                          <span>Diff against {resolvedBaseBranch}</span>
                          <Button
                            variant="ghost"
                            size="xs"
                            className="h-5 px-1.5 text-[10px]"
                            onClick={() => setExpandedDiffTaskId(null)}
                          >
                            Close
                          </Button>
                        </div>
                        <pre className="max-h-48 overflow-auto whitespace-pre-wrap">
                          {row.diffSummary?.diff?.trim() ? row.diffSummary.diff : "(No changes)"}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}

      {/* Confirmation for Merge */}
      <AlertDialog open={mergeConfirmTaskId !== null} onOpenChange={(open) => !open && setMergeConfirmTaskId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Merge into {resolvedBaseBranch}?</AlertDialogTitle>
            <AlertDialogDescription>
              This will preflight and merge worktree branch bentobox/{mergeConfirmTaskId} into the {resolvedBaseBranch} branch.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (mergeConfirmTaskId) handleMerge(mergeConfirmTaskId);
              }}
            >
              Confirm merge
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmation for Discard */}
      <AlertDialog open={discardConfirmTaskId !== null} onOpenChange={(open) => !open && setDiscardConfirmTaskId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard worktree?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to discard bentobox/{discardConfirmTaskId}? A backup patch/bundle will be saved to your app data directory before removal.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (discardConfirmTaskId) handleDiscard(discardConfirmTaskId);
              }}
            >
              Confirm discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
