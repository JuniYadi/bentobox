import { useEffect, useRef, useState } from "react";
import type { DbEvent } from "../../../src-tauri/src/db/api";
import type { Plan, PlanTask, Session } from "../session/types";
import type { SessionUsage } from "../usage/api";
import { getSessionUsage } from "../usage/api";
import { runnerStop } from "../runner/api";
import { openWorktreeInEditor, worktreeEditorAvailable, type EditorBlock, type EditorStatus } from "../workspace/api";
import { Button } from "../../components/ui/button";
import { numberDiff } from "./diff";
import { buildTimeline, progressElapsed, taskEvents } from "./timeline";
import { StopDialog } from "./StopDialog";
import { useModalTrap } from "./useModalTrap";

/** @adr ADR-0035.D1 */
export interface AgentRightPanelProps {
  session: Session;
  plan: Plan;
  task: PlanTask;
  events: DbEvent[] | null;
  eventsError?: string | null;
  eventsTruncated?: boolean;
  usage?: SessionUsage | null;
  onStopAgent?: (taskId: string) => Promise<void> | void;
}

interface PlanItem {
  content: string;
  status: "pending" | "in_progress" | "completed";
  priority?: string;
}

interface GroupedStep {
  id: string;
  title: string;
  status: "in_progress" | "completed" | "failed";
  durationMs: number | null;
  output: string | null;
  outputUnavailable: boolean;
  count?: number;
}

interface FileChange {
  path: string;
  diff: string;
  diffUnavailable: boolean;
  additions: number | null;
  deletions: number | null;
}
const EDITOR_REASONS: Record<EditorBlock, string> = {
  no_editor: "Set an editor in Settings, General",
  editor_missing: "The configured editor was not found. Check Settings, General",
  invalid_worktree: "This worktree can no longer be opened",
};

function toolEventKey(event: DbEvent): string {
  const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload : null;
  return typeof payload?.tool_call_id === "string" && payload.tool_call_id ? `call:${payload.tool_call_id}` : `event:${event.id}`;
}

/** Delay before refetching usage after new events, so a burst of events causes one request. @adr ADR-0035.D3 */
const USAGE_DEBOUNCE_MS = 500;

/**
 * Keeps sub-cent amounts visible instead of rounding them to 0.00.
 *
 * @adr ADR-0035.D3
 */
function formatCost(currency: string, amount: number): string {
  const digits = amount > 0 && amount < 0.01 ? 6 : 2;
  return `${currency} ${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: digits })}`;
}


