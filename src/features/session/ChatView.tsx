import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ArrowUp, ChevronDown } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import { Switch } from "../../components/ui/switch";
import { Skeleton } from "../../components/ui/skeleton";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { PLAN_COMPOSER_PLACEHOLDER, PlanCard, showsPlanCard } from "./PlanCard";
import { modelPickerState, sendState } from "./composer";
import { SubAgentCard } from "../agent-detail";
import type { Handoff } from "../handoff/api";
import { partitionChatTimeline } from "../agent-detail/timeline";
import type { DetectedHarness, EffortCatalog, ModelCatalog, ModelOption } from "../agent/api";
import type { DbEvent, JsonValue } from "../../../src-tauri/src/db/api";
import type { Plan, PlanTask, Session } from "./types";
import type { Team } from "../teams/api";
import { autocompleteRoutes } from "../routing/suggest";
import { ComposerPicker } from "../picker/ComposerPicker";
import type { ModelTarget } from "../picker/selection";

/** @adr ADR-0018.D1 */
export const RoutingContext = createContext<{ teams: Team[]; catalogs: Record<string, ModelCatalog | "loading" | "error">; error: string | null; onSelectTeam?: (id: string | null) => void }>({ teams: [], catalogs: {}, error: null });
/** @adr ADR-0018.D1 */
export interface ChatProps {
  session: Session | null;
  plan: Plan | null;
  busy: boolean;
  onApprove: (revision: number) => void;
  onOpenAgent: (taskId: string) => void;
  onPlanChange?: (updatedPlan: Plan) => void;
  prompt: string;
  onPromptChange: (value: string) => void;
  onToggleWorktree: () => void;
  onToggleConcise?: () => void;
  onCreateSession: () => void;
  error: string | null;
  loading: boolean;
  harnesses?: DetectedHarness[];
  selectedHarness?: string | null;
  onSelectPicker?: (harnessId: string, modelId: ModelTarget, effort: string | null) => void;
  onProbePicker?: (harnessId: string, refresh?: boolean) => void;
  onPickerSettings?: () => void;
  openPickerSignal?: number;
  onPickerSignalHandled?: () => void;
  pickerCatalogs?: Record<string, ModelCatalog | "loading" | "error">;
  modelCatalog?: ModelCatalog | "loading" | "error";
  onSend?: () => void;
  events?: DbEvent[] | null;
  eventsError?: string | null;
  eventsTruncated?: boolean;
  scrollRef?: React.Ref<HTMLElement>;
  nonGit?: boolean;
  onPermission?: (taskId: string, requestId: string, decision: "allow" | "deny" | "allow_always") => void;
  permissionsInFlight?: ReadonlySet<string>;
  onMode?: (taskId: string, modeId: string) => void;
  stoppingTaskId?: string | null;
  onStop?: (taskId: string) => void;
  availableSessions?: string[];
  defaultHarness?: string;
  defaultTeam?: string;
  onSubmitHandoff?: (handoffData: Handoff) => void;
}

