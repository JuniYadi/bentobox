import type { DbEvent } from "../../../src-tauri/src/db/api";
import { taskEvents } from "../agent-detail/timeline";
import { useEffect, useState } from "react";
import { TraceIcon } from "../../components/ui/trace";
import { Check, Copy, GitFork } from "lucide-react";
import { listGitHubPullRequests, openGitHubUrl } from "../github/api";
import { getRepoBranch, listSessionWorktrees } from "../workspace/api";
import { copyText, lastAgentReply } from "./replies";
import type { PlanTask } from "./types";
import { changeTotals, changedFiles } from "./changes";
import { LineCounts } from "./ChangedFiles";

/** @adr ADR-0044.D1 */
export function agentElapsed(events: DbEvent[], tasks: PlanTask[], now: number): string {
  const starts = tasks.flatMap((task) => {
    const own = taskEvents(events, task).filter((event) => !(event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) && event.payload.synthetic === true));
    const messages = own.filter((event) => event.kind === "user_message").map((event) => Date.parse(event.created_at)).filter(Number.isFinite);
    const times = own.map((event) => Date.parse(event.created_at)).filter(Number.isFinite);
    return messages.length ? [Math.max(...messages)] : times.length ? [Math.min(...times)] : [];
  });
  const seconds = starts.length ? Math.max(0, Math.floor((now - Math.min(...starts)) / 1000)) : 0;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const BRANCH_REFRESH_MS = 30_000;

/** An agent is active while it runs or waits to run; everything else leaves the rail. @adr ADR-0046.D1 */
export function activeAgents(tasks: PlanTask[] | undefined, started: boolean): PlanTask[] {
  return started ? (tasks ?? []).filter((task) => task.status === "running" || task.status === "queued") : [];
}

/** An agent that left the rail's active list while the chat was open: kept visible until dismissed. @adr ADR-0053.D2 */
export function recentAgents(tasks: PlanTask[] | undefined, seenActive: ReadonlySet<string>, dismissed: ReadonlySet<string>): PlanTask[] {
  return (tasks ?? []).filter((task) => seenActive.has(task.id) && !dismissed.has(task.id) && task.status !== "running" && task.status !== "queued");
}

const RECENT_LABEL: Partial<Record<PlanTask["status"], string>> = { completed: "DONE", cancelled: "STOPPED", failed: "FAILED", review: "REVIEW" };
const RECENT_FILES = 5;

/** The files an agent changed in its latest turn (events after its last user message). */
function turnChanges(events: DbEvent[], task: PlanTask) {
  const own = taskEvents(events, task);
  const lastUser = own.filter((event) => event.kind === "user_message").reduce((max, event) => Math.max(max, event.id), 0);
  return changedFiles(own, lastUser);
}

interface BranchInfo { branches: Record<string, string>; fallback: string | null; prs: Record<string, { number: number; url: string }> }

/**
 * Branch per agent (its worktree branch, else the repository's current branch) and the open pull request for each branch.
 * Both lookups are best effort: a missing worktree, `gh` or network leaves the field out and never blocks the rail.
 * @adr ADR-0046.D1
 */