/** @adr ADR-0035.D1 */
export function AgentRightPanel({
  session,
  plan: _plan,
  task,
  events,
  eventsError,
  eventsTruncated,
  usage: propUsage,
  onStopAgent,
}: AgentRightPanelProps) {
  const [fetchedUsage, setFetchedUsage] = useState<SessionUsage | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [rawOpen, setRawOpen] = useState(false);
  const [stopOpen, setStopOpen] = useState<object | null>(null);
  const [stopPending, setStopPending] = useState<object | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [editorStatus, setEditorStatus] = useState<EditorStatus | null>(null);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [openFiles, setOpenFiles] = useState<Record<string, boolean>>({});
  const [, setTick] = useState(0);

  const rawTriggerRef = useRef<HTMLButtonElement | null>(null);
  const stopTriggerRef = useRef<HTMLButtonElement | null>(null);
  const rawModalRef = useRef<HTMLDivElement | null>(null);
  const stoppable = task.status === "running" || task.status === "review";
  const stopIdentity = useRef({ taskId: task.id, stoppable });
  if (stopIdentity.current.taskId !== task.id || stopIdentity.current.stoppable !== stoppable) {
    stopIdentity.current = { taskId: task.id, stoppable };
  }
  const currentStopIdentity = stopIdentity.current;


  // Keep the previous snapshot while refetching; only a different session clears it.
  useEffect(() => {
    setFetchedUsage(null);
    setUsageError(null);
  }, [session.id]);

  useEffect(() => {
    if (propUsage !== undefined) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      getSessionUsage(session.id)
        .then((data) => {
          if (cancelled) return;
          setFetchedUsage(data);
          setUsageError(null);
        })
        .catch((err: unknown) => {
          if (!cancelled) setUsageError(err instanceof Error ? err.message : String(err));
        });
    }, USAGE_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [session.id, propUsage, events?.length]);

  useEffect(() => {
    if (task.status !== "running" && task.status !== "review") return;
    const interval = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(interval);
  }, [task.status]);

  const closeRaw = () => {
    setRawOpen(false);
    rawTriggerRef.current?.focus();
  };
  useModalTrap(rawModalRef, rawOpen, closeRaw);

  const allEvents = events ?? [];
  const relevantEvents = taskEvents(allEvents, task);
  const timeline = buildTimeline(allEvents, task);
  const mergedTools = new Map(timeline.filter(({ event }) => event.kind === "tool_call").map(({ event }) => {
    const payload = (event.payload || {}) as Record<string, unknown>;
    return [toolEventKey(event), payload] as const;
  }));
  const elapsed = progressElapsed(allEvents, task, Date.now()) ?? "Unavailable";

  // PROG-1: Latest in-progress tool call as Now
  let nowWork: string | null = null;
  const seenTools = new Set<string>();
  if (task.status === "running") for (let i = relevantEvents.length - 1; i >= 0; i--) {
    const e = relevantEvents[i];
    if (e.kind !== "tool_call") continue;
    const id = toolEventKey(e);
    if (seenTools.has(id)) continue;
    seenTools.add(id);
    const payload = mergedTools.get(id);
    if (!payload) continue;
    if (payload.status === "in_progress") {
      const tool = (payload.tool as string) || (payload.name as string) || "Tool";
      const target = (payload.target as string) || "";
      nowWork = target ? `${tool} ${target}` : tool;
      break;
    }
  }
  // PROG-2: Latest authored plan from plan_update
  let latestPlanEntries: PlanItem[] | null = null;
  for (let i = relevantEvents.length - 1; i >= 0; i--) {
    const e = relevantEvents[i];
    if (e.kind === "plan_update") {
      const payload = e.payload as Record<string, unknown> | null;
      if (payload && Array.isArray(payload.entries)) {
        latestPlanEntries = payload.entries as PlanItem[];
        break;
      }
    }
  }

  // PROG-3: Grouped tool calls
  const steps: GroupedStep[] = [];
  for (const { event: e } of timeline) {
    if (e.kind === "tool_call") {
      const p = (e.payload || {}) as Record<string, unknown>;
      const id = toolEventKey(e);
      const title = String(p.tool || p.name || "Tool call");
      const statusStr = String(p.status || "in_progress");
      const status: "in_progress" | "completed" | "failed" =
        statusStr === "completed" ? "completed" : statusStr === "failed" ? "failed" : "in_progress";
      const started = typeof p.started_at_ms === "number" ? p.started_at_ms : null;
      const finished = typeof p.finished_at_ms === "number" ? p.finished_at_ms : null;
      const durationMs = started !== null && finished !== null ? Math.max(0, finished - started) : null;
      const output = typeof p.output === "string" ? p.output : null;

      steps.push({ id, title, status, durationMs, output, outputUnavailable: output === null });
    }
  }
  const groupedSteps: GroupedStep[] = [];
  for (const step of steps) {
    const previous = groupedSteps[groupedSteps.length - 1];
    if (previous && previous.title === step.title && previous.status === step.status) {
      previous.count = (previous.count ?? 1) + 1;
      previous.output = [previous.output, step.output].filter((output): output is string => output !== null).join("\n\n") || null;
      previous.outputUnavailable ||= step.outputUnavailable;
      previous.durationMs = previous.durationMs === null || step.durationMs === null ? null : previous.durationMs + step.durationMs;
    } else {
      groupedSteps.push({ ...step });
    }
  }

  // PROG-4: Changed files with diffs and line counts (only files with file_changed events)
  const fileChanges: FileChange[] = [];
  const fileMap = new Map<string, FileChange>();
  for (const e of relevantEvents) {
    if (e.kind === "file_changed") {
      const p = (e.payload || {}) as Record<string, unknown>;
      const path = String(p.path || "");
      if (path) {
        const diff = typeof p.diff === "string" ? p.diff : "";
        const additions = typeof p.additions === "number" ? p.additions : null;
        const deletions = typeof p.deletions === "number" ? p.deletions : null;
        if (!fileMap.has(path)) {
          const fc: FileChange = { path, diff, diffUnavailable: typeof p.diff !== "string", additions, deletions };
          fileMap.set(path, fc);
          fileChanges.push(fc);
        } else {
          const fc = fileMap.get(path)!;
          fc.additions = fc.additions === null || additions === null ? null : fc.additions + additions;
          fc.deletions = fc.deletions === null || deletions === null ? null : fc.deletions + deletions;
          fc.diffUnavailable ||= typeof p.diff !== "string";
          if (diff) {
            fc.diff = fc.diff ? `${fc.diff}\n${diff}` : diff;
          }
        }
      }
    }
  }

  // PROG-5: Task-scoped usage
  const candidateUsage = propUsage !== undefined ? propUsage : fetchedUsage;
  const usageData = candidateUsage?.session_id === session.id ? candidateUsage : null;
  const taskUsage =
    usageData?.tasksByPlanId?.[task.id] ??
    usageData?.tasks_by_plan_id?.[task.id] ??
    null;

  let worktreePath: string | null = null;
  for (const e of relevantEvents) {
    if (e.kind === "handoff") {
      const p = (e.payload || {}) as Record<string, unknown>;
      const handoffData = (p.handoff && typeof p.handoff === "object" ? p.handoff : p) as Record<string, unknown>;
      if (typeof handoffData.worktree_path === "string") {
        worktreePath = handoffData.worktree_path;
        break;
      }
      if (typeof handoffData.worktreePath === "string") {
        worktreePath = handoffData.worktreePath;
        break;
      }
    }
  }

  useEffect(() => {
    let active = true;
    setEditorStatus(null);
    if (task.worktree && worktreePath && worktreePath !== session.workspacePath) {
      worktreeEditorAvailable(worktreePath).then((status) => { if (active) setEditorStatus(status); })
        .catch((error: unknown) => { if (active) setEditorError(error instanceof Error ? error.message : String(error)); });
    }
    return () => { active = false; };
  }, [task.worktree, worktreePath, session.workspacePath]);

  const editorReason = editorStatus && !editorStatus.available ? EDITOR_REASONS[editorStatus.reason ?? "invalid_worktree"] : null;

  const handleOpenEditor = async () => {
    setEditorError(null);
    if (!worktreePath) {
      setEditorError("No worktree path available");
      return;
    }
    try {
      await openWorktreeInEditor(worktreePath);
    } catch (err: unknown) {
      setEditorError(err instanceof Error ? err.message : String(err));
    }
  };

  const stopAgent = async () => {
    setStopPending(currentStopIdentity);
    try {
      if (onStopAgent) await onStopAgent(task.id);
      else await runnerStop(session.id, task.id);
    } catch (error) {
      setStopPending((pending) => pending === currentStopIdentity ? null : pending);
      throw error;
    }
  };

  const closeStop = () => {
    setStopOpen((open) => open === currentStopIdentity ? null : open);
    if (stopIdentity.current !== currentStopIdentity) return;
    const trigger = stopTriggerRef.current;
    if (trigger && !trigger.disabled) trigger.focus();
    else rawTriggerRef.current?.focus();
  };

  const completedPlanCount = latestPlanEntries ? latestPlanEntries.filter((e) => e.status === "completed").length : 0;
  const totalPlanCount = latestPlanEntries ? latestPlanEntries.length : 0;

  const canStop = stoppable && stopPending !== currentStopIdentity;

  return (
    <aside aria-label="Agent progress" className="flex h-full w-full flex-col overflow-hidden border-l border-border bg-background text-foreground text-xs">
      {/* Header bar */}
      <div className="flex h-12 shrink-0 items-center border-b border-border px-4 font-medium">
        <span>Agent progress</span>
        <button
          ref={rawTriggerRef}
          type="button"
          onClick={() => setRawOpen(true)}
          className="ml-auto text-meta text-muted-foreground underline underline-offset-3 hover:text-foreground"
        >
          Raw log
        </button>
      </div>
      {eventsTruncated && <div role="status" className="border-b border-border p-2 text-muted-foreground">Showing the first 5,000 events; progress may be incomplete.</div>}

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {eventsError && (
          <div role="alert" className="flex items-center gap-1.5 rounded-md border border-border bg-muted/20 p-2 text-foreground">
            <span className="size-2 shrink-0 rounded-full bg-danger" />
            <span>Failed to load events: {eventsError}</span>
          </div>
        )}

        {/* PROG-1: Agent identity and live current work */}
        <section aria-label="Task identity" className="pb-2">
          <h1 className="text-sm font-medium">{task.title}</h1>
          <div className="mt-1 mb-2 text-muted-foreground">
            {task.harness} {task.model ? `· ${task.model}` : ""} {task.effort ? `· ${task.effort} effort` : ""}
          </div>
          <div className="mb-2 flex items-center gap-2">
            <span
              className={`size-2 shrink-0 rounded-full ${
                task.status === "running"
                  ? "bg-success"
                  : task.status === "failed"
                  ? "bg-danger"
                  : task.status === "completed"
                  ? "bg-success"
                  : "bg-muted-foreground"
              }`}
            />
            <span className="capitalize">{task.status}</span>
            <time className="ml-auto font-mono text-muted-foreground">{elapsed}</time>
          </div>
          <div className="break-words">
            <span className="text-muted-foreground">Now: </span>
            {eventsError ? <span>Unavailable</span> : events === null ? <span>Loading…</span> : nowWork ? <span>{nowWork}</span> : <span className="text-muted-foreground italic">None in progress</span>}
          </div>
        </section>

        {/* PROG-2: Plan checklist or fallback timeline */}
        <section aria-label="Plan and steps" className="border-t border-border pt-3">
          {events === null && !eventsError ? (
            <div className="text-muted-foreground italic">Loading plan…</div>
          ) : eventsError ? (
            <div className="text-muted-foreground italic">Plan unavailable due to event retrieval error</div>
          ) : latestPlanEntries && latestPlanEntries.length > 0 ? (
            <div>
              <div className="mb-2 flex items-center justify-between gap-2 font-medium">
                <span>Plan</span>
                <span className="text-meta font-normal text-muted-foreground">
                  {completedPlanCount} of {totalPlanCount}
                </span>
              </div>
              <div
                className="my-2 h-1 overflow-hidden rounded-full bg-surface-elevated"
                role="progressbar"
                aria-label="Plan progress"
                aria-valuemin={0}
                aria-valuemax={totalPlanCount}
                aria-valuenow={completedPlanCount}
              >
                <span
                  className="block h-full origin-left rounded-full bg-muted-foreground transition-transform"
                  style={{ transform: `scaleX(${totalPlanCount > 0 ? completedPlanCount / totalPlanCount : 0})` }}
                />
              </div>
              <div className="space-y-1">
                {latestPlanEntries.map((entry, idx) => (
                  <div key={idx} className="flex min-h-6 items-center gap-2">
                    <span
                      className={`grid size-4 shrink-0 place-items-center text-xs ${
                        entry.status === "completed"
                          ? "text-muted-foreground font-medium"
                          : entry.status === "in_progress"
                          ? "text-muted-foreground font-medium"
                          : "text-muted-foreground"
                      }`}
                    >
                      {entry.status === "completed" ? "✓" : entry.status === "in_progress" ? "◷" : "○"}
                    </span>
                    <span className={entry.status === "pending" ? "text-muted-foreground" : "text-foreground"}>
                      {entry.content}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div>
              <div className="mb-1 text-meta text-muted-foreground italic">
                This agent has not published a plan; showing tool steps instead.
              </div>
            </div>
          )}
        </section>

        {/* PROG-3: Grouped steps timeline with full output toggle */}
        <section aria-label="Tool steps" className="border-t border-border pt-3">
          <div className="mb-2 flex items-center justify-between gap-2 font-medium">
            <span>Steps</span>
            <span className="text-meta font-normal text-muted-foreground">Grouped tool calls</span>
          </div>
          {events === null && !eventsError ? (
            <div className="text-muted-foreground italic">Loading steps…</div>
          ) : eventsError && groupedSteps.length === 0 ? (
            <div className="text-muted-foreground italic">Steps unavailable</div>
          ) : groupedSteps.length === 0 ? (
            <div className="text-muted-foreground italic">No steps recorded yet</div>
          ) : (
            <div className="space-y-1.5">
              {groupedSteps.map((step) => {
                const isExpanded = expandedSteps[step.id] ?? false;
                const formatDuration = (ms: number | null) => {
                  if (ms === null) return "";
                  const totalSec = Math.floor(ms / 1000);
                  const m = Math.floor(totalSec / 60);
                  const s = totalSec % 60;
                  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
                };

                return (
                  <details key={step.id} className="group">
                    <summary className="flex min-h-7 cursor-pointer items-center gap-2 select-none hover:text-foreground">
                      <span className="text-muted-foreground font-medium">
                        {step.status === "completed" ? "✓" : step.status === "failed" ? "⊗" : "◷"}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{step.title}{step.count ? ` (${step.count} calls)` : ""}</span>
                      {step.durationMs !== null ? <span className="font-mono text-meta text-muted-foreground">{formatDuration(step.durationMs)}</span> : step.status !== "in_progress" && <span className="font-mono text-meta text-muted-foreground">Duration unavailable</span>}
                      <span className="text-muted-foreground">›</span>
                    </summary>
                    {step.status !== "in_progress" && step.outputUnavailable && <div className="mb-2 ml-6 text-muted-foreground italic">Output unavailable</div>}
                    {step.output !== null && (
                      <div className="mb-2 ml-6 rounded-md border border-border bg-background p-2">
                        <pre
                          className={`whitespace-pre font-mono text-meta ${
                            isExpanded ? "overflow-x-auto" : "max-h-16 overflow-hidden"
                          }`}
                        >
                          {step.output}
                        </pre>
                        <button
                          type="button"
                          onClick={() => setExpandedSteps((prev) => ({ ...prev, [step.id]: !isExpanded }))}
                          className="mt-1 text-meta text-muted-foreground underline underline-offset-3 hover:text-foreground"
                          aria-expanded={isExpanded}
                        >
                          {isExpanded ? "Show less" : "Show full"}
                        </button>
                      </div>
                    )}
                  </details>
                );
              })}
            </div>
          )}
        </section>

        {/* PROG-4: Per-file changes and diffs */}
        <section aria-label="Changed files" className="border-t border-border pt-3">
          <div className="mb-2 flex items-center justify-between gap-2 font-medium">
            <span>Changes</span>
            <span className="text-meta font-normal text-muted-foreground">
              {fileChanges.length} {fileChanges.length === 1 ? "file" : "files"}
            </span>
          </div>
          {events === null && !eventsError ? (
            <div className="text-muted-foreground italic">Loading changes…</div>
          ) : eventsError && fileChanges.length === 0 ? (
            <div className="text-muted-foreground italic">Changes unavailable</div>
          ) : fileChanges.length === 0 ? (
            <div className="text-muted-foreground italic">No files changed yet</div>
          ) : (
            <div className="space-y-1.5">
              {fileChanges.map((file) => (
                <details key={file.path} className="group" open={openFiles[file.path] === true} onToggle={(e) => { const isOpen = e.currentTarget.open; setOpenFiles((prev) => (prev[file.path] === isOpen ? prev : { ...prev, [file.path]: isOpen })); }}>
                  <summary className="flex min-h-7 cursor-pointer items-center gap-2 select-none">
                    <span className="text-muted-foreground">›</span>
                    <span className="min-w-0 flex-1 truncate font-mono text-meta" title={file.path}>
                      {file.path}
                    </span>
                    <span className="font-mono text-muted-foreground">
                      {file.additions === null || file.deletions === null ? "Counts unavailable" : `+${file.additions} −${file.deletions}`}
                    </span>
                  </summary>
                  {openFiles[file.path] === true && (
                    <div className="mb-2 rounded-md border border-border bg-background p-2">
                      {file.diffUnavailable && <div className="text-muted-foreground italic">Diff unavailable</div>}
                      {(file.diff || !file.diffUnavailable) && <pre className="overflow-x-auto whitespace-pre font-mono text-meta">
                        {file.diff ? numberDiff(file.diff) : "No diff content"}
                      </pre>}
                    </div>
                  )}
                </details>
              ))}
            </div>
          )}
        </section>

        {/* PROG-5: Task usage breakdown */}
        <section aria-label="Usage" className="border-t border-border pt-3">
          <div className="mb-2 flex items-center justify-between gap-2 font-medium">
            <span>Usage</span>
            {usageError && <span className="text-muted-foreground text-meta">{usageError}</span>}
          </div>
          {propUsage === undefined && fetchedUsage === null && !usageError ? (
            <div className="text-muted-foreground italic">Loading usage…</div>
          ) : taskUsage ? (
            <div className="flex gap-4">
              <div>
                <span className="block text-meta text-muted-foreground">Tokens in</span>
                <span>{taskUsage.tokens_reported === false ? "Unavailable" : taskUsage.input_tokens.toLocaleString()}</span>
              </div>
              <div>
                <span className="block text-meta text-muted-foreground">Tokens out</span>
                <span>{taskUsage.tokens_reported === false ? "Unavailable" : taskUsage.output_tokens.toLocaleString()}</span>
              </div>
              {Object.keys(taskUsage.costs).length > 0 && (
                <div>
                  <span className="block text-meta text-muted-foreground">Cost</span>
                  <span>
                    {Object.entries(taskUsage.costs)
                      .map(([currency, amount]) => formatCost(currency, amount))
                      .join(", ")}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="text-muted-foreground italic">Unavailable</div>
          )}
        </section>

        {/* PROG-7 & PROG-8: Stop and Open worktree in editor */}
        <section aria-label="Actions" className="border-t border-border pt-3">
          <div className="flex flex-wrap gap-2">
            <Button
              ref={stopTriggerRef}
              type="button"
              variant="outline"
              size="sm"
              disabled={!canStop}
              onClick={() => setStopOpen(currentStopIdentity)}
              className="h-7 px-3 text-xs"
            >
              Stop
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!task.worktree || !worktreePath || worktreePath === session.workspacePath || !editorStatus?.available}
              aria-describedby={editorReason ? "editor-reason" : undefined}
              onClick={() => void handleOpenEditor()}
              className="h-7 px-3 text-xs"
            >
              Open worktree in editor
            </Button>
          </div>
          {editorReason && <div id="editor-reason" className="mt-2 text-muted-foreground text-meta">{editorReason}</div>}
          {editorError && <div className="mt-2 text-muted-foreground text-meta">{editorError}</div>}
        </section>
      </div>

      {/* PROG-6: Raw log modal */}
      {rawOpen && (
        <div
          ref={rawModalRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="raw-title"
          tabIndex={-1}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-lg rounded-lg border border-border bg-card p-5 text-card-foreground shadow-lg">
            <h2 id="raw-title" className="mb-2 text-sm font-medium">
              Raw log
            </h2>
            <p className="mb-4 text-xs text-muted-foreground">Recorded events for this agent.</p>
            {eventsError && <p role="alert" className="mb-2 text-muted-foreground">Failed to load events: {eventsError}</p>}
            {events !== null && relevantEvents.length > 1000 && <p role="status" className="mb-2 text-muted-foreground">Showing the first 1,000 events.</p>}
            {(events === null ? !eventsError : relevantEvents.length > 0 || !eventsError) && (
              <pre className="max-h-64 overflow-auto rounded border border-border bg-background p-2 font-mono text-meta whitespace-pre">
                {events === null
                  ? "Loading events…"
                  : relevantEvents.length === 0
                  ? "No recorded events"
                  : relevantEvents
                      .slice(0, 1000)
                      .map((e) => {
                        const payload = JSON.stringify(e.payload);
                        return `${e.created_at || ""} ${e.kind}: ${payload.length > 16384 ? `${payload.slice(0, 16384)}… [truncated]` : payload}`;
                      })
                      .join("\n")}
              </pre>
            )}
            <div className="mt-4 flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={closeRaw}
              >
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* PROG-7: Confirm stop dialog */}
      {stopOpen === currentStopIdentity && <StopDialog onConfirm={stopAgent} onClose={closeStop} />}
    </aside>
  );
}
