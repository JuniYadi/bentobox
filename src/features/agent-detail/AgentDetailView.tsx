import { eventTurnLabel, ScrollRail } from "../../components/ui/scroll-rail";
import { MessageScroller, MessageScrollerProvider, MessageScrollerViewport, MessageScrollerContent, MessageScrollerItem, MessageScrollerButton } from "../../components/ui/message-scroller";
import { CollapsibleContent } from "../../components/ui/collapsible-content";
import { DiffBlock } from "../../components/agents/diff-block";
import { TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceIcon, TraceLine, TraceTitle } from "../../components/ui/trace";
import { useRef, useState } from "react";
import { ArrowLeft, Brain, ChevronRight, GitBranch } from "lucide-react";
import type { DbEvent, JsonValue } from "../../../src-tauri/src/db/api";
import type { Plan, PlanTask, Session } from "../session/types";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { escapeDiffControls, escapePathControls, formatPermissionPrefixLabel, permissionDiffUnavailableMessage, sanitizeOperationText } from "../session/permission";
import { Skeleton } from "../../components/ui/skeleton";
import { StopDialog } from "./StopDialog";
import {
  runnerRespondPermission,
  runnerSend,
  runnerStop,
} from "../runner/api";
import {
  buildTimeline,
  deriveDiffStats,
  deriveTimer,
  disabledAgentControls,
  isPermissionPending,
  slotWait,
  taskEvents,
  waitReason,
} from "./timeline";

/** @adr ADR-0017.D2 */
export interface AgentDetailViewProps {
  session: Session & { worktreeBranch?: string | null };
  plan: Plan;
  task: PlanTask;
  onBack: () => void;
  events: DbEvent[] | null;
  eventsError?: string | null;
  eventsTruncated?: boolean;
}

