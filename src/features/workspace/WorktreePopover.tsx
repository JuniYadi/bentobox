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
  listSessionWorktrees,
  getWorktreeDiff,
  mergeWorktree,
  openWorktreeInEditor,
  worktreeEditorAvailable,
  type EditorBlock,
  type EditorStatus,
  discardWorktreeWithBackup,
  getRepoBranch,
  worktreeAdoptionCandidates,
  adoptWorktree,
  type AdoptionCandidate,
  type Worktree,
  type WorktreeDiffSummary,
} from "@/features/workspace/api";
import type { PlanTask } from "@/features/session/types";

/** @adr ADR-0038.D2 */
export interface WorktreePopoverProps {
  repoPath?: string;
  sessionId?: number;
  baseBranch?: string;
  tasks?: PlanTask[];
  worktreeEnabled?: boolean;
  onViewDiff?: (taskId: string, baseBranch: string) => void;
  refreshToken?: number;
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
const EMPTY_WORKTREES: Worktree[] = [];


const EDITOR_REASONS: Record<EditorBlock, string> = {
  no_editor: "Set an editor in Settings, General",
  editor_missing: "The configured editor was not found. Check Settings, General",
  invalid_worktree: "This worktree can no longer be opened",
};

const EVIDENCE_LABELS: Record<AdoptionCandidate["evidenceKind"], string> = {
  markerless: "No ownership marker found",
  interrupted: "Previous adoption was interrupted",
  priorRevision: "Marker belongs to a prior plan revision",
  legacyIncarnationUnknown: "Legacy marker with unknown session incarnation",
  unknown: "Unknown (inspection failed)",
};

function AdoptionEvidence({ candidate }: { candidate: AdoptionCandidate }) {
  return (
    <dl className="grid gap-1 break-all text-xs">
      <div><dt className="inline font-medium">Repository: </dt><dd className="inline">{candidate.repository || "Unavailable"}</dd></div>
      <div><dt className="inline font-medium">Session: </dt><dd className="inline">{candidate.sessionTitle} (ID: {candidate.sessionId})</dd></div>
      <div><dt className="inline font-medium">Task: </dt><dd className="inline">{candidate.taskTitle} (ID: {candidate.taskId}; status: {candidate.taskStatus})</dd></div>
      <div><dt className="inline font-medium">Current plan revision: </dt><dd className="inline">{candidate.revision}</dd></div>
      <div><dt className="inline font-medium">Path: </dt><dd className="inline">{candidate.path || "Unavailable"}</dd></div>
      <div><dt className="inline font-medium">Branch: </dt><dd className="inline">{candidate.branch || "Unavailable"}</dd></div>
      <div><dt className="inline font-medium">Instance: </dt><dd className="inline">{candidate.instance || "Unavailable"}</dd></div>
      <div><dt className="inline font-medium">HEAD: </dt><dd className="inline">{candidate.head || "Unavailable"}</dd></div>
      <div><dt className="inline font-medium">Baseline: </dt><dd className="inline">{candidate.baseline || "Unavailable"} (source: {candidate.baselineSource})</dd></div>
      <div><dt className="inline font-medium">Dirty: </dt><dd className="inline">{candidate.evidenceKind === "unknown" ? "Unavailable" : candidate.dirty ? "Yes" : "No"}</dd></div>
      <div><dt className="inline font-medium">Commits ahead: </dt><dd className="inline">{candidate.evidenceKind === "unknown" ? "Unavailable" : candidate.ahead}</dd></div>
      <div><dt className="inline font-medium">Ownership evidence: </dt><dd className="inline">{EVIDENCE_LABELS[candidate.evidenceKind]}</dd></div>
      <div><dt className="inline font-medium">Evidence revision: </dt><dd className="inline">{candidate.evidenceRevision ?? (candidate.evidenceKind === "unknown" ? "Unavailable" : "None")}</dd></div>
      <div><dt>Competing sessions and tasks:</dt><dd>
        {candidate.contenders.length === 0 ? "None" : (
          <ul className="list-inside list-disc">
            {candidate.contenders.map((contender, index) => (
              <li key={`${contender.sessionId}-${contender.taskId}-${index}`}>
                {contender.sessionTitle} (session ID: {contender.sessionId}) — {contender.taskTitle} (task ID: {contender.taskId}; status: {contender.taskStatus})
              </li>
            ))}
          </ul>
        )}
      </dd></div>
    </dl>
  );
}

/** @adr ADR-0038.D2 */
export function WorktreePopover({
  repoPath,
  sessionId,
  baseBranch,
  tasks = [],
  worktreeEnabled,
  onViewDiff,
  refreshToken,
  onNotice,
  isOpen,
  onClose,
  onToggle,
}: WorktreePopoverProps) {
  const [worktreeList, setWorktreeList] = useState<{ key: string; worktrees: Worktree[] } | null>(null);
  const [editorStatuses, setEditorStatuses] = useState<Record<string, EditorStatus>>({});
  const [summaryList, setSummaryList] = useState<{ key: string; summaries: Record<string, WorktreeDiffSummary> } | null>(null);
  const [loading, setLoading] = useState(false);
  const [mergeConfirmTaskId, setMergeConfirmTaskId] = useState<string | null>(null);
  const [discardConfirmTaskId, setDiscardConfirmTaskId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [resolvedBaseBranch, setResolvedBaseBranch] = useState(baseBranch ?? "");
  const [expandedDiffTaskId, setExpandedDiffTaskId] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<AdoptionCandidate[]>([]);
  const [adoptionCandidate, setAdoptionCandidate] = useState<AdoptionCandidate | null>(null);
  const [affirmed, setAffirmed] = useState(false);
  const [adopting, setAdopting] = useState(false);
  const candidateRequest = useRef(0);
  const popoverRef = useRef<HTMLDivElement>(null);
  const worktreeRequest = useRef(0);
  const [badgeWorktrees, setBadgeWorktrees] = useState<{ key: string; worktrees: Worktree[] } | null>(null);
  const badgeRequest = useRef(0);
  const taskStates = tasks.map((task) => `${task.id}:${task.status}`).join("|");
  const badgeKey = JSON.stringify([repoPath, sessionId, worktreeEnabled]);
  const identity = JSON.stringify([repoPath, sessionId]);
  const currentIdentity = useRef(identity);
  currentIdentity.current = identity;
  const worktrees = worktreeList?.key === identity ? worktreeList.worktrees : EMPTY_WORKTREES;
  const rowSummaries = summaryList?.key === identity ? summaryList.summaries : {};

  useEffect(() => {
    setMergeConfirmTaskId(null);
    setDiscardConfirmTaskId(null);
  }, [identity]);

  useEffect(() => {
    let current = true;
    const request = ++badgeRequest.current;
    if (!repoPath || sessionId == null || worktreeEnabled === false) setBadgeWorktrees(null);
    if (repoPath && sessionId != null && worktreeEnabled !== false) {
      void listSessionWorktrees(repoPath, sessionId).then((worktrees) => {
        if (current && request === badgeRequest.current) setBadgeWorktrees({ key: badgeKey, worktrees });
      }).catch(() => { /* Keep the last successful result for this session. */ });
    }
    return () => { current = false; };
  }, [repoPath, sessionId, worktreeEnabled, refreshToken, taskStates, badgeKey]);

  const sessionWorktrees = badgeWorktrees?.key === badgeKey ? badgeWorktrees.worktrees : [];
  const runningTasks = tasks.filter((task) => task.status === "running");
  const primaryTask = (runningTasks.length ? runningTasks : tasks)
    .find((task) => sessionWorktrees.some((worktree) => worktree.taskId === task.id && worktree.branch));
  const actualBranch = sessionWorktrees.find((worktree) => worktree.taskId === primaryTask?.id)?.branch;

  useEffect(() => {
    if (baseBranch) { setResolvedBaseBranch(baseBranch); return; }
    let active = true;
    setResolvedBaseBranch("");
    if (repoPath) {
      void getRepoBranch(repoPath)
        .then((branch) => { if (active) setResolvedBaseBranch(branch); })
        .catch((error) => { if (active) setActionError(`Could not determine repository branch: ${String(error)}`); });
    }
    return () => { active = false; };
  }, [repoPath, baseBranch]);
  const reloadWorktrees = () => {
    const request = ++worktreeRequest.current;
    setActionError((current) => current?.startsWith("Could not load worktrees:") || current?.startsWith("Could not load diff for ") ? null : current);
    if (!repoPath || sessionId == null || !resolvedBaseBranch) { setLoading(false); return; }
    const badgeGeneration = ++badgeRequest.current;
    setLoading(true);
    listSessionWorktrees(repoPath, sessionId)
      .then(async (wts) => {
        if (request !== worktreeRequest.current) return;
        setWorktreeList({ key: identity, worktrees: wts });
        if (badgeGeneration === badgeRequest.current && worktreeEnabled !== false) setBadgeWorktrees({ key: badgeKey, worktrees: wts });
        const summaries: Record<string, WorktreeDiffSummary> = {};
        for (const wt of wts) {
          const tId = wt.taskId || (wt.branch ? wt.branch.replace("bentobox/", "") : null);
          if (tId) {
            try {
              const diff = await getWorktreeDiff(repoPath, sessionId, tId, resolvedBaseBranch);
              summaries[tId] = diff;
            } catch (error) {
              if (request === worktreeRequest.current) setActionError(`Could not load diff for ${tId}: ${String(error)}`);
            }
          }
        }
        if (request !== worktreeRequest.current) return;
        setSummaryList({ key: identity, summaries });
        setLoading(false);
      })
      .catch((error) => { if (request === worktreeRequest.current) { setActionError(`Could not load worktrees: ${String(error)}`); setLoading(false); } });
  };

  const reloadCandidates = () => {
    const request = ++candidateRequest.current;
    if (sessionId == null || !resolvedBaseBranch) { setCandidates([]); return; }
    void worktreeAdoptionCandidates(sessionId, resolvedBaseBranch)
      .then((result) => { if (request === candidateRequest.current) { setCandidates(result); setActionError((current) => current?.startsWith("Could not load adoption candidates:") ? null : current); } })
      .catch((error) => {
        if (request === candidateRequest.current) {
          setCandidates([]);
          setActionError(`Could not load adoption candidates: ${String(error)}`);
        }
      });
  };

  useEffect(() => {
    setActionError(null);
    setExpandedDiffTaskId(null);
    setEditorStatuses({});
    setCandidates([]);
    setAdoptionCandidate(null);
    setAffirmed(false);
    if (isOpen && repoPath) reloadCandidates();
    return () => { candidateRequest.current++; };
  }, [isOpen, repoPath, sessionId, resolvedBaseBranch]);

  useEffect(() => {
    setLoading(false);
    if (isOpen && repoPath) reloadWorktrees();
    return () => { worktreeRequest.current++; };
  }, [isOpen, repoPath, sessionId, resolvedBaseBranch, refreshToken]);
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setEditorStatuses({});
    for (const worktree of worktrees) {
      const taskId = worktree.taskId ?? worktree.branch?.replace(/^bentobox\//, "");
      if (sessionId == null || !taskId) continue;
      void worktreeEditorAvailable(sessionId, taskId).then((status) => {
        if (active) setEditorStatuses((current) => ({ ...current, [worktree.path]: status }));
      }).catch((error: unknown) => {
        if (active) setActionError(`Could not check editor availability: ${String(error)}`);
      });
    }
    return () => { active = false; };
  }, [isOpen, worktrees, sessionId]);
  // Handle escape and outside-click
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't close popover on Escape if confirmation dialog is open
      if (e.key === "Escape" && mergeConfirmTaskId === null && discardConfirmTaskId === null && adoptionCandidate === null) {
        onClose();
      }
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node) &&
        mergeConfirmTaskId === null &&
        discardConfirmTaskId === null &&
        adoptionCandidate === null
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
  }, [isOpen, onClose, mergeConfirmTaskId, discardConfirmTaskId, adoptionCandidate]);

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
    if (!repoPath || sessionId == null || !resolvedBaseBranch) return;
    const actionIdentity = identity;
    try {
      setActionError(null);
      const res = await mergeWorktree(repoPath, sessionId, taskId, resolvedBaseBranch);
      if (currentIdentity.current !== actionIdentity) return;
      if (!res.success) {
        setActionError(`Merge conflict/error: ${res.message}`);
      } else {
        onNotice?.(`Merged ${taskId} into ${resolvedBaseBranch}`);
        setMergeConfirmTaskId(null);
        reloadWorktrees();
      }
    } catch (e) {
      if (currentIdentity.current === actionIdentity) setActionError(`Merge failed: ${String(e)}`);
    }
  };

  const handleDiscard = async (taskId: string) => {
    if (!repoPath || sessionId == null) return;
    const actionIdentity = identity;
    try {
      setActionError(null);
      await discardWorktreeWithBackup(repoPath, sessionId, taskId);
      if (currentIdentity.current !== actionIdentity) return;
      setDiscardConfirmTaskId(null);
      onNotice?.(`Discarded worktree for ${taskId} (backup saved)`);
      reloadWorktrees();
    } catch (e) {
      if (currentIdentity.current === actionIdentity) setActionError(`Discard failed: ${String(e)}`);
    }
  };

  const handleOpenEditor = async (taskId: string, branchName: string) => {
    try {
      setActionError(null);
      if (sessionId == null) throw new Error("No session selected");
      await openWorktreeInEditor(sessionId, taskId);
      onNotice?.(`Open in editor requested for ${branchName}.`);
    } catch (e) {
      setActionError(`Could not open in editor: ${String(e)}`);
    }
  };

  const handleAdopt = async () => {
    if (!adoptionCandidate || !affirmed || adopting) return;
    const request = candidateRequest.current;
    setAdopting(true);
    setActionError(null);
    try {
      await adoptWorktree(adoptionCandidate);
    } catch (error) {
      if (request === candidateRequest.current) {
        setActionError(`Adoption failed: ${String(error)}. Review the refreshed evidence before trying again.`);
      }
    } finally {
      setAdopting(false);
      if (request === candidateRequest.current) {
        setAdoptionCandidate(null);
        setAffirmed(false);
        setCandidates([]);
        reloadCandidates();
        reloadWorktrees();
      }
    }
  };


  return (
    <div className="relative" ref={popoverRef}>
      <Button
        id="worktree-button"
        variant="outline"
        size="sm"
        data-feature="WT-2"
        title="Worktrees"
        aria-expanded={isOpen}
        aria-controls="worktree-popover"
        onClick={onToggle}
        className="inline-flex w-fit shrink-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs font-medium"
      >
        <GitBranch className="size-3.5" />
        <span className="max-lg:sr-only">{worktreeEnabled === false ? "Worktrees off" : actualBranch ? <>Worktree · <span className="font-mono">{actualBranch}</span></> : "Worktree"} ⌄</span>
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
                        +{row.diffSummary.additions} −{row.diffSummary.deletions} · {row.diffSummary.filesChanged} files{row.diffSummary.incomplete ? " (partial)" : ""}
                      </div>
                    ) : null}

                    <div className="-ml-1 flex flex-wrap gap-1 pt-1">
                      <Button
                        variant="outline"
                        size="xs"
                        data-feature="WT-3"
                        data-goto="worktree-diff"
                        disabled={!resolvedBaseBranch && !tasks.find((task) => task.id === row.taskId)?.base_branch}
                        onClick={() => {
                          if (onViewDiff) onViewDiff(row.taskId, tasks.find((task) => task.id === row.taskId)?.base_branch || resolvedBaseBranch);
                          else setExpandedDiffTaskId((curr) => (curr === row.taskId ? null : row.taskId));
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
                        onClick={() => handleOpenEditor(row.taskId, branchName)}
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
                          {row.diffSummary?.diff?.trim() ? row.diffSummary.diff : row.diffSummary?.incomplete ? "(Diff incomplete)" : "(No changes)"}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
          {candidates.length > 0 && (
            <section aria-label="Unassigned worktrees" className="mt-3 max-h-80 overflow-y-auto border-t border-border pt-2" data-feature="WT-13">
              <h3 className="text-sm font-semibold">Unassigned worktrees</h3>
              <p className="text-xs text-muted-foreground">These worktrees are not assigned. Review the evidence before choosing whether to adopt one.</p>
              {candidates.map((candidate) => (
                <div key={`${candidate.path}-${candidate.taskId}`} className="grid gap-2 border-t border-border py-2">
                  <AdoptionEvidence candidate={candidate} />
                  {candidate.blocked !== null ? (
                    <p className="text-xs text-destructive">Cannot adopt: {candidate.blocked}</p>
                  ) : (
                    <Button variant="outline" size="xs" aria-label={`Adopt ${candidate.taskTitle} (task ${candidate.taskId}, ${candidate.path})`} onClick={() => { setAffirmed(false); setAdoptionCandidate(candidate); }}>
                      Adopt {candidate.taskTitle}
                    </Button>
                  )}
                </div>
              ))}
            </section>
          )}
        </section>
      )}

      <AlertDialog open={adoptionCandidate !== null} onOpenChange={(open) => { if (!open && !adopting) { setAdoptionCandidate(null); setAffirmed(false); } }}>
        <AlertDialogContent className="max-h-[90vh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>Adopt this worktree?</AlertDialogTitle>
            <AlertDialogDescription>
              Adoption changes only BentoBox ownership metadata and its audit record. It does not change worktree files, branches, commits, or refs.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {adoptionCandidate && <AdoptionEvidence candidate={adoptionCandidate} />}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={affirmed} onChange={(event) => setAffirmed(event.target.checked)} disabled={adopting} />
            <span>I affirm this worktree belongs to the displayed session and task, including over any competing claims.</span>
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={adopting}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={!affirmed || adopting} onClick={(event) => { event.preventDefault(); void handleAdopt(); }}>
              Confirm adoption
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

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
              Are you sure you want to discard bentobox/{discardConfirmTaskId}? Make sure no other process is using it. A backup patch/bundle will be saved to your app data directory before removal.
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
