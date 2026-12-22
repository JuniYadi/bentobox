import { useCallback, useEffect, useMemo, useState } from "react";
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

const LANE_COLORS = [
  "var(--lane-0)", // blue
  "var(--lane-1)", // emerald
  "var(--lane-2)", // amber
  "var(--lane-3)", // pink
  "var(--lane-4)", // violet
  "var(--lane-5)", // cyan
];

const GRAPH_WIDTH_CLASSES: Record<number, string> = {
  20: "w-[20px]",
  34: "w-[34px]",
  48: "w-[48px]",
  62: "w-[62px]",
  76: "w-[76px]",
  84: "w-[84px]",
};

interface GraphRow {
  commit: GitGraphCommit;
  col: number;
  maxCols: number;
  incomingCols: number[];
  outgoing: Array<{ fromCol: number; toCol: number; colorCol: number }>;
}

function computeGraphRows(commits: GitGraphCommit[]): GraphRow[] {
  const lanes: Array<string | null> = [];
  const rows: GraphRow[] = [];

  for (const commit of commits) {
    const incomingCols: number[] = [];
    lanes.forEach((h, idx) => {
      if (h === commit.hash) incomingCols.push(idx);
    });

    let col = incomingCols[0] ?? -1;
    if (col === -1) {
      col = lanes.indexOf(null);
      if (col === -1) {
        col = lanes.length;
        lanes.push(commit.hash);
      } else {
        lanes[col] = commit.hash;
      }
      incomingCols.push(col);
    }

    for (const ic of incomingCols) {
      lanes[ic] = null;
    }

    const outgoing: Array<{ fromCol: number; toCol: number; colorCol: number }> = [];
    lanes.forEach((h, idx) => {
      if (h !== null) {
        outgoing.push({ fromCol: idx, toCol: idx, colorCol: idx });
      }
    });

    const parents = commit.parents ?? [];
    parents.forEach((parentHash, pIdx) => {
      let targetCol = lanes.indexOf(parentHash);
      if (targetCol === -1) {
        if (pIdx === 0 && lanes[col] === null) {
          targetCol = col;
        } else {
          const empty = lanes.indexOf(null);
          targetCol = empty !== -1 ? empty : lanes.length;
        }
        lanes[targetCol] = parentHash;
      }
      outgoing.push({
        fromCol: col,
        toCol: targetCol,
        colorCol: pIdx === 0 ? col : targetCol,
      });
    });

    while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
      lanes.pop();
    }

    const maxCols = Math.max(
      1,
      col + 1,
      lanes.length,
      ...incomingCols.map((c) => c + 1),
      ...outgoing.map((e) => Math.max(e.fromCol, e.toCol) + 1),
    );

    rows.push({ commit, col, maxCols, incomingCols, outgoing });
  }

  return rows;
}

const LANE_W = 14;
const ROW_CY = 13;

/** Compact SVG commit/branch/worktree graph and commit inspector for the right panel. @adr ADR-0078.D1 */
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

  const rows = useMemo(() => computeGraphRows(commits), [commits]);
  const graphWidth = useMemo(
    () => Math.max(20, Math.min(84, Math.max(1, ...rows.map((r) => r.maxCols)) * LANE_W + 6)),
    [rows],
  );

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
        <span className="text-[11px] text-muted-foreground">
          {commits.length} commits
        </span>
      </div>

      {error && (
        <div className="border-b bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          {error}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {rows.length === 0 && !loading ? (
          <p className="p-4 text-xs text-muted-foreground">No commits found.</p>
        ) : (
          rows.map((row) => {
            const { commit, col, incomingCols, outgoing } = row;
            const selected = commit.hash === selectedHash;
            const cx = col * LANE_W + LANE_W / 2 + 2;
            const color = LANE_COLORS[col % LANE_COLORS.length];

            return (
              <div
                key={commit.hash}
                onClick={() => void handleSelectCommit(commit.hash)}
                className={`relative flex cursor-pointer items-stretch gap-1.5 px-2.5 text-xs hover:bg-accent/50 ${
                  selected ? "bg-accent" : ""
                }`}
              >
                <div className={`relative shrink-0 ${GRAPH_WIDTH_CLASSES[graphWidth] ?? "w-[84px]"}`}>
                  <svg
                    className="absolute inset-0 h-full w-full overflow-visible"
                    aria-hidden="true"
                  >
                    {incomingCols.map((ic) => {
                      const ix = ic * LANE_W + LANE_W / 2 + 2;
                      const c = LANE_COLORS[ic % LANE_COLORS.length];
                      return ix === cx ? (
                        <line
                          key={`in-${ic}`}
                          x1={ix}
                          y1={0}
                          x2={cx}
                          y2={ROW_CY}
                          stroke={c}
                          strokeWidth={1.75}
                        />
                      ) : (
                        <path
                          key={`in-${ic}`}
                          d={`M ${ix} 0 C ${ix} ${ROW_CY * 0.65}, ${cx} ${ROW_CY * 0.35}, ${cx} ${ROW_CY}`}
                          fill="none"
                          stroke={c}
                          strokeWidth={1.75}
                        />
                      );
                    })}

                    {outgoing.map((e, i) => {
                      const x1 = e.fromCol * LANE_W + LANE_W / 2 + 2;
                      const x2 = e.toCol * LANE_W + LANE_W / 2 + 2;
                      const c = LANE_COLORS[e.colorCol % LANE_COLORS.length];
                      const startY = e.fromCol === col ? ROW_CY : 0;
                      const joinY = startY + 14;
                      return x1 === x2 ? (
                        <line
                          key={`out-${i}`}
                          x1={x1}
                          y1={startY}
                          x2={x2}
                          y2="100%"
                          stroke={c}
                          strokeWidth={1.75}
                        />
                      ) : (
                        <g key={`out-${i}`}>
                          <path
                            d={`M ${x1} ${startY} C ${x1} ${startY + 9}, ${x2} ${startY + 5}, ${x2} ${joinY}`}
                            fill="none"
                            stroke={c}
                            strokeWidth={1.75}
                          />
                          <line
                            x1={x2}
                            y1={joinY}
                            x2={x2}
                            y2="100%"
                            stroke={c}
                            strokeWidth={1.75}
                          />
                        </g>
                      );
                    })}

                    <circle
                      cx={cx}
                      cy={ROW_CY}
                      r={3.5}
                      fill={color}
                      stroke="var(--background)"
                      strokeWidth={1.5}
                    />
                  </svg>
                </div>

                <div className="min-w-0 flex-1 py-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium leading-[18px]">
                      {commit.subject}
                    </span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {commit.relativeTime}
                    </span>
                  </div>
                  {(commit.refs.length > 0 || commit.worktrees.length > 0) && (
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {commit.refs.map((r) => {
                        const isHead = r.startsWith("HEAD");
                        const isRemote = r.startsWith("origin/");
                        return (
                          <span
                            key={r}
                            className={`max-w-52 truncate rounded border px-1 py-0 font-mono text-[10px] leading-4 ${
                              isHead
                                ? "border-primary/40 bg-primary/15 text-primary"
                                : isRemote
                                  ? "border-border/60 bg-muted/40 text-muted-foreground"
                                  : "bg-muted text-foreground"
                            }`}
                          >
                            {r}
                          </span>
                        );
                      })}
                      {commit.worktrees.map((wt) => (
                        <span
                          key={wt}
                          className="max-w-44 truncate rounded border border-amber-500/40 bg-amber-500/10 px-1 py-0 font-mono text-[10px] leading-4 text-amber-600 dark:text-amber-400"
                        >
                          wt:{wt}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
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
