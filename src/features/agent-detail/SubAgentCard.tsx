import { useEffect, useState } from "react";
import { AlertCircleIcon, CheckIcon, Loader2Icon } from "lucide-react";
import type { DbEvent } from "../../../src-tauri/src/db/api";
import type { PlanTask } from "../session/types";
import { Subagent, SubagentActions, SubagentHeader, SubagentContent } from "../../components/agents/subagent";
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
/** @adr ADR-0059.D1 */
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
  // @adr ADR-0070.D1
  const promptEvent = relevant.filter((event) => event.kind === "user_message" && !(event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) && event.payload.synthetic === true)).sort((a, b) => a.id - b.id)[0];
  const promptPayload = promptEvent?.payload as Record<string, unknown> | null | undefined;
  const prompt = typeof promptPayload?.text === "string" ? promptPayload.text : null;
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
        const rawTarget = (p.target as string) || "";
        const target = rawTarget.startsWith("/") && !rawTarget.includes(" ")
          ? rawTarget.split("/").filter(Boolean).pop() ?? rawTarget
          : rawTarget;
        nowWork = target ? `${tool} ${target}` : tool;
      }
    }
  }

  return (
    <Subagent>
      <SubagentHeader title={task.title} team={task.team} harness={task.harness} status={task.status} elapsed={elapsed} />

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

      <SubagentContent className="ml-1.5 space-y-1 border-l border-border pl-3.5">
      {prompt && <details className="text-xs"><summary className="cursor-pointer text-muted-foreground">Prompt</summary><pre className="mt-1 whitespace-pre-wrap font-sans">{prompt}</pre></details>}
      {relevant.filter((event) => event.kind === "tool_call" || event.kind === "agent_message").map((event) => {
        const data = event.payload as Record<string, unknown> | null;
        if (event.kind === "tool_call") {
          const tool = String(data?.tool ?? data?.name ?? "Tool");
          const rawTarget = typeof data?.target === "string" ? data.target : "";
          const target = rawTarget.startsWith("/") && !rawTarget.includes(" ")
            ? rawTarget.split("/").filter(Boolean).pop() ?? rawTarget
            : rawTarget;
          const status = typeof data?.status === "string" ? data.status : "completed";
          return (
            <div key={event.id} className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {status === "in_progress" ? (
                <Loader2Icon className="size-3 shrink-0 animate-spin motion-reduce:animate-none" />
              ) : status === "failed" ? (
                <AlertCircleIcon className="size-3 shrink-0 stroke-destructive" />
              ) : (
                <CheckIcon className="size-3 shrink-0 stroke-success" />
              )}
              <span className="truncate">{target ? `${tool} ${target}` : tool}</span>
            </div>
          );
        }
        const text = typeof data?.text === "string" ? data.text : "";
        return text ? <div key={event.id} className="whitespace-pre-wrap text-xs">{text}</div> : null;
      })}
      {allEvents.filter((event) => event.kind === "subagent_result" && event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) && event.payload.plan_task_id === task.id).map((event) => {
        const data = event.payload as Record<string, unknown>;
        const result = typeof data.reply === "string" ? data.reply : typeof data.error === "string" ? data.error : null;
        return result ? <div key={event.id} className="whitespace-pre-wrap text-xs"><span className="font-medium">Result: </span>{result}</div> : null;
      })}
      </SubagentContent>
      <SubagentActions>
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
      </SubagentActions>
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
    </Subagent>
  );
}
