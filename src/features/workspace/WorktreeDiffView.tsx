import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { DiffBlock } from "@/components/agents/diff-block";
import { getWorktreeDiff, type WorktreeDiffSummary } from "./api";

/** @adr ADR-0038.D2 */
export function WorktreeDiffView({ repoPath, sessionId, taskId, baseBranch, onBack }: {
  repoPath: string;
  sessionId: number;
  taskId: string;
  baseBranch: string;
  onBack: () => void;
}) {
  const [result, setResult] = useState<{ key: string; diff?: WorktreeDiffSummary; error?: string } | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { backRef.current?.focus(); }, []);
  const key = JSON.stringify([repoPath, sessionId, taskId, baseBranch]);
  useEffect(() => {
    let current = true;
    setResult(null);
    void getWorktreeDiff(repoPath, sessionId, taskId, baseBranch).then((diff) => {
      if (current) setResult({ key, diff });
    }).catch((error: unknown) => {
      if (current) setResult({ key, error: String(error) });
    });
    return () => { current = false; };
  }, [repoPath, sessionId, taskId, baseBranch, key]);
  const visible = result?.key === key ? result : null;
  return (
    <section aria-label="Worktree diff" className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-3 border-b p-4">
        <Button ref={backRef} variant="outline" size="sm" onClick={onBack}>Back to session</Button>
        <h1 className="text-sm font-medium">Worktree diff · {taskId} against {baseBranch}</h1>
      </header>
      {!visible ? <p role="status" className="p-4 text-sm">Loading worktree diff…</p>
        : visible.error ? <p role="alert" className="p-4 text-sm text-destructive">Could not load worktree diff: {visible.error}</p>
        : visible.diff?.diff ? <div className="min-h-0 flex-1 overflow-auto p-4"><DiffBlock diff={visible.diff.diff} aria-label="Worktree diff contents" /></div>
        : visible.diff?.incomplete ? <p role="alert" className="p-4 text-sm">Worktree diff is incomplete.</p>
        : <p className="p-4 text-sm">No unmerged changes.</p>}
    </section>
  );
}