function RouteInput({ prompt, onPromptChange, harnesses, plan }: { prompt: string; onPromptChange: (value: string) => void; harnesses: DetectedHarness[]; plan: Plan | null }) {
  const routing = useContext(RoutingContext);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState<number | null>(null);
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const prefix = caret === null ? null : /(?:^|\s)(@\S*)$/.exec(prompt.slice(0, caret));
  const tokenStart = prefix && caret !== null ? caret - prefix[1].length : null;
  const suggestions = prefix ? autocompleteRoutes(prefix[1], harnesses, routing.catalogs, routing.teams) : [];
  function selectSuggestion(value: string) {
    if (tokenStart === null || caret === null) return;
    const end = caret + (prompt.slice(caret).match(/^\S*/)?.[0].length ?? 0);
    const completion = value.includes("/") || value.startsWith("@team:") ? `${value} ` : `${value}/`;
    const suffix = prompt.slice(end);
    const next = prompt.slice(0, tokenStart) + completion + (completion.endsWith(" ") ? suffix.replace(/^\s*/, "") : suffix);
    const nextCaret = tokenStart + completion.length;
    onPromptChange(next);
    setCaret(completion.endsWith("/") ? nextCaret : null);
    requestAnimationFrame(() => { textareaRef.current?.focus(); textareaRef.current?.setSelectionRange(nextCaret, nextCaret); });
  }
  return <>
        <div className="relative">
          {suggestions.length > 0 && <div role="listbox" aria-label="Route suggestions" className="absolute bottom-full left-0 z-10 max-h-48 w-full overflow-auto rounded border bg-popover p-1 shadow-md">
            {suggestions.map((item, index) => <button type="button" role="option" aria-selected={index === suggestionIndex % suggestions.length} key={item.value} className="flex w-full justify-between rounded px-2 py-1 text-left text-xs hover:bg-accent" onMouseDown={(event) => event.preventDefault()} onClick={() => selectSuggestion(item.value)}><span>{item.value}</span><span className="text-muted-foreground">{item.availability}</span></button>)}
          </div>}
          <Textarea ref={textareaRef} aria-label="Prompt" value={prompt} onChange={(event) => { onPromptChange(event.target.value); setCaret(event.target.selectionStart); setSuggestionIndex(0); }} onSelect={(event) => { setCaret(event.currentTarget.selectionStart); setSuggestionIndex(0); }} onKeyDown={(event) => {
            if (!suggestions.length) return;
            if (event.key === "Escape") { event.preventDefault(); setCaret(null); }
            else if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setSuggestionIndex((index) => (index + (event.key === "ArrowDown" ? 1 : suggestions.length - 1)) % suggestions.length); }
            else if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); selectSuggestion(suggestions[suggestionIndex % suggestions.length].value); }
          }} placeholder={showsPlanCard(plan) ? PLAN_COMPOSER_PLACEHOLDER : "Describe the goal…"} className="min-h-16 resize-none border-0 shadow-none focus-visible:ring-0" />
        </div>
        {routing.error && <p role="alert" className="px-3 text-xs text-destructive">{routing.error}</p>}
  </>;
}

