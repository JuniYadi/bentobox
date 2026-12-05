import { useEffect, useState } from "react";
import type { DbEvent } from "../../../src-tauri/src/db/api";
import type { PlanTask } from "../session/types";
import { Card } from "../../components/ui/card";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { progressElapsed, taskEvents } from "./timeline";
import { HandoffModal, type HandoffSelection } from "../handoff/HandoffModal";
import type { DetectedHarness, ModelCatalog } from "../agent/api";

/** @adr ADR-0035.D1 */
export interface SubAgentCardProps {
  task: PlanTask;
  events?: DbEvent[] | null;
  onOpen: () => void;
  onStop?: (taskId: string) => void;
  stopping?: boolean;
  onHandoff?: (task: PlanTask) => void;
  onSubmitHandoff?: (selection: HandoffSelection) => Promise<void>;
  sourceSessionId?: number;
  sessions?: { id: number; title: string }[];
  harnesses?: DetectedHarness[];
  catalogs?: Record<string, ModelCatalog | "loading" | "error">;
  onProbe?: (harness: string) => void;
  workspaceRoot?: string;
}

/** @adr ADR-0035.D1 */
/** @adr ADR-0038.D1 */
/** @adr ADR-0053.D1 */
export function SubAgentCard({ task, events, onOpen, onStop, stopping, onHandoff, onSubmitHandoff, sourceSessionId, sessions, harnesses, catalogs, onProbe }: SubAgentCardProps) {
  const [handoffSource, setHandoffSource] = useState<{ sessionId: number | undefined; taskId: string; status: PlanTask["status"] } | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => { setHandoffSource(null); }, [sourceSessionId, task.id, task.status]);
  useEffect(() => {
    if (task.status !== "running") return;
    const interval = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(interval);
  }, [task.status]);
  const allEvents = events ?? [];
  const relevant = taskEvents(allEvents, task);
  const elapsed = progressElapsed(allEvents, task, Date.now());

  let planProgress: { done: number; total: number } | null = null;
  let seenPlan = false;
  let nowWork: string | null = null;
  const seenTools = new Set<string>();

  for (let i = relevant.length - 1; i >= 0; i--) {
    const e = relevant[i];
    if (!seenPlan && e.kind === "plan_update") {
      const p = e.payload as Record<string, unknown> | null;
      if (p && Array.isArray(p.entries)) {
        seenPlan = true;
        const total = p.entries.length;
        const done = p.entries.filter((entry: { status?: string }) => entry.status === "completed").length;
        if (total > 0) planProgress = { done, total };
      }
    }
    if (!nowWork && task.status === "running" && e.kind === "tool_call") {
      const p = e.payload as Record<string, unknown> | null;
      if (!p) continue;
      const id = String(p.tool_call_id ?? e.id);
      if (seenTools.has(id)) continue;
      seenTools.add(id);
      if (p.status === "in_progress") {
        const tool = (p.tool as string) || (p.name as string) || "Tool";
        const target = (p.target as string) || "";
        nowWork = target ? `${tool} ${target}` : tool;
      }
    }
  }

  return (
    <Card role="button" tabIndex={0} onClick={onOpen} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onOpen(); } }} className="flex cursor-pointer flex-col gap-2 p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium">{task.title}</span>
          <Badge variant="outline" className="text-xs">
            {task.team}
          </Badge>
          <span className="text-xs text-muted-foreground">{task.harness}</span>
        </div>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span
            className={`size-2 rounded-full ${
              task.status === "running"
                ? "animate-pulse bg-success"
                : task.status === "failed"
                ? "bg-danger"
                : task.status === "cancelled"
                ? "bg-warning"
                : task.status === "completed"
                ? "bg-success"
                : "bg-muted-foreground"
            }`}
          />
          <span className="capitalize">{task.status}</span>
          {elapsed && <time className="ml-1 font-mono text-muted-foreground">{elapsed}</time>}
        </div>
      </div>

      {planProgress && (
        <div className="space-y-1 text-xs text-muted-foreground">
          <div className="flex items-center justify-between gap-2"><span>Plan progress</span><span>{planProgress.done} of {planProgress.total}</span></div>
          <progress aria-label="Plan progress" className="h-1.5 w-full accent-primary" value={planProgress.done} max={planProgress.total} />
        </div>
      )}

      {nowWork && (
        <div className="text-xs text-muted-foreground truncate">
          <span>Now: </span>
          <span className="text-foreground">{nowWork}</span>
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1 text-xs">
        <div className="flex items-center gap-1.5">
          {task.status === "running" && onStop && (
            <Button type="button" variant="destructive" size="sm" className="h-7 text-xs" disabled={stopping} onClick={(event) => { event.stopPropagation(); onStop(task.id); }}>
              {stopping ? "Stopping…" : "Stop"}
            </Button>
          )}
          {(task.status === "review" || task.status === "completed") && (
            <Button type="button" variant="outline" size="sm" className="h-7 text-xs" data-feature="WT-11" onClick={(event) => { event.stopPropagation(); setHandoffSource({ sessionId: sourceSessionId, taskId: task.id, status: task.status }); onHandoff?.(task); }}>
              Hand off…
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={(event) => { event.stopPropagation(); onOpen(); }}>
            Open agent
          </Button>
        </div>
      </div>
      {handoffSource && handoffSource.sessionId === sourceSessionId && handoffSource.taskId === task.id && handoffSource.status === task.status && <HandoffModal
        task={task}
        isOpen
        onClose={() => setHandoffSource(null)}
        sourceSessionId={sourceSessionId}
        sessions={sessions}
        harnesses={harnesses}
        catalogs={catalogs}
        onProbe={onProbe}
        onSubmit={onSubmitHandoff}
      />}
    </Card>
  );
}
