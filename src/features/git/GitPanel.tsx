import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  GitBranch,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Undo2,
} from "lucide-react";
import { DiffBlock } from "@/components/agents/diff-block";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  gitAbortOperation,
  gitApplyHunk,
  gitCommit,
  gitContinueOperation,
  gitDiscardAll,
  gitDiscardFile,
  gitFetch,
  gitFileDiff,
  gitPull,
  gitPush,
  gitResolveConflict,
  gitStageAll,
  gitStageFile,
  gitStatus,
  gitUndoLastCommit,
  gitUnstageAll,
  gitUnstageFile,
  splitDiffHunks,
  type GitFileChange,
  type GitStatusResult,
} from "./api";
import { GitTreeView } from "./GitTreeView";

export interface GitPanelProps {
  projectPath?: string;
  active?: boolean;
  initialView?: "changes" | "tree";
  onStatusCount?: (count: number) => void;
  onBranchChanged?: () => void;
}

type DiscardTarget =
  | { kind: "file"; path: string; untracked: boolean }
  | { kind: "all" }
  | null;

/** Operational Git hub for Changes (staging/commit/sync/conflicts) and Tree (commit graph). @adr ADR-0078.D1 @adr ADR-0078.D2 */
export function GitPanel({
  projectPath,
  active = true,
  initialView = "changes",
  onStatusCount,
  onBranchChanged,
}: GitPanelProps) {
  const [subView, setSubView] = useState<"changes" | "tree">(initialView);
  const [status, setStatus] = useState<GitStatusResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [amend, setAmend] = useState(false);
  const [noVerify, setNoVerify] = useState(false);
  const [signoff, setSignoff] = useState(false);

  const [selectedDiffTarget, setSelectedDiffTarget] = useState<{
    path: string;
    staged: boolean;
    untracked: boolean;
  } | null>(null);
  const [diffText, setDiffText] = useState<string>("");
  const [discardTarget, setDiscardTarget] = useState<DiscardTarget>(null);

  useEffect(() => {
    setSubView(initialView);
  }, [initialView]);

  const refresh = useCallback(async () => {
    if (!projectPath) {
      setStatus(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await gitStatus(projectPath);
      setStatus(next);
      const count =
        next.staged.length +
        next.unstaged.length +
        next.untracked.length +
        next.conflicted.length;
      onStatusCount?.(count);
      setRefreshSignal((s) => s + 1);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [projectPath, onStatusCount]);

  useEffect(() => {
    if (active) void refresh();
  }, [active, refresh]);

  useEffect(() => {
    const onFocus = () => {
      if (active) void refresh();
    };
    const onBranch = () => {
      void refresh();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("bentobox-branch-changed", onBranch);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("bentobox-branch-changed", onBranch);
    };
  }, [active, refresh]);

  const loadFileDiff = useCallback(
    async (path: string, staged: boolean, untracked: boolean) => {
      if (!projectPath) return;
      setSelectedDiffTarget({ path, staged, untracked });
      try {
        const diff = await gitFileDiff(projectPath, path, staged, untracked);
        setDiffText(diff);
      } catch (e) {
        setError(String(e));
      }
    },
    [projectPath],
  );

  const runAction = async (fn: () => Promise<unknown>, successMessage?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (successMessage) setNotice(successMessage);
      await refresh();
      if (selectedDiffTarget && projectPath) {
        try {
          const nextDiff = await gitFileDiff(
            projectPath,
            selectedDiffTarget.path,
            selectedDiffTarget.staged,
            selectedDiffTarget.untracked,
          );
          setDiffText(nextDiff);
        } catch {
          setSelectedDiffTarget(null);
          setDiffText("");
        }
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const workingChanges: Array<GitFileChange & { untracked: boolean }> = useMemo(() => {
    if (!status) return [];
    return [
      ...status.unstaged.map((f) => ({ ...f, untracked: false })),
      ...status.untracked.map((f) => ({ ...f, untracked: true })),
    ];
  }, [status]);

  const hunks = useMemo(() => splitDiffHunks(diffText), [diffText]);

  if (!projectPath) {
    return (
      <div className="p-4 text-xs text-muted-foreground">
        Select a project to inspect Git status.
      </div>
    );
  }

  const canCommit =
    Boolean(status) &&
    !busy &&
    ((status?.staged.length ?? 0) > 0 || amend) &&
    (summary.trim().length > 0 || amend);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Top Sub-View Toggle & Sync Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
        <div className="flex items-center gap-1 rounded-md border p-0.5">
          <button
            type="button"
            onClick={() => setSubView("changes")}
            className={`rounded px-2 py-0.5 text-xs font-medium ${
              subView === "changes"
                ? "bg-secondary text-secondary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Changes
            {status
              ? ` (${
                  status.staged.length +
                  workingChanges.length +
                  status.conflicted.length
                })`
              : ""}
          </button>
          <button
            type="button"
            onClick={() => setSubView("tree")}
            className={`rounded px-2 py-0.5 text-xs font-medium ${
              subView === "tree"
                ? "bg-secondary text-secondary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Tree
          </button>
        </div>

        <div className="flex items-center gap-1">
          {status?.branch && (
            <span className="inline-flex items-center gap-1 rounded border bg-muted/40 px-1.5 py-0.5 font-mono text-[11px]">
              <GitBranch className="size-3" />
              {status.branch}
              {status.ahead > 0 && (
                <span className="inline-flex items-center text-muted-foreground">
                  <ArrowUp className="size-2.5" />
                  {status.ahead}
                </span>
              )}
              {status.behind > 0 && (
                <span className="inline-flex items-center text-muted-foreground">
                  <ArrowDown className="size-2.5" />
                  {status.behind}
                </span>
              )}
            </span>
          )}
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2 text-[11px]"
            disabled={busy}
            onClick={() => void runAction(() => gitFetch(projectPath), "Fetched remote")}
          >
            Fetch
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2 text-[11px]"
            disabled={busy}
            onClick={() => void runAction(() => gitPull(projectPath, false), "Pulled changes")}
          >
            Pull
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2 text-[11px]"
            disabled={busy}
            onClick={() => void runAction(() => gitPush(projectPath, false), "Pushed commits")}
          >
            Push
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 w-6 p-0"
            aria-label="Refresh Git status"
            disabled={loading || busy}
            onClick={() => void refresh()}
          >
            <RefreshCw className={`size-3 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {error && (
        <div className="border-b bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="border-b bg-primary/10 px-3 py-1.5 text-xs text-primary">
          {notice}
        </div>
      )}

      {subView === "tree" ? (
        <GitTreeView
          repoPath={projectPath}
          active={active && subView === "tree"}
          refreshSignal={refreshSignal}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {/* Commit Box */}
          <div className="space-y-2 border-b p-3">
            <Input
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder={
                amend
                  ? `Amend: ${status?.lastCommitSubject ?? "last commit"}`
                  : "Commit summary (required)"
              }
              className="h-8 text-xs"
            />
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Description (optional)"
              rows={2}
              className="min-h-[48px] text-xs"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                <label className="inline-flex cursor-pointer items-center gap-1">
                  <input
                    type="checkbox"
                    checked={amend}
                    onChange={(e) => setAmend(e.target.checked)}
                  />
                  Amend
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1">
                  <input
                    type="checkbox"
                    checked={noVerify}
                    onChange={(e) => setNoVerify(e.target.checked)}
                  />
                  --no-verify
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1">
                  <input
                    type="checkbox"
                    checked={signoff}
                    onChange={(e) => setSignoff(e.target.checked)}
                  />
                  Sign-off
                </label>
              </div>
              <div className="flex items-center gap-1.5">
                {status?.canUndoCommit && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1 px-2 text-xs"
                    disabled={busy}
                    title={`Undo last commit: ${status.lastCommitSubject ?? ""}`}
                    onClick={() =>
                      void runAction(async () => {
                        await gitUndoLastCommit(projectPath);
                        onBranchChanged?.();
                      }, "Undid last local commit")
                    }
                  >
                    <Undo2 className="size-3" />
                    Undo
                  </Button>
                )}
                <Button
                  size="sm"
                  className="h-7 px-3 text-xs"
                  disabled={!canCommit}
                  onClick={() =>
                    void runAction(async () => {
                      await gitCommit(
                        projectPath,
                        summary,
                        description,
                        amend,
                        noVerify,
                        signoff,
                      );
                      setSummary("");
                      setDescription("");
                      setAmend(false);
                      onBranchChanged?.();
                    }, "Committed changes")
                  }
                >
                  {amend
                    ? "Amend Commit"
                    : `Commit (${status?.staged.length ?? 0})`}
                </Button>
              </div>
            </div>
            {(status?.staged.length ?? 0) === 0 && !amend && (
              <p className="text-[11px] text-muted-foreground">
                Stage at least one file below to commit manually.
              </p>
            )}
          </div>

          {/* In-Progress Merge/Rebase Banner & Conflicts */}
          {(status?.inProgress || (status?.conflicted.length ?? 0) > 0) && (
            <div className="border-b bg-amber-500/10 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
                  <AlertTriangle className="size-3.5" />
                  {status?.inProgress
                    ? `${status.inProgress.toUpperCase()} in progress`
                    : "Merge Conflicts"}{" "}
                  ({status?.conflicted.length ?? 0})
                </span>
                <div className="flex items-center gap-1">
                  {status?.inProgress && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[11px]"
                        disabled={busy}
                        onClick={() =>
                          void runAction(
                            () => gitAbortOperation(projectPath),
                            `Aborted ${status.inProgress}`,
                          )
                        }
                      >
                        Abort
                      </Button>
                      <Button
                        size="sm"
                        variant="default"
                        className="h-6 px-2 text-[11px]"
                        disabled={busy || (status.conflicted.length ?? 0) > 0}
                        onClick={() =>
                          void runAction(
                            () => gitContinueOperation(projectPath),
                            `Continued ${status.inProgress}`,
                          )
                        }
                      >
                        Continue
                      </Button>
                    </>
                  )}
                </div>
              </div>
              {status?.conflicted.map((file) => (
                <div
                  key={file.path}
                  className="mt-2 flex items-center justify-between gap-2 rounded border bg-background/80 px-2 py-1 text-xs"
                >
                  <span className="min-w-0 truncate font-mono">{file.path}</span>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-5 px-1.5 text-[10px]"
                      disabled={busy}
                      onClick={() =>
                        void runAction(() =>
                          gitResolveConflict(projectPath, file.path, "ours"),
                        )
                      }
                    >
                      Ours
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-5 px-1.5 text-[10px]"
                      disabled={busy}
                      onClick={() =>
                        void runAction(() =>
                          gitResolveConflict(projectPath, file.path, "theirs"),
                        )
                      }
                    >
                      Theirs
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-5 px-1.5 text-[10px]"
                      disabled={busy}
                      onClick={() =>
                        void runAction(() =>
                          gitResolveConflict(projectPath, file.path, "both"),
                        )
                      }
                    >
                      Both
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Staged Changes */}
          <div className="border-b p-2">
            <div className="flex items-center justify-between px-1 py-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Staged Changes ({status?.staged.length ?? 0})
              </span>
              {(status?.staged.length ?? 0) > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-5 px-1.5 text-[11px]"
                  disabled={busy}
                  onClick={() => void runAction(() => gitUnstageAll(projectPath))}
                >
                  Unstage All
                </Button>
              )}
            </div>
            {status?.staged.map((file) => (
              <div
                key={`staged:${file.path}`}
                className={`flex items-center justify-between gap-2 rounded px-1.5 py-1 text-xs hover:bg-accent/50 ${
                  selectedDiffTarget?.path === file.path && selectedDiffTarget.staged
                    ? "bg-accent"
                    : ""
                }`}
              >
                <button
                  type="button"
                  onClick={() => void loadFileDiff(file.path, true, false)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  <span className="w-3 shrink-0 font-mono text-[10px] uppercase text-emerald-600">
                    {file.status[0]}
                  </span>
                  <span className="truncate font-mono">{file.path}</span>
                </button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-5 w-5 p-0"
                  aria-label={`Unstage ${file.path}`}
                  disabled={busy}
                  onClick={() =>
                    void runAction(() => gitUnstageFile(projectPath, file.path))
                  }
                >
                  <Minus className="size-3" />
                </Button>
              </div>
            ))}
          </div>

          {/* Working Tree Changes */}
          <div className="border-b p-2">
            <div className="flex items-center justify-between px-1 py-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Changes ({workingChanges.length})
              </span>
              {workingChanges.length > 0 && (
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-5 px-1.5 text-[11px]"
                    disabled={busy}
                    onClick={() => void runAction(() => gitStageAll(projectPath))}
                  >
                    Stage All
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-5 px-1.5 text-[11px] text-destructive"
                    disabled={busy}
                    onClick={() => setDiscardTarget({ kind: "all" })}
                  >
                    Discard All
                  </Button>
                </div>
              )}
            </div>
            {workingChanges.map((file) => (
              <div
                key={`unstaged:${file.path}`}
                className={`flex items-center justify-between gap-2 rounded px-1.5 py-1 text-xs hover:bg-accent/50 ${
                  selectedDiffTarget?.path === file.path && !selectedDiffTarget.staged
                    ? "bg-accent"
                    : ""
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    void loadFileDiff(file.path, false, file.untracked)
                  }
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  <span className="w-3 shrink-0 font-mono text-[10px] uppercase text-amber-600">
                    {file.untracked ? "?" : file.status[0]}
                  </span>
                  <span className="truncate font-mono">{file.path}</span>
                </button>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-5 w-5 p-0"
                    aria-label={`Stage ${file.path}`}
                    disabled={busy}
                    onClick={() =>
                      void runAction(() => gitStageFile(projectPath, file.path))
                    }
                  >
                    <Plus className="size-3" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-5 w-5 p-0 text-muted-foreground hover:text-destructive"
                    aria-label={`Discard ${file.path}`}
                    disabled={busy}
                    onClick={() =>
                      setDiscardTarget({
                        kind: "file",
                        path: file.path,
                        untracked: file.untracked,
                      })
                    }
                  >
                    {file.untracked ? (
                      <Trash2 className="size-3" />
                    ) : (
                      <RotateCcw className="size-3" />
                    )}
                  </Button>
                </div>
              </div>
            ))}
          </div>

          {/* Inline Diff & Hunk Staging */}
          {selectedDiffTarget && (
            <div className="space-y-2 p-3">
              <div className="flex items-center justify-between">
                <span className="truncate font-mono text-[11px] font-medium">
                  {selectedDiffTarget.staged ? "STAGED: " : "CHANGES: "}
                  {selectedDiffTarget.path}
                </span>
              </div>
              {hunks.length > 0 ? (
                hunks.map((hunk, i) => (
                  <div key={`${hunk.header}-${i}`} className="space-y-1">
                    {!selectedDiffTarget.untracked && (
                      <div className="flex items-center justify-between gap-2 rounded bg-muted/50 px-2 py-1">
                        <span className="truncate font-mono text-[10px] text-muted-foreground">
                          {hunk.header}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          {selectedDiffTarget.staged ? (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-5 px-1.5 text-[10px]"
                              disabled={busy}
                              onClick={() =>
                                void runAction(() =>
                                  gitApplyHunk(projectPath, hunk.patch, true, true),
                                )
                              }
                            >
                              Unstage Hunk
                            </Button>
                          ) : (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-5 px-1.5 text-[10px]"
                                disabled={busy}
                                onClick={() =>
                                  void runAction(() =>
                                    gitApplyHunk(projectPath, hunk.patch, true, false),
                                  )
                                }
                              >
                                Stage Hunk
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-5 px-1.5 text-[10px] text-destructive"
                                disabled={busy}
                                onClick={() =>
                                  void runAction(() =>
                                    gitApplyHunk(projectPath, hunk.patch, false, true),
                                  )
                                }
                              >
                                Discard Hunk
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                    <DiffBlock diff={hunk.body} />
                  </div>
                ))
              ) : (
                <p className="text-xs text-muted-foreground">No diff content.</p>
              )}
            </div>
          )}
        </div>
      )}

      <AlertDialog
        open={discardTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDiscardTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {discardTarget?.kind === "all"
                ? "Discard all working tree changes?"
                : `Discard changes to ${discardTarget?.path}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes unstaged edits from your working tree and cannot be undone via Git reflog.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const target = discardTarget;
                setDiscardTarget(null);
                if (!target) return;
                if (target.kind === "all") {
                  void runAction(() => gitDiscardAll(projectPath), "Discarded all changes");
                } else {
                  void runAction(
                    () => gitDiscardFile(projectPath, target.path, target.untracked),
                    `Discarded ${target.path}`,
                  );
                }
              }}
            >
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