export function useAgentBranches(repoPath: string | undefined, sessionId: number | undefined, active: boolean): BranchInfo {
  const [info, setInfo] = useState<BranchInfo>({ branches: {}, fallback: null, prs: {} });
  useEffect(() => {
    if (!active || !repoPath || sessionId === undefined) return;
    let cancelled = false;
    const load = async () => {
      const [trees, repoBranch, prs] = await Promise.allSettled([listSessionWorktrees(repoPath, sessionId), getRepoBranch(repoPath), listGitHubPullRequests(repoPath, undefined, "open", false)]);
      if (cancelled) return;
      const branches: Record<string, string> = {};
      if (trees.status === "fulfilled") for (const tree of trees.value) if (tree.taskId && tree.branch) branches[tree.taskId] = tree.branch;
      const byBranch: BranchInfo["prs"] = {};
      if (prs.status === "fulfilled") for (const pr of prs.value) if (pr.headRefName) byBranch[pr.headRefName] = { number: pr.number, url: pr.url };
      setInfo({ branches, fallback: repoBranch.status === "fulfilled" ? repoBranch.value : null, prs: byBranch });
    };
    void load();
    const timer = window.setInterval(() => void load(), BRANCH_REFRESH_MS);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [active, repoPath, sessionId]);
  return info;
}

/** The floating list of agents that are running or queued right now; finished and stopped agents are hidden. @adr ADR-0046.D1 @adr ADR-0059.D1 */
export function AgentRail({ active, events, now, repoPath, sessionId, onOpenAgent, onStop, onFork, onCopyReply, recent = [], onDismiss }: {
  active: PlanTask[];
  recent?: PlanTask[];
  onDismiss?: (id: string) => void;
  events: DbEvent[];
  now: number;
  repoPath?: string;
  sessionId?: number;
  onOpenAgent: (id: string) => void;
  onStop?: (id: string) => void;
  onFork?: (id: string) => void;
  onCopyReply?: (text: string) => Promise<boolean>;
}) {
  const { branches, fallback, prs } = useAgentBranches(repoPath, sessionId, active.length > 0);
  const [copyResult, setCopyResult] = useState<{ id: string; ok: boolean } | null>(null);
  if (active.length === 0 && recent.length === 0) return null;
  const changesFor = (task: PlanTask) => {
    const files = turnChanges(events, task);
    if (files.length === 0) return null;
    const totals = changeTotals(files);
    return <div data-feature="CHAT2-14" className="mt-1 pl-4 text-meta text-muted-foreground">
      <div className="flex justify-between"><span>Changes ({files.length})</span><LineCounts additions={totals.additions} deletions={totals.deletions} /></div>
      <ul>{files.slice(0, RECENT_FILES).map((file) => <li key={file.path} className="flex justify-between gap-2 font-mono"><span className="truncate" title={file.path}>{file.path.split("/").pop()}</span><span className="shrink-0"><LineCounts additions={file.additions} deletions={file.deletions} /></span></li>)}</ul>
      {files.length > RECENT_FILES && <div>+{files.length - RECENT_FILES} more</div>}
    </div>;
  };
  return <aside aria-label="Agents" data-feature="CHAT-RAIL" className="m-3 ml-0 w-[296px] shrink-0 self-start max-h-[40%] flex flex-col rounded-lg border bg-surface">
    <div className="border-b px-3 py-2 text-xs font-medium">{active.length > 0 ? `Active agents · ${active.length}` : `Agents · ${recent.length} recent`}</div>
    <ul className="min-h-0 overflow-y-auto p-1.5">
      {active.map((task) => {
        const branch = branches[task.id] ?? (task.worktree ? null : fallback);
        const pr = branch ? prs[branch] : undefined;
        const reply = lastAgentReply(events, task);
        return <li key={task.id} data-slot="subagent" className="rounded-md px-2 py-1.5 hover:bg-surface-elevated">
          <div className="flex items-center gap-2">
            <TraceIcon><span aria-hidden="true" className={`size-2 rounded-full ${task.status === "running" ? "animate-pulse bg-warning" : "bg-muted-foreground"}`} /></TraceIcon>
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpenAgent(task.id)}>
              <span className="block truncate text-xs font-medium">{task.title}</span>
              <span className="block truncate text-meta text-muted-foreground">{task.harness}{task.model ? `/${task.model}` : ""}</span>
            </button>
            <button type="button" className="rounded border px-1.5 text-meta" onClick={() => onStop?.(task.id)}>Stop</button>
          </div>
          <div className="mt-1 flex items-center gap-1.5 pl-4 text-meta text-muted-foreground">
            <span>{task.status === "running" ? "Running" : "Queued"}</span>
            <span aria-hidden="true">·</span>
            <time>{agentElapsed(events, [task], now)}</time>
            {branch && <><span aria-hidden="true">·</span><span className="min-w-0 truncate font-mono" title={branch} aria-label={`Branch ${branch}`}>{branch}</span></>}
            {pr && <a href={pr.url} className="ml-auto shrink-0 underline" onClick={(event) => { event.preventDefault(); void openGitHubUrl(pr.url); }}>PR #{pr.number}</a>}
          </div>
          {changesFor(task)}
          {(reply || onFork) && <div className="mt-1 flex items-center gap-1 pl-4 text-meta">
            {reply && <button type="button" aria-label={copyResult?.id === task.id && !copyResult.ok ? `Copy unavailable for ${task.title}` : `Copy reply from ${task.title}`} title={copyResult?.id === task.id && !copyResult.ok ? "Copy unavailable" : "Copy reply"} className="inline-flex items-center gap-1 rounded border px-1.5 hover:bg-surface" onClick={async () => { const ok = await (onCopyReply ?? copyText)(reply); setCopyResult({ id: task.id, ok }); }}>{copyResult?.id === task.id && copyResult.ok ? <Check className="size-3" aria-hidden="true" /> : <Copy className="size-3" aria-hidden="true" />}{copyResult?.id === task.id ? (copyResult.ok ? "Copied" : "Copy unavailable") : "Copy"}</button>}
            {onFork && <button type="button" aria-label={`New session from ${branch ?? "this agent"}`} title={branch ? `New session from ${branch}` : "New session from this agent's branch"} disabled={!branch} className="inline-flex items-center gap-1 rounded border px-1.5 hover:bg-surface disabled:opacity-50" onClick={() => onFork(task.id)}><GitFork className="size-3" aria-hidden="true" />New session</button>}
          </div>}
        </li>;
      })}
      {recent.map((task) => <li key={task.id} data-recent="true" data-slot="subagent" className="rounded-md px-2 py-1.5 hover:bg-surface-elevated">
        <div className="flex items-center gap-2">
          <TraceIcon><span aria-hidden="true" className={`size-2 rounded-full ${task.status === "completed" ? "bg-success" : task.status === "failed" ? "bg-destructive" : "bg-warning"}`} /></TraceIcon>
          <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpenAgent(task.id)}>
            <span className="block truncate text-xs font-medium">{task.title}</span>
            <span className="block truncate text-meta text-muted-foreground">{task.harness}{task.model ? `/${task.model}` : ""}</span>
          </button>
          <button type="button" aria-label={`Dismiss ${task.title}`} className="rounded border px-1.5 text-meta" onClick={() => onDismiss?.(task.id)}>×</button>
        </div>
        <div className="mt-1 flex items-center gap-1.5 pl-4 text-meta text-muted-foreground">
          <span className="rounded border px-1 font-mono">{RECENT_LABEL[task.status] ?? task.status.toUpperCase()}</span>
          <span aria-hidden="true">·</span>
          <time>{agentElapsed(events, [task], now)}</time>
        </div>
        {changesFor(task)}
      </li>)}
    </ul>
  </aside>;
}
