import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { DiffBlock } from "@/components/agents/diff-block";
import { Button } from "@/components/ui/button";
import {
  gitCommitDetail,
  gitCommitFileDiff,
  gitLogGraph,
  type GitCommitDetail,
  type GitGraphCommit,
} from "./api";

export interface GitTreeViewProps {
  repoPath: string;
  active: boolean;
  refreshSignal: number;
}

/** Compact commit/branch/worktree graph and commit inspector for the right panel. @adr ADR-0078.D1 */
export function GitTreeView({ repoPath, active, refreshSignal }: GitTreeViewProps) {
  const [allBranches, setAllBranches] = useState(true);
  const [commits, setCommits] = useState<GitGraphCommit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [detail, setDetail] = useState<GitCommitDetail | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileDiff, setFileDiff] = useState<string | null>(null);

  const loadGraph = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await gitLogGraph(repoPath, allBranches, 60);
      setCommits(list);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [repoPath, allBranches]);

  useEffect(() => {
    if (active) void loadGraph();
  }, [active, refreshSignal, loadGraph]);

  const handleSelectCommit = async (hash: string) => {
    if (!hash) return;
    setSelectedHash(hash);
    setSelectedFile(null);
    setFileDiff(null);
    try {
      const d = await gitCommitDetail(repoPath, hash);
      setDetail(d);
    } catch (e) {
      setError(String(e));
    }
  };

  const handleViewFile = async (hash: string, path: string) => {
    setSelectedFile(path);
    try {
      const diff = await gitCommitFileDiff(repoPath, hash, path);
      setFileDiff(diff);
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex items-center justify-between border-b px-3 py-1.5">
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant={allBranches ? "secondary" : "ghost"}
            className="h-6 px-2 text-[11px]"
            onClick={() => setAllBranches(true)}
          >
            All Branches
          </Button>
          <Button
            size="sm"
            variant={!allBranches ? "secondary" : "ghost"}
            className="h-6 px-2 text-[11px]"
            onClick={() => setAllBranches(false)}
          >
            Current
          </Button>
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 w-6 p-0"
          aria-label="Refresh git tree"
          onClick={() => void loadGraph()}
        >
          <RefreshCw className={`size-3 ${loading ? "animate-spin" : ""}`} />
        </Button>
      </div>

      {error && (
        <div className="border-b bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          {error}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto divide-y">
        {commits.length === 0 && !loading ? (
          <p className="p-4 text-xs text-muted-foreground">No commits found.</p>
        ) : (
          commits.map((c, idx) => {
            const clickable = Boolean(c.hash);
            const selected = clickable && c.hash === selectedHash;
            return (
              <div
                key={`${c.hash || "graph"}-${idx}`}
                onClick={() => clickable && void handleSelectCommit(c.hash)}
                className={`flex items-start gap-2 px-3 py-1.5 text-xs ${
                  clickable ? "cursor-pointer hover:bg-accent/50" : "opacity-75"
                } ${selected ? "bg-accent" : ""}`}
              >
                <span className="shrink-0 whitespace-pre font-mono text-[11px] text-muted-foreground">
                  {c.graph}
                </span>
                {clickable && (
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{c.subject}</span>
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {c.relativeTime}
                      </span>
                    </div>
                    {(c.refs.length > 0 || c.worktrees.length > 0) && (
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        {c.refs.map((r) => (
                          <span
                            key={r}
                            className="rounded border bg-muted px-1 py-0 font-mono text-[10px]"
                          >
                            {r}
                          </span>
                        ))}
                        {c.worktrees.map((wt) => (
                          <span
                            key={wt}
                            className="rounded border border-primary/40 bg-primary/10 px-1 py-0 font-mono text-[10px] text-primary"
                          >
                            wt:{wt}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {detail && (
        <div className="max-h-64 shrink-0 overflow-y-auto border-t bg-muted/20 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-muted-foreground">
              {detail.shortHash}
            </span>
            <span className="text-[11px] text-muted-foreground">
              {detail.author} • {detail.relativeTime}
            </span>
          </div>
          <p className="mt-1 font-medium">{detail.subject}</p>
          {detail.body && (
            <p className="mt-1 whitespace-pre-wrap text-[11px] text-muted-foreground">
              {detail.body}
            </p>
          )}
          <div className="mt-2 space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Changed Files ({detail.files.length})
            </div>
            {detail.files.map((f) => (
              <div
                key={f.path}
                className="flex items-center justify-between gap-2 rounded px-1.5 py-0.5 hover:bg-accent"
              >
                <span className="min-w-0 truncate font-mono text-[11px]">
                  <span className="mr-1.5 text-muted-foreground">{f.status}</span>
                  {f.path}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-5 px-1.5 text-[10px]"
                  onClick={() => void handleViewFile(detail.hash, f.path)}
                >
                  View
                </Button>
              </div>
            ))}
          </div>
          {fileDiff !== null && selectedFile && (
            <div className="mt-2">
              <div className="mb-1 font-mono text-[10px] text-muted-foreground">
                {selectedFile}
              </div>
              <DiffBlock diff={fileDiff} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