/** @adr ADR-0017.D2 */
/** @adr ADR-0049.D2 */
export function AgentDetailView({
  session,
  plan: _plan,
  task,
  onBack,
  events,
  eventsError,
  eventsTruncated,
}: AgentDetailViewProps) {
  const [actionError, setActionError] = useState<string | null>(null);
  const [stopOpen, setStopOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  const stopTriggerRef = useRef<HTMLButtonElement | null>(null);
  const pendingPermissions = useRef(new Set<string>());
  const [permissionsInFlight, setPermissionsInFlight] = useState<Set<string>>(() => new Set());
  const [steerText, setSteerText] = useState("");
  const [steering, setSteering] = useState(false);
  const steeringPending = useRef(false);

  const allEvents = events ?? [];
  const timeline = buildTimeline(allEvents, task);
  const diffStats = deriveDiffStats(allEvents, task);
  const timer = deriveTimer(allEvents, task);

  let branchName: string | null = null;
  for (const event of taskEvents(allEvents, task)) {
    if (event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) && "branch" in event.payload) {
      const candidate = event.payload.branch;
      if (typeof candidate === "string" && candidate.trim().length > 0) {
        branchName = candidate.trim();
      }
    }
  }

  const projectName = session.workspacePath
    ? session.workspacePath.split("/").filter(Boolean).pop() ?? "project"
    : "project";
  const sessionTitle = session.title || `Session #${session.id}`;
  const agentLabel = `${task.harness || task.team} · ${task.title}`;
  // ADR-0056.D3 / ADR-0083.D2: a waiting task says why, with its harness usage, and can always be stopped.
  const waitText = waitReason(slotWait(allEvents, task), task);
  const queuedReason = waitText ? `${waitText} Stop cancels it.` : null;
  const canSteer = task.status === "running" || task.status === "review";
  const canStop = canSteer || task.status === "queued";

  async function handleRespondPermission(requestId: string, decision: "allow" | "deny" | "allow_always" | "allow_always_project" | "allow_always_user") {
    if (pendingPermissions.current.has(requestId)) return;
    pendingPermissions.current.add(requestId);
    setActionError(null);
    setPermissionsInFlight(new Set(pendingPermissions.current));
    try {
      await runnerRespondPermission(session.id, task.id, requestId, decision);
    } catch (err) {
      setActionError(`Could not respond to permission: ${String(err)}`);
    } finally {
      pendingPermissions.current.delete(requestId);
      setPermissionsInFlight(new Set(pendingPermissions.current));
    }
  }

  async function handleSteer() {
    const text = steerText.trim();
    if (!text || steeringPending.current || !canSteer) return;
    steeringPending.current = true;
    setSteering(true);
    setActionError(null);
    try {
      await runnerSend(session.id, task.id, text);
      setSteerText("");
    } catch (err) {
      setActionError(`Could not steer task: ${String(err)}`);
    } finally {
      steeringPending.current = false;
      setSteering(false);
    }
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
      {/* Header */}
      <header className="flex flex-col gap-2 border-b border-border px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0"
            aria-label="Back to session"
            onClick={onBack}
          >
            <ArrowLeft className="size-4" />
          </Button>

          {/* Breadcrumb: project › session › agent */}
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            <span className="truncate">{projectName}</span>
            <ChevronRight className="size-3 shrink-0" />
            <button type="button" className="truncate hover:text-foreground" onClick={onBack}>{sessionTitle}</button>
            <ChevronRight className="size-3 shrink-0" />
            <span className="truncate font-medium text-foreground">{agentLabel}</span>
          </nav>
        </div>

        {/* Action and status bar */}
        <div className="flex flex-wrap items-center gap-2 pl-9 text-xs">
          {branchName && (
            <Badge variant="outline" className="flex items-center gap-1 font-mono text-xs">
              <GitBranch className="size-3" />
              <span>{branchName}</span>
            </Badge>
          )}

          {diffStats && (
            <span className="font-mono text-xs text-foreground">
              +{diffStats.additions} −{diffStats.deletions}
            </span>
          )}

          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <span
              className={`size-2 rounded-full ${
                task.status === "running"
                  ? "bg-success"
                  : task.status === "failed"
                  ? "bg-danger"
                  : task.status === "completed" || task.status === "review"
                  ? "bg-success"
                  : "bg-muted-foreground"
              }`}
            />
            <span className="capitalize">{task.status}</span>
            {timer && <span className="font-mono text-muted-foreground">({timer})</span>}
          </span>
          {queuedReason && <span role="status" className="text-xs text-muted-foreground">{queuedReason}</span>}

          <div className="ml-auto flex items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {disabledAgentControls.Pause}
            </span>
            {!canStop && (
              <span className="text-xs text-muted-foreground">
                {disabledAgentControls.Stop}
              </span>
            )}
            <span className="text-xs text-muted-foreground">
              {disabledAgentControls["Take over"]}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled
                title={disabledAgentControls.Pause}
                aria-label="Pause"
              >
                Pause
              </Button>
              <Button
                ref={stopTriggerRef}
                type="button"
                variant="outline"
                size="sm"
                disabled={!canStop || stopping}
                onClick={() => setStopOpen(true)}
                title={canStop ? "Stop task" : disabledAgentControls.Stop}
                aria-label="Stop"
              >
                {stopping ? "Stopping…" : "Stop"}
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                disabled
                title={disabledAgentControls["Take over"]}
                aria-label="Take over"
              >
                Take over
              </Button>
            </div>
          </div>
        </div>
      </header>

      {/* Honest limit notice */}
      <div className="border-b border-border bg-muted/20 px-4 py-2 text-xs text-muted-foreground">
        <span>For git projects with worktree isolation enabled, BentoBox sets cwd to the worktree. For non-git projects, agents write directly in the project directory. BentoBox relies on the agent&#39;s permission prompts for filesystem boundaries.</span>
      </div>

      {/* Action error display */}
      {actionError && (
        <div role="alert" className="flex items-center gap-1.5 border-b border-border bg-muted/20 px-4 py-2 text-xs text-foreground">
          <span className="size-2 shrink-0 rounded-full bg-danger" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Main chat / timeline scroll area */}
      {(() => {
        const railTurns = timeline
          .filter((item) => item.event.kind === "user_message")
          .map((item) => ({ id: `agent-${item.event.id}`, label: eventTurnLabel(item.event.payload) }));
        return (
      <MessageScrollerProvider autoScroll defaultScrollPosition="end"><MessageScroller className="flex-1"><MessageScrollerViewport aria-label="Agent conversation"><MessageScrollerContent className={`gap-4 py-4 pr-4 ${railTurns.length > 0 ? "pl-9" : "pl-4"}`}>
        {eventsTruncated && (
          <div role="status" className="flex items-center justify-center gap-1.5 border-b border-border bg-muted/20 px-4 py-2 text-xs text-muted-foreground">
            <span className="size-2 shrink-0 rounded-full bg-warning" />
            <span>Showing the first 5,000 events</span>
          </div>
        )}
        {eventsError ? (
          <div className="flex items-center justify-center gap-2 py-8 text-center text-xs text-muted-foreground" role="alert">
            <span className="size-2 shrink-0 rounded-full bg-danger" />
            <span>{eventsError}</span>
          </div>
        ) : events === null ? (
          <div aria-busy="true" aria-label="Loading agent events" className="space-y-3 py-8"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-4/5" /></div>
        ) : timeline.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted-foreground">
            No events recorded yet for this agent.
          </div>
        ) : (
          timeline.map((item) => {
            const node = (() => {
            const payload = item.event.payload !== null && typeof item.event.payload === "object" && !Array.isArray(item.event.payload)
              ? (item.event.payload as Record<string, JsonValue>)
              : {};

            if (item.type === "handoff") {
              const handoffData = (payload.handoff && typeof payload.handoff === "object" && !Array.isArray(payload.handoff)
                ? payload.handoff
                : payload) as Record<string, unknown>;
              const goal = typeof handoffData.goal === "string" ? handoffData.goal : null;
              const nonGoals: string[] = Array.isArray(handoffData.non_goals)
                ? handoffData.non_goals.map(String)
                : Array.isArray(handoffData.nonGoals)
                ? handoffData.nonGoals.map(String)
                : [];
              const rawFiles = Array.isArray(handoffData.files) ? handoffData.files : [];
              const files = rawFiles.flatMap((entry) => {
                if (typeof entry === "string") return [{ path: entry, lines: null }];
                if (entry && typeof entry === "object" && !Array.isArray(entry) && "path" in entry && typeof entry.path === "string") {
                  let lines: { start: number; end: number } | null = null;
                  if ("lines" in entry && entry.lines && typeof entry.lines === "object" && !Array.isArray(entry.lines)) {
                    const rawLines = entry.lines as Record<string, unknown>;
                    if (typeof rawLines.start === "number" && typeof rawLines.end === "number") {
                      lines = { start: rawLines.start, end: rawLines.end };
                    }
                  }
                  return [{ path: entry.path, lines }];
                }
                return [];
              });
              const constraints: string[] = Array.isArray(handoffData.constraints)
                ? handoffData.constraints.map(String)
                : typeof handoffData.constraints === "string"
                ? [handoffData.constraints]
                : [];
              const acceptanceCommands: string[] = Array.isArray(handoffData.acceptance_commands)
                ? handoffData.acceptance_commands.map(String)
                : Array.isArray(handoffData.acceptanceCommands)
                ? handoffData.acceptanceCommands.map(String)
                : typeof handoffData.check === "string"
                ? [handoffData.check]
                : [];
              const brief = typeof handoffData.brief === "string" && handoffData.brief.trim() ? handoffData.brief : null;
              const briefFallback = handoffData.brief_fallback === true;
              const worktreePath = typeof handoffData.worktree_path === "string"
                ? handoffData.worktree_path
                : typeof handoffData.worktreePath === "string"
                ? handoffData.worktreePath
                : null;

              return (
                <div key={item.event.id} className="flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">Handoff</span>
                    <span>{item.event.created_at}</span>
                  </div>
                  <Card className="flex flex-col gap-2 p-3 text-xs">
                    <div className="flex items-center justify-between font-medium text-foreground">
                      <span>{task.title}</span>
                      <Badge variant="outline" className="text-xs">
                        Delegated
                      </Badge>
                    </div>
                    {goal && (
                      <div>
                        <span className="text-muted-foreground">Goal: </span>
                        <span>{goal}</span>
                      </div>
                    )}
                    {nonGoals.length > 0 && (
                      <div>
                        <span className="text-muted-foreground">Non-goals: </span>
                        <span>{nonGoals.join(", ")}</span>
                      </div>
                    )}
                    {worktreePath && (
                      <div>
                        <span className="text-muted-foreground">Worktree: </span>
                        <span className="font-mono">{worktreePath}</span>
                      </div>
                    )}
                    {files.length > 0 && (
                      <div>
                        <span className="text-muted-foreground">Files: </span>
                        <span className="font-mono">
                          {files.map((file) => (file.lines ? `${file.path}:${file.lines.start}-${file.lines.end}` : file.path)).join(", ")}
                        </span>
                      </div>
                    )}
                    {constraints.length > 0 && (
                      <div>
                        <span className="text-muted-foreground">Constraints: </span>
                        <span>{constraints.join("; ")}</span>
                      </div>
                    )}
                    {acceptanceCommands.length > 0 && (
                      <div>
                        <span className="text-muted-foreground">Acceptance commands: </span>
                        <span className="font-mono">{acceptanceCommands.join(", ")}</span>
                      </div>
                    )}
                    {brief && (
                      <details data-feature="SUBAGENT-BRIEF" className="text-xs">
                        <summary className="cursor-pointer text-muted-foreground">{briefFallback ? "Latest exchange from main chat (brief unavailable)" : "Prompt"}</summary>
                        <CollapsibleContent id={`brief-${item.event.id}`}><pre className="mt-1.5 whitespace-pre-wrap font-sans text-foreground">{brief}</pre></CollapsibleContent>
                      </details>
                    )}
                  </Card>
                </div>
              );
            }

            if (item.type === "tool") {
              const toolName = typeof payload.tool === "string" ? payload.tool : item.event.kind;
              const toolTarget = typeof payload.target === "string"
                ? payload.target
                : typeof payload.path === "string"
                ? payload.path
                : typeof payload.file === "string"
                ? payload.file
                : null;
              const output = typeof payload.output === "string" ? payload.output : null;

              const status = typeof payload.status === "string" ? payload.status : null;
              return (
                <div key={item.event.id} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">Agent activity</span>
                    <span>{item.event.created_at}</span>
                  </div>
                  <Card className="flex flex-col gap-2 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">
                        {toolName} {toolTarget && <span className="font-mono font-normal text-muted-foreground">{toolTarget}</span>}
                      </span>
                      {status && <span className="capitalize text-muted-foreground">{status === "in_progress" ? "Running" : status.replace(/_/g, " ")}</span>}
                    </div>
                    {output && (
                      <pre className="overflow-x-auto rounded bg-muted/50 p-2 text-xs">
                        {output}
                      </pre>
                    )}
                    {(output === "" || (output === null && (status === "completed" || status === "failed"))) && <span className="text-muted-foreground">No output recorded</span>}
                  </Card>
                </div>
              );
            }

            if (item.type === "diff") {
              const diff = typeof payload.diff === "string" ? payload.diff : "";
              const path = typeof payload.path === "string" ? payload.path : "Diff";
              return (
                <details key={item.event.id} className="rounded border border-border p-3 text-xs">
                  <summary className="cursor-pointer font-mono">{path}</summary>
                  {diff ? <DiffBlock diff={diff} className="mt-2" /> : <p className="mt-2 text-muted-foreground">No diff content</p>}
                </details>
              );
            }

            if (item.type === "queued_message" || item.type === "user_message" || item.type === "undelivered_message") {
              const text = typeof payload.text === "string" ? payload.text : "";
              const status = item.type === "queued_message" ? "Queued" : item.type === "undelivered_message" ? "Undelivered" : "Sent";
              return <Card key={item.event.id} className="p-3 text-xs"><span className="inline-flex items-center gap-1.5 text-muted-foreground"><span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${item.type === "undelivered_message" ? "bg-danger" : item.type === "queued_message" ? "bg-warning" : "bg-success"}`} />{status}: </span><CollapsibleContent id={`agent-user-${item.event.id}`} lines={25}><span className="whitespace-pre-wrap">{text}</span></CollapsibleContent></Card>;
            }

            if (item.type === "permission") {
              const requestId = typeof payload.request_id === "string" || typeof payload.request_id === "number"
                ? String(payload.request_id)
                : String(item.event.id);
              const operation = typeof payload.operation === "string" ? payload.operation : "Operation";
              const target = typeof payload.target === "string"
                ? payload.target
                : typeof payload.path === "string"
                ? payload.path
                : typeof payload.file === "string"
                ? payload.file
                : "";

              const resolved = taskEvents(allEvents, task).some((event) => event.kind === "permission_resolved" && event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) && String(event.payload.request_id) === requestId);
              if (resolved) return null;
              const diffs = Array.isArray(payload.proposed_diffs) ? payload.proposed_diffs.flatMap((item) =>
                item && typeof item === "object" && !Array.isArray(item) && typeof item.path === "string" && typeof item.diff === "string"
                  ? [{ path: item.path, diff: item.diff, pathEscaped: item.path_escaped === true, lineEndingsIncomplete: item.line_endings_incomplete === true }] : []) : [];
              const hasDiff = diffs.some((diff) => diff.diff !== "Diff unavailable: size limit exceeded");
              const diffMessage = hasDiff ? null : permissionDiffUnavailableMessage(payload, diffs);
              const pending = isPermissionPending(taskEvents(allEvents, task), requestId, task.status);
              const canAllow = payload.can_allow !== false;
              const canDeny = payload.can_deny !== false;
              const permissionBusy = permissionsInFlight.has(requestId);

              return (
                <Card key={item.event.id} className="flex flex-col gap-2 border-border p-3 text-xs">
                  <div className="flex items-center justify-between gap-1.5 font-medium text-foreground">
                    <div className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full bg-warning" />
                      <span>PERMISSION REQUIRED</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full bg-warning" />
                      <span className="whitespace-pre-wrap break-words">{sanitizeOperationText(operation)}</span>
                      {target && <span className="font-mono text-muted-foreground">{escapePathControls(target)}</span>}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!pending || !canDeny || permissionBusy}
                        onClick={() => void handleRespondPermission(requestId, "deny")}
                        title={pending ? (canDeny ? "Deny" : "Agent did not offer a deny option") : disabledAgentControls.Deny}
                        aria-label="Deny"
                      >
                        Deny
                      </Button>
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        disabled={!pending || !canAllow || permissionBusy}
                        onClick={() => void handleRespondPermission(requestId, "allow")}
                        title={pending ? (canAllow ? "Allow" : "Agent did not offer an allow option") : disabledAgentControls.Allow}
                        aria-label="Allow"
                      >
                        Allow
                      </Button>
                      {(() => {
                        const commandPrefix = Array.isArray(payload.command_prefix) ? payload.command_prefix.filter((t): t is string => typeof t === "string" && t.length > 0) : [];
                        const hasPrefix = commandPrefix.length > 0;
                        const prefixLabel = formatPermissionPrefixLabel(commandPrefix, payload.is_mcp === true);
                        if (pending && hasPrefix && canAllow) {
                          return (
                            <>
                              {payload.has_project === true && <Button type="button" size="sm" variant="outline" disabled={permissionBusy} title={`Always allow "${prefixLabel}" for this project`} onClick={() => void handleRespondPermission(requestId, "allow_always_project")}>Always allow (Project)</Button>}
                              <Button type="button" size="sm" variant="outline" disabled={permissionBusy} title={`Always allow "${prefixLabel}" across all projects`} onClick={() => void handleRespondPermission(requestId, "allow_always_user")}>Always allow (User)</Button>
                            </>
                          );
                        }
                        if (pending && payload.allow_always === true) {
                          return <Button type="button" size="sm" disabled={permissionBusy} onClick={() => void handleRespondPermission(requestId, "allow_always")}>Always allow</Button>;
                        }
                        return null;
                      })()}
                    </div>
                  </div>
                  {payload.proposed_diffs_truncated === true && <p className="text-muted-foreground">Preview incomplete: some proposed changes were omitted due to size limits.</p>}
                  {diffs.some((diff) => diff.lineEndingsIncomplete) && <p className="text-muted-foreground">Preview incomplete: line endings or the final newline are not represented exactly.</p>}
                  {diffs.some((diff) => diff.pathEscaped || escapePathControls(diff.path) !== diff.path || escapeDiffControls(diff.diff) !== diff.diff) && <p className="text-muted-foreground">Special characters in the preview are shown using escapes.</p>}
                  {diffs.length > 0 && <p className="text-muted-foreground">{diffs.some((diff) => diff.path.includes("[REDACTED]") || diff.diff.includes("[REDACTED]")) ? "Preview contains redacted content and cannot be fully reviewed here." : "Preview content may be redacted and cannot necessarily be fully reviewed here."} Inspect the original proposed changes before allowing.</p>}
                  {hasDiff ? (
                    <details>
                      <summary className="cursor-pointer">View diff</summary>
                      {diffs.map((diff, index) => <div key={index} className="mt-2"><strong>{diff.pathEscaped ? diff.path : escapePathControls(diff.path)}</strong><pre className="max-h-64 overflow-auto whitespace-pre font-mono">{escapeDiffControls(diff.diff)}</pre></div>)}
                    </details>
                  ) : diffMessage && <p className="text-muted-foreground">{diffMessage}</p>}
                  <div className="flex flex-col gap-1 text-xs text-muted-foreground">
                    {!pending && (
                      <>
                        <p>{disabledAgentControls.Allow}</p>
                        <p>{disabledAgentControls.Deny}</p>
                      </>
                    )}
                    {pending && !canAllow && (
                      <p>Agent did not offer an allow option.</p>
                    )}
                    {pending && !canDeny && (
                      <p>Agent did not offer a deny option.</p>
                    )}
                  </div>
                </Card>
              );
            }

            if (item.type === "task_state") {
              const status = typeof payload.status === "string" ? payload.status : "unknown";
              const reason = typeof payload.reason === "string" ? payload.reason : null;
              return (
                <div key={item.event.id} className="flex flex-col gap-1.5">
                  <Card className="flex flex-col gap-1 p-3 text-xs">
                    <div className="flex items-center gap-2">
                      <span
                        className={`size-2 rounded-full ${
                          status === "running"
                            ? "bg-success"
                            : status === "failed"
                            ? "bg-danger"
                            : status === "review" || status === "completed"
                            ? "bg-success"
                            : "bg-muted-foreground"
                        }`}
                      />
                      <span className="font-medium capitalize">{status}</span>
                    </div>
                    {reason && (
                      <div className="text-muted-foreground">
                        <span>Reason: </span>
                        <span>{reason}</span>
                      </div>
                    )}
                  </Card>
                </div>
              );
            }

            if (item.type === "agent_message") {
              const text = typeof payload.text === "string" ? payload.text : "";
              return (
                <div key={item.event.id} className="flex flex-col gap-1.5">
                  <Card className="flex flex-col gap-1 p-3 text-xs">
                    <CollapsibleContent id={`agent-reply-${item.event.id}`} streaming={task.status === "running" && item.event.id === Math.max(...timeline.filter((entry) => entry.type === "agent_message" || entry.type === "user_message").map((entry) => entry.event.id))}><p className="whitespace-pre-wrap">{text}</p></CollapsibleContent>
                  </Card>
                </div>
              );
            }

            if (item.type === "agent_thought") {
              const text = typeof payload.text === "string" ? payload.text : "";
              return (
                <div key={item.event.id} className="flex flex-col gap-1 text-xs">
                  <TraceCollapsible>
                    <TraceCollapsibleTrigger>
                      <TraceLine><TraceIcon><Brain /></TraceIcon><TraceTitle>Thought</TraceTitle></TraceLine>
                    </TraceCollapsibleTrigger>
                    <TraceCollapsibleContent forceMount>
                      <pre className="whitespace-pre-wrap font-sans text-xs">{text}</pre>
                    </TraceCollapsibleContent>
                  </TraceCollapsible>
                </div>
              );
            }


            return null;
            })();
            return node && <MessageScrollerItem key={item.event.id} messageId={`agent-${item.event.id}`} scrollAnchor={item.event.kind === "user_message"}>{node}</MessageScrollerItem>;
          })
        )}
      </MessageScrollerContent></MessageScrollerViewport>
      <ScrollRail turns={railTurns} />
      <MessageScrollerButton direction="start" variant="outline" size="sm" className="top-auto bottom-4 -ml-28">↑ Jump to top</MessageScrollerButton>
      <MessageScrollerButton direction="end" variant="outline" size="sm">↓ Jump to latest</MessageScrollerButton>
      </MessageScroller></MessageScrollerProvider>
        );
      })()}
      <form className="border-t border-border p-3" onSubmit={(event) => { event.preventDefault(); void handleSteer(); }}>
        <textarea aria-label="Steer this agent" placeholder="Steer this agent…" value={steerText} onChange={(event) => setSteerText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); void handleSteer(); } }} disabled={!canSteer || steering} className="w-full resize-y rounded border border-input bg-background p-2 text-xs" />
        <Button type="submit" size="sm" disabled={!canSteer || steering || !steerText.trim()}>{steering ? "Sending…" : "Send"}</Button>
      </form>
      {stopOpen && (
        <StopDialog
          onConfirm={async () => {
            setStopping(true);
            try {
              await runnerStop(session.id, task.id);
            } finally {
              setStopping(false);
            }
          }}
          onClose={() => {
            setStopOpen(false);
            const trigger = stopTriggerRef.current;
            if (trigger && !trigger.disabled) trigger.focus();
          }}
        />
      )}
    </div>
  );
}