function TeamPicker({ session }: { session: Session | null }) {
  const routing = useContext(RoutingContext);
  return <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="sm" disabled={!session || !routing.onSelectTeam} className="h-7 px-2 text-xs">Team: {routing.teams.find((team) => team.id === session?.team)?.name ?? "No team"}<ChevronDown className="ml-1 size-3.5" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-48 p-1">
              <DropdownMenuItem onClick={() => routing.onSelectTeam?.(null)}>No team</DropdownMenuItem>
              {routing.teams.map((team) => <DropdownMenuItem key={team.id} onClick={() => routing.onSelectTeam?.(team.id)}>{team.name}</DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
  </>;
}

/** @adr ADR-0031.D1 */
/** @adr ADR-0037.D3 */
export function Chat({
  session,
  plan,
  busy,
  onApprove,
  onOpenAgent,
  prompt,
  onPromptChange,
  onToggleWorktree,
  onToggleConcise,
  onCreateSession,
  error,
  loading,
  harnesses = [],
  selectedHarness = null,
  modelCatalog,
  onSelectPicker,
  onProbePicker,
  onPickerSettings,
  openPickerSignal,
  onPickerSignalHandled,
  pickerCatalogs,
  onSend,
  events = null,
  eventsError,
  eventsTruncated,
  scrollRef,
  nonGit = false,
  onPermission,
  permissionsInFlight,
  onMode,
  stoppingTaskId = null,
  onStop,
  onPlanChange,
  availableSessions,
  defaultHarness,
  defaultTeam,
  onSubmitHandoff,
}: ChatProps) {
  const [editedTasks, setEditedTasks] = useState<PlanTask[]>(plan?.tasks ?? []);
  const [planFeedback, setPlanFeedback] = useState<string>("");

  useEffect(() => {
    setEditedTasks(plan?.tasks ?? []);
  }, [plan?.session_id, plan?.revision]);

  const currentSendState = sendState({
    text: prompt,
    harness: selectedHarness ?? (session?.team || /(?:^|\s)@\S+/.test(prompt) ? "route" : null),
    plan,
  });
  const sendDisabled = !currentSendState.enabled || !session;
  const tasks = plan?.tasks ?? [];
  const parts = tasks.map((t) => ({ task: t, ...partitionChatTimeline(events ?? [], t) }));
  const chatItems = parts.flatMap(({ task: t, chatItems: items }) => items.map((event) => ({ task: t, event }))).sort((a, b) => a.event.id - b.event.id);
  const chatIds = new Set(chatItems.map(({ event }) => event.id));
  const activityItems = (events ?? []).filter((event) => !chatIds.has(event.id));
  const task = tasks.length === 1 ? tasks[0] : null;
  let modes: { id: string; name: string }[] = [];
  let currentMode: string | null = null;
  let liveModels: ModelOption[] | null = null;
  let liveModelId: string | null | undefined;
  let liveEffort: EffortCatalog | null | undefined;
  for (const event of events ?? []) {
    const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload as Record<string, JsonValue> : {};
    if (!task || payload.plan_task_id !== task.id) continue;
    if (event.kind === "session_modes" && Array.isArray(payload.available)) {
      modes = payload.available.flatMap((mode) => mode && typeof mode === "object" && !Array.isArray(mode) && typeof mode.id === "string" && typeof mode.name === "string" ? [{ id: mode.id, name: mode.name }] : []);
      currentMode = typeof payload.current === "string" ? payload.current : null;
    } else if (event.kind === "session_mode_changed") {
      currentMode = typeof payload.current === "string" ? payload.current : null;
    } else if (event.kind === "session_models" && Array.isArray(payload.available)) {
      liveModels = payload.available.flatMap((m) => m && typeof m === "object" && !Array.isArray(m) && typeof m.id === "string" && typeof m.name === "string" ? [{ id: m.id, name: m.name }] : []);
      liveModelId = typeof payload.current === "string" ? payload.current : null;
    } else if (event.kind === "session_model_changed") {
      liveModelId = typeof payload.current === "string" ? payload.current : null;
    } else if (event.kind === "session_efforts" && payload.configId === null) {
      liveEffort = null;
    } else if (event.kind === "session_efforts" && Array.isArray(payload.available) && typeof payload.configId === "string" && (payload.kind === "select" || payload.kind === "boolean")) {
      liveEffort = { configId: payload.configId, kind: payload.kind, options: payload.available.flatMap((value) => value && typeof value === "object" && !Array.isArray(value) && typeof value.id === "string" && typeof value.name === "string" ? [{ id: value.id, name: value.name, description: typeof value.description === "string" ? value.description : null }] : []), current: typeof payload.current === "string" ? payload.current : null };
    } else if (event.kind === "session_effort_changed" && liveEffort) {
      liveEffort = { ...liveEffort, current: typeof payload.current === "string" ? payload.current : null };
    }
  }

  const pickerState = modelPickerState(modelCatalog);
  const isRunActive = Boolean(task && (task.status === "running" || task.status === "review"));
  const activeModelId = isRunActive && liveModelId !== undefined ? liveModelId : (session?.model ?? null);
  const availableModels = isRunActive ? liveModels ?? [] : pickerState.models;
  const liveCatalog: ModelCatalog | null = isRunActive && liveModels !== null ? { status: liveModels.length ? "ready" : "unadvertised", note: null, currentModel: liveModelId ?? null, models: liveModels, effort: liveEffort ?? null } : null;
  const selectedPickerCatalog = liveCatalog ?? (modelCatalog && typeof modelCatalog !== "string" && isRunActive ? { ...modelCatalog, models: availableModels } : modelCatalog);

  return <>
    <section ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
      <div className="mx-auto flex w-full flex-col gap-5 px-6 py-8 max-w-(--chat-max-width)" style={{ "--chat-max-width": "calc(720 * var(--fw))" } as React.CSSProperties}>
        {error && <p role="alert" className="text-sm text-muted-foreground">{error}</p>}
        {!session ? loading ? <div aria-busy="true" aria-label="Loading chat" className="space-y-4 py-8"><Skeleton className="h-12 w-3/4" /><Skeleton className="ml-auto h-16 w-4/5" /><Skeleton className="h-12 w-2/3" /></div> : <div className="flex flex-col items-center gap-3 py-20 text-center text-sm text-muted-foreground">No session selected. Choose a project to create a session.<Button variant="outline" onClick={onCreateSession} disabled={loading}>New session</Button></div> : <>
          {showsPlanCard(plan) && plan && <PlanCard plan={plan} busy={busy} onApprove={onApprove} onPlanChange={onPlanChange} harnesses={harnesses} pickerCatalogs={pickerCatalogs} tasks={editedTasks} onTasksChange={setEditedTasks} feedback={planFeedback} onFeedbackChange={setPlanFeedback} defaultHarness={defaultHarness ?? selectedHarness ?? undefined} defaultTeam={defaultTeam ?? session.team ?? undefined} />}
          {plan?.tasks_started && tasks.length > 1 && tasks.map((item) => <SubAgentCard key={item.id} task={item} events={events} onOpen={() => onOpenAgent(item.id)} workspaceRoot={session.workspacePath} sessionTitle={session.title} availableSessions={availableSessions} onSubmitHandoff={onSubmitHandoff} />)}
          {task && plan?.tasks_started && (
            <div className="flex items-center justify-between rounded-lg border border-border bg-card px-3 py-2 text-sm">
              <div className="flex items-center gap-2 text-muted-foreground">
                {task.status === "running" ? (
                  <span role="status">Agent working…</span>
                ) : (
                  <span className="capitalize">{task.status}</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => onOpenAgent(task.id)}>
                  Open agent
                </Button>
                {(task.status === "running" || task.status === "review") && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    disabled={stoppingTaskId === task.id}
                    onClick={() => onStop?.(task.id)}
                  >
                    {stoppingTaskId === task.id ? "Stopping…" : "Stop"}
                  </Button>
                )}
              </div>
            </div>
          )}
          {eventsError && <p role="alert">{eventsError}</p>}
          {eventsTruncated && <p role="status">Showing the first 5,000 events</p>}
          {events === null && !eventsError && <div aria-busy="true" aria-label="Loading chat" className="space-y-4"><Skeleton className="h-12 w-3/4" /><Skeleton className="ml-auto h-16 w-4/5" /><Skeleton className="h-12 w-2/3" /></div>}
          {chatItems.map(({ task: itemTask, event }) => {
            const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload as Record<string, JsonValue> : {};
            if (event.kind === "user_message" || event.kind === "queued_message") {
              const isPending = event.kind === "queued_message";
              return (
                <div key={event.id} data-chat-role="user" data-pending={isPending ? "true" : undefined} className={`self-end max-w-[80%] rounded-lg px-3 py-2 text-sm text-foreground ${isPending ? "bg-surface-elevated/70 opacity-80" : "bg-surface-elevated"}`}>
                  <p className="whitespace-pre-wrap">{typeof payload.text === "string" ? payload.text : ""}</p>
                </div>
              );
            }
            if (event.kind === "agent_message") {
              return (
                <div key={event.id} data-chat-role="assistant" className="text-sm text-foreground">
                  <p className="whitespace-pre-wrap">{typeof payload.text === "string" ? payload.text : ""}</p>
                </div>
              );
            }
            if (event.kind === "undelivered_message") {
              return <p key={event.id} role="alert" className="text-sm text-destructive">Message not delivered: “{typeof payload.text === "string" ? payload.text : ""}”</p>;
            }
            const requestId = String(payload.request_id ?? event.id);
            const operation = typeof payload.operation === "string" ? payload.operation : "";
            const target = typeof payload.target === "string" ? payload.target : "";
            return (
              <div key={event.id} className="rounded-lg border border-warning/45 bg-card p-3 text-sm">
                <div className="mb-2 text-[11px] font-medium text-warning">PERMISSION REQUIRED</div>
                <p>{[operation, target].filter(Boolean).join(" ") || "Operation requested"}</p>
                <div className="flex gap-2 pt-2">
                  <Button type="button" size="sm" variant="outline" disabled={payload.can_deny === false || Boolean(permissionsInFlight?.has(`${session?.id}:${itemTask.id}:${requestId}`))} onClick={() => onPermission?.(itemTask.id, requestId, "deny")}>Deny</Button>
                  <Button type="button" size="sm" disabled={payload.can_allow === false || Boolean(permissionsInFlight?.has(`${session?.id}:${itemTask.id}:${requestId}`))} onClick={() => onPermission?.(itemTask.id, requestId, "allow")}>Allow</Button>
                  {payload.allow_always === true && <Button type="button" size="sm" variant="outline" disabled={Boolean(permissionsInFlight?.has(`${session?.id}:${itemTask.id}:${requestId}`))} onClick={() => onPermission?.(itemTask.id, requestId, "allow_always")}>Always allow</Button>}
                </div>
              </div>
            );
          })}
          {tasks.length > 1 && tasks.some((item) => item.status === "running") && (
            <p role="status" className="text-sm text-muted-foreground">Agent working…</p>
          )}
          {activityItems.length > 0 && <details className="rounded-lg border border-border bg-card p-3 text-sm"><summary className="cursor-pointer">Activity ({activityItems.length})</summary><ul className="mt-2 space-y-1 text-xs text-muted-foreground">{activityItems.map((event) => { const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload as Record<string, JsonValue> : {}; const detail = [payload.tool, payload.target, payload.text, payload.status].find((value) => typeof value === "string"); return <li key={event.id} className="truncate">{event.kind}{typeof detail === "string" ? `: ${detail}` : ""}</li>; })}</ul></details>}
        </>}
      </div>
    </section>
    <div className="mx-auto w-full px-6 pb-5 max-w-(--chat-max-width)" style={{ "--chat-max-width": "calc(720 * var(--fw))" } as React.CSSProperties}>
      <form onSubmit={(event) => { event.preventDefault(); if (!sendDisabled && onSend) onSend(); }} className="rounded-lg border border-input bg-background focus-within:ring-1 focus-within:ring-ring">
        <RouteInput prompt={prompt} onPromptChange={onPromptChange} harnesses={harnesses} plan={plan} />
        {currentSendState.reason && (
          <p
            id="send-disabled-reason"
            className={currentSendState.reason === "Describe a goal for the agent." ? "sr-only" : "px-3 text-xs text-muted-foreground"}
          >
            {currentSendState.reason}
          </p>
        )}
        <div className="flex items-center gap-3 p-2">
          <TeamPicker session={session} />
          {task && isRunActive && modes.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs">
                  <span>{`Mode: ${modes.find((m) => m.id === currentMode)?.name ?? currentMode ?? "Select mode"}`}</span>
                  <ChevronDown className="ml-1 size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-48 p-1">
                {modes.map((mode) => (
                  <DropdownMenuItem
                    key={mode.id}
                    onClick={() => onMode?.(task.id, mode.id)}
                    className="flex items-center justify-between p-2 text-xs cursor-pointer"
                  >
                    <span>{mode.name}</span>
                    {mode.id === currentMode && <span className="text-xs text-primary">✓</span>}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" disabled>Mode unavailable</Button>}
          <ComposerPicker openPickerSignal={openPickerSignal} onPickerSignalHandled={onPickerSignalHandled} harnesses={harnesses} selectedHarness={selectedHarness} model={activeModelId} effort={session?.effort ?? null} catalogs={{ ...pickerCatalogs, ...(selectedHarness && selectedPickerCatalog ? { [selectedHarness]: selectedPickerCatalog } : {}) }} live={isRunActive} liveEffort={isRunActive ? liveEffort ?? null : undefined} onProbe={(id, refresh) => onProbePicker?.(id, refresh)} onSelect={(id, model, effort) => onSelectPicker?.(id, model, effort)} onEffort={(id, model, effort) => onSelectPicker?.(id, model, effort)} onSettings={() => onPickerSettings?.()} />
          <label className="flex items-center gap-2 text-xs text-muted-foreground"><Switch checked={session?.conciseReplies ?? false} onCheckedChange={onToggleConcise} disabled={!session} />Concise</label>
          <label title={nonGit ? "Not a git repository: worktree isolation is unavailable" : undefined} className="flex items-center gap-2 text-xs text-muted-foreground"><Switch checked={!nonGit && (session?.optInWorktree ?? false)} onCheckedChange={onToggleWorktree} disabled={!session || nonGit} />Worktree{nonGit && <span>Not a git repository: worktree isolation is unavailable</span>}</label>
          <Button type="submit" size="icon-sm" disabled={sendDisabled} aria-label="Send" aria-describedby={currentSendState.reason ? "send-disabled-reason" : undefined} className="ml-auto"><ArrowUp className="size-4" /></Button>
        </div>
      </form>
    </div>
  </>;
}
