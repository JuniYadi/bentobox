import { eventTurnLabel, ScrollRail } from "../../components/ui/scroll-rail";
import { CollapsibleContent } from "../../components/ui/collapsible-content";
import { Fragment, createContext, useContext, useEffect, useRef, useState } from "react";
import { ArrowUp, ChevronDown, Copy, Check, GitFork, MoreHorizontal, Paperclip } from "lucide-react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { isTauri } from "@tauri-apps/api/core";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { appendAttachments, attachmentFilters, attachmentLabel, attachmentReadClipboard, extractAttachedImages, hasClipboardAttachment, reviewAttachments, type AttachmentReview, type AttachmentStat, MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES } from "./attachments";
import { extractPastes, fileEntry, inlineEntry, parsePaste, pasteKind, savePaste } from "./pastes";
import { PasteChip } from "../../components/composer/PasteChip";
import { ChatImageAttachments, ImagePreviewModal, type ImagePreviewTarget } from "./ChatImageAttachments";
import { copyText, forkOrigin } from "./replies";
import { escapeDiffControls, escapePathControls, formatPermissionPrefixLabel, permissionDiffUnavailableMessage, sanitizeOperationText } from "./permission";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { PLAN_COMPOSER_PLACEHOLDER, PlanCard, showsPlanCard } from "./PlanCard";
import { isSubAgent, modelPickerState, parsePlanCommand, primaryTasks, runningSubAgents, sendState, splitRoutingNote } from "./composer";
import { AgentRail, activeAgents, agentElapsed, recentAgents } from "./AgentRail";
import { ChangedFiles } from "./ChangedFiles";
import { PlanSteps, planEntries } from "./activity/PlanSteps";
import { ToolActivity } from "./activity/ToolActivity";
import { summarizeTurn, thoughtText } from "./activity/tools";
import { changedFiles } from "./changes";
import { SubAgentCard } from "../agent-detail";
import { HandoffModal, type HandoffSelection } from "../handoff/HandoffModal";
import { revisePlan, forkFromBranch, attachmentStats, type ForkedSession } from "./api";
import { partitionChatTimeline, slotWait, taskEvents, waitReason } from "../agent-detail/timeline";
import type { DetectedHarness, EffortCatalog, ModelCatalog, ModelOption } from "../agent/api";
import type { DbEvent, JsonValue } from "../../../src-tauri/src/db/api";
import type { Plan, PlanTask, Session } from "./types";
import type { Team } from "../teams/api";
import { autocompleteRoutes } from "../routing/suggest";
import { searchFiles } from "../files/api";
import { isFileReference } from "../files/reference";
import { formatInlineRoute, parseInlineRoute, removeInlineRoute, type InlineRoute } from "../routing/parser";
import { ComposerPicker } from "../picker/ComposerPicker";
import type { ModelTarget } from "../picker/selection";
import { Markdown } from "../../components/markdown/Markdown";
import { onRunnerStream, runnerSend } from "../runner/api";
import { runInSidebarTerminal, sendToSidebarTerminal } from "../terminal/runner";
import { Message, MessageContent } from "../../components/ui/message";
import { Bubble, BubbleContent } from "../../components/ui/bubble";
import { Marker, MarkerContent } from "../../components/ui/marker";
import { MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerItem, MessageScrollerProvider, MessageScrollerViewport, useMessageScroller, useMessageScrollerScrollable } from "../../components/ui/message-scroller";
import { AnswerAnchor } from "./AnswerAnchor";
import { Confirmation, ConfirmationActions, ConfirmationDescription, ConfirmationHeader, ConfirmationNote, ConfirmationState, ConfirmationTitle } from "../../components/chat/confirmation";
import { BranchChip } from "./BranchChip";
import { ContextUsage } from "../../components/chat/context";
import { Reasoning } from "../../components/chat/reasoning";
import { Suggestion, Suggestions, followUpSuggestions } from "../../components/chat/suggestion";
import { PromptShell } from "../../components/composer/PromptShell";
import { AttachmentChips } from "../../components/composer/AttachmentChips";
import { PromptEditor, type PromptEditorHandle } from "../../components/markdown/PromptEditor";
import { runnerRetry } from "../runner/api";
import { projectSettingsGet, settingsGet, settingsSet, type ProjectSettings } from "../settings/api";
import { defaultShortcuts, formatShortcut, isMacPlatform } from "../../components/layout/keyboard";

/** @adr ADR-0018.D1 */
export const RoutingContext = createContext<{ teams: Team[]; catalogs: Record<string, ModelCatalog | "loading" | "error">; error: string | null; ensureCatalog?: (harnessId: string) => void; onSelectTeam?: (id: string | null) => void }>({ teams: [], catalogs: {}, error: null });
/** @adr ADR-0018.D1 */
/** @adr ADR-0040.D2 */
/** @adr ADR-0052.D1 */
/** @adr ADR-0052.D6 */
export interface ChatProps {
  session: Session | null;
  draft?: boolean;
  draftSelection?: { model: ModelTarget; effort: string | null } | null;
  plan: Plan | null;
  busy: boolean;
  onApprove: (revision: number) => void;
  onOpenAgent: (taskId: string) => void;
  onDismiss?: () => void;
  onPlanChange?: (updatedPlan: Plan) => void;
  prompt: string;
  onPromptChange: (value: string) => void;
  onToggleWorktree: () => void;
  onToggleConcise?: () => void;
  onCreateSession: () => void;
  error: string | null;
  loading: boolean;
  planLoading?: boolean;
  harnesses?: DetectedHarness[];
  selectedHarness?: string | null;
  onSelectPicker?: (harnessId: string, modelId: ModelTarget, effort: string | null, effortExplicit?: boolean) => void;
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
  /** Project root used for the branch chip and `@` file suggestions. @adr ADR-0067.D3 */
  projectPath?: string;
  projectId?: number;
  onPermission?: (taskId: string, requestId: string, decision: "allow" | "deny" | "allow_always" | "allow_always_project" | "allow_always_user") => void;
  permissionsInFlight?: ReadonlySet<string>;
  onMode?: (taskId: string, modeId: string) => void;
  stoppingTaskId?: string | null;
  onStop?: (taskId: string) => void;
  onStopAgents?: (taskIds: string[]) => void;
  /** Sends the agent's advertised compact command on the live session (ADR-0049.D3). */
  onCompact?: (taskId: string) => void;
  defaultHarness?: string;
  defaultTeam?: string;
  onSubmitHandoff?: (taskId: string, selection: HandoffSelection) => Promise<void>;
  handoffSessions?: { id: number; title: string }[];
  onForked?: (forked: ForkedSession) => void;
  attachments?: string[];
  onAttach?: (paths: string[]) => void;
  onBeginAttach?: () => { review: (paths: string[], stats: AttachmentStat[]) => AttachmentReview; finish: () => void; isCurrent: () => boolean };
  onDetachAttachment?: (path: string) => void;
  shortcutHint?: string;
}

function RouteInput({ prompt, onPromptChange, onSend, onPaste, harnesses, plan, root }: { prompt: string; onPromptChange: (value: string) => void; onSend?: () => void; onPaste?: (event: ClipboardEvent) => boolean; harnesses: DetectedHarness[]; plan: Plan | null; root?: string }) {
  const routing = useContext(RoutingContext);
  const editorRef = useRef<PromptEditorHandle>(null);
  const [caret, setCaret] = useState<number | null>(null);
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const prefix = caret === null ? null : /(?:^|\s)(@\S*)$/.exec(prompt.slice(0, caret));
  const tokenStart = prefix && caret !== null ? caret - prefix[1].length : null;
  const [fileMatches, setFileMatches] = useState<{ query: string; paths: string[] }>({ query: "", paths: [] });
  const fileQuery = prefix && !prefix[1].startsWith("@team:") ? prefix[1].slice(1) : null;
  useEffect(() => {
    if (!root || fileQuery === null || fileQuery.includes(":")) return;
    let cancelled = false;
    const timer = setTimeout(() => { searchFiles(root, fileQuery).then((paths) => { if (!cancelled) setFileMatches({ query: fileQuery, paths }); }).catch(() => { if (!cancelled) setFileMatches({ query: fileQuery, paths: [] }); }); }, 80);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [root, fileQuery]);
  const routeSuggestions = prefix ? autocompleteRoutes(prefix[1], harnesses, routing.catalogs, routing.teams) : [];
  const fileSuggestions = fileQuery !== null && fileMatches.query === fileQuery ? fileMatches.paths.map((path) => ({ value: `@${path}`, availability: "File", file: true })) : [];
  const suggestions: Array<{ value: string; availability: string; file?: boolean }> = [...routeSuggestions, ...fileSuggestions];
  function selectSuggestion(value: string, file = false) {
    if (tokenStart === null || caret === null) return;
    const end = caret + (prompt.slice(caret).match(/^\S*/)?.[0].length ?? 0);
    const completion = file || value.includes("/") || value.startsWith("@team:") ? `${value} ` : `${value}/`;
    const suffix = prompt.slice(end);
    const next = prompt.slice(0, tokenStart) + completion + (completion.endsWith(" ") ? suffix.replace(/^\s*/, "") : suffix);
    const nextCaret = tokenStart + completion.length;
    onPromptChange(next);
    setCaret(completion.endsWith("/") ? nextCaret : null);
    requestAnimationFrame(() => { editorRef.current?.focus(); editorRef.current?.setSelection(nextCaret); });
  }
  const candidates = [...prompt.matchAll(/@([^\s/:]+)\/[^\s]+|@team:([^\s]+)/g)].filter((match) => !isFileReference(match[0], harnesses.map((h) => h.capabilities.harness_id)));
  const knownHarnesses = harnesses.map((h) => h.capabilities.harness_id);
  const knownTeams = routing.teams.map((t) => t.name);
  const parseHarnesses = [...knownHarnesses, ...candidates.flatMap((m) => m[1] ? [m[1]] : [])];
  const parseTeams = [...knownTeams, ...candidates.flatMap((m) => m[2] ? [m[2]] : [])];
  const parsed = parseInlineRoute(prompt, parseHarnesses, parseTeams);
  const typedHarness = /(?:^|\s)@([^\s/:]+)\//.exec(prompt)?.[1];
  const catalogState = typedHarness ? routing.catalogs[typedHarness] : undefined;
  const knownTypedHarness = typedHarness && knownHarnesses.includes(typedHarness) ? typedHarness : null;
  useEffect(() => {
    if (knownTypedHarness && !catalogState) routing.ensureCatalog?.(knownTypedHarness);
  }, [knownTypedHarness, catalogState, routing.ensureCatalog]);
  const routeChips = parsed.routes.map((route) => {
    let warning: string | null = null;
    if (route.kind === "harness") {
      const catalog = routing.catalogs[route.harness];
      if (!knownHarnesses.includes(route.harness)) warning = `Unknown harness: ${route.harness}`;
      else if (catalog === "loading" || !catalog) warning = "Checking model…";
      else if (catalog === "error") warning = "Model catalog unavailable";
      else if (!catalog.models.some((model) => model.id === route.model)) warning = `Unknown model: ${route.model}`;
      else if (route.effort && !catalog.effort?.options.some((option) => option.id === route.effort) && !(catalog.effort?.kind === "boolean" && ["true", "false"].includes(route.effort))) warning = `Unknown effort: ${route.effort}`;
    } else if (!knownTeams.includes(route.name)) warning = `Unknown team: ${route.name}`;
    return { route, token: formatInlineRoute(route), warning };
  });
  function removeRoute(route: InlineRoute) {
    onPromptChange(removeInlineRoute(prompt, route, parseHarnesses, parseTeams));
  }
  return (
    <>
      <div className="relative">
        {suggestions.length > 0 && (
          <div role="listbox" aria-label="Route suggestions" className="absolute bottom-full left-0 z-10 max-h-48 w-full overflow-auto rounded border bg-popover p-1 shadow-md">
            {suggestions.map((item, index) => (
              <button type="button" role="option" aria-selected={index === suggestionIndex % suggestions.length} key={item.value} className="flex w-full justify-between rounded px-2 py-1 text-left text-xs hover:bg-accent" onMouseDown={(event) => event.preventDefault()} onClick={() => selectSuggestion(item.value, item.file)}>
                <span>{item.value}</span>
                <span className="text-muted-foreground">{item.availability}</span>
              </button>
            ))}
          </div>
        )}
        <PromptEditor
          ref={editorRef}
          ariaLabel="Prompt"
          value={prompt}
          placeholder={showsPlanCard(plan) ? PLAN_COMPOSER_PLACEHOLDER : "Describe the goal…"}
          onChange={(value, nextCaret) => { onPromptChange(value); setCaret(nextCaret); setSuggestionIndex(0); }}
          onCaret={(nextCaret) => { setCaret(nextCaret); setSuggestionIndex(0); }}
          onPaste={onPaste}
          onKey={(key) => {
            if (key === "Enter") {
              if (suggestions.length > 0) { selectSuggestion(suggestions[suggestionIndex % suggestions.length].value, suggestions[suggestionIndex % suggestions.length].file); return true; }
              if (onSend) { onSend(); return true; }
              return false;
            }
            if (!suggestions.length) return false;
            if (key === "Escape") { setCaret(null); return true; }
            if (key === "ArrowDown" || key === "ArrowUp") { setSuggestionIndex((index) => (index + (key === "ArrowDown" ? 1 : suggestions.length - 1)) % suggestions.length); return true; }
            if (key === "Tab") { selectSuggestion(suggestions[suggestionIndex % suggestions.length].value, suggestions[suggestionIndex % suggestions.length].file); return true; }
            return false;
          }}
        />
      </div>
      {routeChips.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-3 pb-1 text-xs">
          {routeChips.map(({ route, token, warning }) => (
            <span key={token} className="inline-flex items-center gap-1">
              <span className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-xs font-mono" data-route-chip data-feature="CHAT2-5">
                {token}
                <button type="button" aria-label={routeChips.length > 1 ? `Remove route ${token}` : "Remove route"} className="text-sm leading-none text-muted-foreground hover:text-foreground" data-feature="CHAT2-5" onClick={() => removeRoute(route)}>×</button>
              </span>
              {warning && (
                <span className="inline-flex items-center gap-1 text-meta text-muted-foreground">
                  <span className="size-2 shrink-0 rounded-full bg-warning" />
                  {warning}
                  {catalogState === "error" && knownTypedHarness && routing.ensureCatalog && <button type="button" onClick={() => routing.ensureCatalog?.(knownTypedHarness)}>Retry model catalog</button>}
                </span>
              )}
            </span>
          ))}
          <span className="text-muted-foreground">Overrides the session choice for this message.</span>
        </div>
      )}
      {routing.error && <p role="alert" className="px-3 text-xs text-destructive">{routing.error}</p>}
    </>
  );
}

/** @adr ADR-0070.D3 */
/** Drop the anchor spacer once a turn finishes so no big blank area stays below the reply. */
function SpacerReset({ running }: { running: boolean }) {
  const { scrollToEnd } = useMessageScroller();
  const { end } = useMessageScrollerScrollable();
  const wasRunning = useRef(running);
  useEffect(() => {
    const finished = wasRunning.current && !running;
    wasRunning.current = running;
    if (!finished || end) return;
    // Ease the spacer out so the reply settles instead of jumping.
    const spacer = document.querySelector<HTMLElement>("#chat [data-message-scroller-spacer]");
    if (spacer) spacer.style.transition = "height 300ms ease-out";
    requestAnimationFrame(() => scrollToEnd({ behavior: "auto" }));
    window.setTimeout(() => { if (spacer) spacer.style.transition = ""; }, 400);
  }, [running, end, scrollToEnd]);
  return null;
}

/** @adr ADR-0031.D1 */
/** @adr ADR-0037.D3 */
/** @adr ADR-0040.D2 */
/** @adr ADR-0044.D1 */
/** @adr ADR-0049.D1 */
/** @adr ADR-0049.D3 */
/** @adr ADR-0054.D1 */
/** @adr ADR-0052.D6 */
export function Chat({
  session,
  draft: isDraft = false,
  draftSelection,
  plan,
  busy,
  onApprove,
  onDismiss,
  onOpenAgent,
  prompt,
  onPromptChange,
  onToggleWorktree,
  onToggleConcise,
  onCreateSession,
  error,
  loading,
  planLoading = false,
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
  projectPath,
  projectId,
  onPermission,
  permissionsInFlight,
  onMode,
  stoppingTaskId = null,
  onStop,
  onStopAgents,
  onCompact,
  onPlanChange,
  defaultHarness,
  defaultTeam,
  onSubmitHandoff,
  handoffSessions = [],
  onForked,
  attachments = [],
  onAttach,
  onBeginAttach,
  onDetachAttachment,
  shortcutHint = formatShortcut(defaultShortcuts(isMacPlatform()).shortcuts, isMacPlatform()),
}: ChatProps) {
  const { teams, onSelectTeam } = useContext(RoutingContext);
  const chatWrapperRef = useRef<HTMLDivElement>(null);
  const [showRail, setShowRail] = useState(false);
  const composerRef = useRef<HTMLFormElement>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [attachError, setAttachError] = useState<{ message: string; isCurrent: () => boolean } | null>(null);
  useEffect(() => { setDraggingFiles(false); }, [session?.id, isDraft, projectId]);
  const [forkState, setForkState] = useState<{ busy: string | null; error: string | null }>({ busy: null, error: null });
  const [copyResult, setCopyResult] = useState<{ id: number; ok: boolean } | null>(null);
  const [liveStream, setLiveStream] = useState<{ taskId: string; kind: "agent_message" | "agent_thought"; text: string; flushedEventId: number | null } | null>(null);
  const eventsRef = useRef(events);
  eventsRef.current = events;
  useEffect(() => {
    setLiveStream(null);
    const sessionId = session?.id;
    if (!sessionId || !isTauri()) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void onRunnerStream((notice) => {
      if (!active || notice.sessionId !== sessionId || notice.parentToolCallId) return;
      if (notice.kind !== "agent_message" && notice.kind !== "agent_thought") return;
      if (notice.flushed) {
        const persisted = notice.eventId !== undefined && (eventsRef.current ?? []).some((e) => e.id >= notice.eventId!);
        setLiveStream((current) => {
          if (!current || current.taskId !== notice.taskId || current.kind !== notice.kind) return current;
          return persisted ? null : { ...current, flushedEventId: notice.eventId ?? null };
        });
        return;
      }
      setLiveStream({ taskId: notice.taskId, kind: notice.kind, text: notice.text, flushedEventId: null });
    }).then((cleanup) => {
      if (active) unlisten = cleanup;
      else cleanup();
    }).catch(() => {});
    return () => { active = false; unlisten?.(); };
  }, [session?.id]);
  useEffect(() => {
    if (!liveStream || liveStream.flushedEventId === null) return;
    if ((events ?? []).some((e) => e.id >= liveStream.flushedEventId!)) {
      setLiveStream(null);
    }
  }, [events, liveStream]);
  const [imagePreview, setImagePreview] = useState<ImagePreviewTarget | null>(null);
  useEffect(() => {
    const wrapper = chatWrapperRef.current;
    if (!wrapper || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setShowRail(entry.contentRect.width >= 1060));
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, []);
  const [editedTasks, setEditedTasks] = useState<PlanTask[]>(plan?.tasks ?? []);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [planFeedback, setPlanFeedback] = useState<string>("");
  const [revisionBusy, setRevisionBusy] = useState(false);
  const [revisionError, setRevisionError] = useState<string | null>(null);
  const revisionLock = useRef(false);
  const activeSessionRef = useRef(session?.id);
  activeSessionRef.current = session?.id;
  const draftRef = useRef({ prompt, promptVersion: 0, attachments: new Map(attachments.map((path) => [path, 0])), nextVersion: 1 });
  const draft = draftRef.current;
  if (draft.prompt !== prompt) { draft.prompt = prompt; draft.promptVersion++; }
  for (const path of draft.attachments.keys()) if (!attachments.includes(path)) draft.attachments.delete(path);
  for (const path of attachments) if (!draft.attachments.has(path)) draft.attachments.set(path, draft.nextVersion++);
  const sentDraft = () => ({ promptVersion: draft.promptVersion, attachments: new Map(draft.attachments) });
  const clearSentDraft = (sent: { promptVersion: number; attachments: Map<string, number> }) => {
    if (draftRef.current.promptVersion === sent.promptVersion) onPromptChange("");
    for (const [path, version] of sent.attachments) {
      if (draftRef.current.attachments.get(path) === version) onDetachAttachment?.(path);
    }
  };
  const [savingPastes, setSavingPastes] = useState<Array<() => boolean>>([]);
  const savingPaste = savingPastes.some((isCurrent) => isCurrent());
  const hasPaste = attachments.some((entry) => parsePaste(entry));
  const reviseFromComposer = async () => {
    if (!plan || (!prompt.trim() && !hasPaste) || revisionLock.current || revisionBusy || busy) return;
    revisionLock.current = true;
    setRevisionBusy(true);
    setRevisionError(null);
    const sent = sentDraft();
    try {
      const revised = await revisePlan(plan.session_id, editedTasks, appendAttachments(prompt.trim(), attachments), plan.revision);
      if (activeSessionRef.current === plan.session_id) { onPlanChange?.(revised); clearSentDraft(sent); }
    } catch (reason) { if (activeSessionRef.current === plan.session_id) setRevisionError(`Revision failed: ${String(reason)}`); }
    finally { revisionLock.current = false; setRevisionBusy(false); }
  };
  const [taskDefaults, setTaskDefaults] = useState<{ projectId: number; settings: ProjectSettings; effort: string | null } | null>(null);
  const [defaultsError, setDefaultsError] = useState<string | null>(null);
  useEffect(() => {
    if (projectId === undefined) return;
    let active = true;
    let generation = 0;
    const load = () => {
      const current = ++generation;
      setTaskDefaults(null);
      setDefaultsError(null);
      void Promise.all([projectSettingsGet(projectId), settingsGet("worktrees.default_opt_in"), settingsGet("routing.default_effort")]).then(([settings, worktree, effort]) => {
        if (!active || current !== generation) return;
        setTaskDefaults({ projectId, settings: settings ?? { harness: null, model: null, effort: null, team: null, worktree: worktree === true }, effort: typeof effort === "string" ? effort : null });
      }).catch((reason) => { if (active && current === generation) setDefaultsError(`Could not load project defaults: ${String(reason)}`); });
    };
    load();
    window.addEventListener("bentobox-project-settings-changed", load);
    return () => { active = false; window.removeEventListener("bentobox-project-settings-changed", load); };
  }, [projectId]);

  useEffect(() => {
    setEditedTasks(plan?.tasks ?? []);
  }, [plan?.session_id, plan?.revision]);
  /** @adr ADR-0058.D1 */
  const effectiveScrollRef = (element: HTMLElement | null) => {
    if (typeof scrollRef === "function") scrollRef(element);
    else if (scrollRef) scrollRef.current = element;
  };
  const answerIds: number[] = [];
  const [errorDismissed, setErrorDismissed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryMessage, setRetryMessage] = useState<string | null>(null);
  const states = new Map<string, DbEvent>();
  for (const event of events ?? []) {
    if (event.kind !== "task_state" && event.kind !== "retry") continue;
    const payload = event.payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload) || typeof payload.plan_task_id !== "string") continue;
    states.set(payload.plan_task_id, event);
  }
  const failure = [...states.entries()].filter(([id, event]) => primaryTasks(plan).some((item) => item.id === id && item.status === "failed") && event.kind === "task_state" && event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) && event.payload.status === "failed").sort((a, b) => b[1].id - a[1].id)[0];
  const failureId = failure?.[1].id;
  const failureReason = failure && failure[1].payload && typeof failure[1].payload === "object" && !Array.isArray(failure[1].payload) && typeof failure[1].payload.reason === "string" ? failure[1].payload.reason.trim() : "";
  const failureMessage = failureReason === "interrupted" ? "The last response was interrupted because BentoBox closed while it was running." : failureReason ? `The last response failed: ${failureReason}` : "The last response failed. No reason was recorded.";
  const retryGeneration = useRef(0);
  useEffect(() => {
    retryGeneration.current++;
    setErrorDismissed(false);
    setRetrying(false);
    setRetryMessage(null);
  }, [session?.id, failureId]);

  const triggerRetry = () => {
    if (!session || !failure || retrying) return;
    const generation = retryGeneration.current;
    setRetrying(true);
    setRetryMessage("Retrying the last response…");
    void runnerRetry(session.id, failure[0]).then(() => {
      if (generation !== retryGeneration.current) return;
      setRetryMessage(null);
      setErrorDismissed(true);
      setRetrying(false);
    }).catch((err) => {
      if (generation !== retryGeneration.current) return;
      setRetrying(false);
      setRetryMessage(`Retry failed: ${String(err)}`);
    });
  };


  const [showActivity, setShowActivity] = useState(false);
  const [activityError, setActivityError] = useState<string | null>(null);
  const activityWrite = useRef(0);
  useEffect(() => {
    let active = true;
    void settingsGet("chat.show_activity")
      .then((value) => { if (active && typeof value === "boolean") setShowActivity(value); })
      .catch((reason: unknown) => { if (active) setActivityError(`Show activity unavailable: ${String(reason)}`); });
    return () => { active = false; };
  }, []);
  const [autoCompact, setAutoCompact] = useState(true);
  useEffect(() => {
    let active = true;
    void settingsGet("chat.auto_compact").then((value) => { if (active && typeof value === "boolean") setAutoCompact(value); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const showingPlan = showsPlanCard(plan);
  const approvedRoute = showingPlan && plan?.phase === "Approve" && plan.approved && primaryTasks(plan).length === 1 && parseInlineRoute(prompt, harnesses.map((item) => item.capabilities.harness_id), teams.map((item) => item.name)).routes.length > 0;
  // ADR-0096.D1: a message that is only a paste is still a message.
  const sendText = !prompt.trim() && hasPaste ? "pasted text" : prompt;
  const currentSendState = showingPlan && !approvedRoute
    ? { enabled: !!sendText.trim() && !busy && !revisionBusy, reason: null }
    : sendState({ text: sendText, harness: selectedHarness ?? (session?.team || /(?:^|\s)@\S+/.test(prompt) || parsePlanCommand(prompt) !== null ? "route" : null), plan });
  const sendDisabled = savingPaste || busy || planLoading || !currentSendState.enabled || (!session && !isDraft);
  const send = showingPlan && !approvedRoute && parsePlanCommand(prompt) === null ? () => void reviseFromComposer() : onSend;
  const tasks = primaryTasks(plan);
  const runAndSendCommand = async (taskId: string | undefined, command: string) => {
    const cwd = session?.workspacePath ?? projectPath;
    const result = await runInSidebarTerminal(command, cwd);
    const firstLine = command.trim().split("\n")[0] ?? "";
    const label = command.includes("\n") ? `${firstLine} …` : firstLine;
    const body = result.output ? `\`\`\`\n${result.output}\n\`\`\`` : "(no output)";
    const message = `Ran \`${label}\` (exit code ${result.exitCode}):\n\n${body}`;
    const targetTaskId = taskId ?? tasks[0]?.id;
    if (session && targetTaskId) {
      await runnerSend(session.id, targetTaskId, message);
    } else {
      onPromptChange(prompt ? `${prompt}\n\n${message}` : message);
    }
  };
  const runInTerminalOnly = async (command: string) => {
    const cwd = session?.workspacePath ?? projectPath;
    await sendToSidebarTerminal(command, cwd);
  };
  const subAgents = plan?.tasks.filter(isSubAgent) ?? [];
  const runningAgents = runningSubAgents(plan);
  const railAgents = activeAgents(plan?.tasks, plan?.tasks_started ?? false);
  // ADR-0053.D2: an agent seen active stays in the rail as a recent card until dismissed or restarted.
  const [seenActive, setSeenActive] = useState<ReadonlySet<string>>(new Set());
  const [dismissedRecent, setDismissedRecent] = useState<ReadonlySet<string>>(new Set());
  const activeKey = railAgents.map((item) => item.id).join(",");
  useEffect(() => {
    if (!activeKey) return;
    const ids = activeKey.split(",");
    setSeenActive((current) => ids.every((id) => current.has(id)) ? current : new Set([...current, ...ids]));
    setDismissedRecent((current) => ids.some((id) => current.has(id)) ? new Set([...current].filter((id) => !ids.includes(id))) : current);
  }, [activeKey]);
  const recentRail = recentAgents(plan?.tasks, seenActive, dismissedRecent);
  const railVisible = showRail && (railAgents.length > 0 || recentRail.length > 0);
  const forkSource = forkOrigin(events ?? []);
  const cards = tasks.length > 1 ? plan?.tasks ?? [] : subAgents;
  const parts = tasks.map((t) => ({ task: t, ...partitionChatTimeline(events ?? [], t) }));
  // ADR-0049.D1: the conversation of earlier primary runs stays visible after its plan was replaced.
  const planTaskIds = new Set((plan?.tasks ?? []).map((item) => item.id));
  const earlierMessages = (events ?? []).filter((event) => {
    if (event.kind !== "user_message" && event.kind !== "agent_message") return false;
    const data = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload : null;
    if (!data || typeof data.plan_task_id !== "string" || typeof data.text !== "string" || !data.text.trim()) return false;
    return !planTaskIds.has(data.plan_task_id) && !data.plan_task_id.startsWith("sub-") && typeof data.parent_tool_call_id !== "string" && data.synthetic !== true;
  });
  const compactions = sessionCompactions(events ?? [], new Set(tasks.map((item) => item.id)));
  // @adr ADR-0070.D1: sub-agent prompts belong on their cards.
  const chatItems = [
    ...parts.flatMap(({ task: t, chatItems: items }) => items.map((event) => ({ task: t, event }))),
    ...(tasks[0] ? (events ?? []).filter((event) => (event.kind === "subagent_result" || event.kind === "subagent_event" || event.kind === "command_not_run") && !(event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) && event.payload.synthetic === true)).map((event) => ({ task: tasks[0], event })) : []),
  ].sort((a, b) => a.event.id - b.event.id);
  const timeline = [
    ...chatItems.filter(({ event }) => event.kind !== "permission_request").map((item) => ({ kind: "chat" as const, id: item.event.id, ...item })),
    ...(plan?.tasks_started ? cards.map((item) => {
      const first = taskEvents(events ?? [], item).reduce((id, event) => event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) && event.payload.synthetic === true ? id : Math.min(id, event.id), Infinity);
      return { kind: "card" as const, id: first, task: item };
    }) : []),
    ...compactions.map((compaction) => ({ kind: "compaction" as const, id: compaction.id, compaction })),
  ].sort((a, b) => a.id - b.id || (a.kind === b.kind ? 0 : a.kind === "chat" ? -1 : 1));
  const activityItems = parts.flatMap(({ activityItems: items }) => items).filter((event) => event.kind === "tool_call" || event.kind === "tool_call_update" || event.kind === "agent_thought" || event.kind === "permission_resolved" || event.kind === "plan_update").sort((a, b) => a.id - b.id);
  const [activityNow, setActivityNow] = useState(Date.now);
  const hasActiveActivity = activityItems.length > 0 && tasks.some((item) => item.status === "running");
  const ticking = hasActiveActivity || runningAgents.length > 0;
  useEffect(() => {
    if (!ticking) return;
    setActivityNow(Date.now());
    const timer = window.setInterval(() => setActivityNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  const activityByTurn = new Map<number, DbEvent[]>();
  for (const event of activityItems) {
    const preceding = [...chatItems].reverse().find((item) => item.task.id === (event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload.plan_task_id : null) && item.event.kind === "user_message" && item.event.id < event.id);
    if (!preceding) continue;
    const group = activityByTurn.get(preceding.event.id) ?? [];
    group.push(event);
    activityByTurn.set(preceding.event.id, group);
  }
  const activityAnchors = new Map<number, number>();
  for (let i = 0; i < chatItems.length; i++) {
    const { task: turnTask, event } = chatItems[i];
    if (event.kind !== "user_message" || !activityByTurn.has(event.id)) continue;
    let anchor = event.id;
    for (let j = i + 1; j < chatItems.length; j++) {
      const next = chatItems[j];
      if (next.task.id !== turnTask.id) continue;
      if (next.event.kind === "user_message") break;
      if (next.event.kind === "agent_message") anchor = next.event.id;
    }
    activityAnchors.set(anchor, event.id);
  }
  function beginAttach() {
    return onBeginAttach?.() ?? {
      review: (paths: string[], stats: AttachmentStat[]) => {
        const review = reviewAttachments(paths, stats, attachments);
        if (review.accepted.length > 0) onAttach?.(review.accepted);
        return review;
      },
      finish: () => {},
      isCurrent: () => true,
    };
  }
  async function attachPaths(paths: string[], operation = beginAttach()) {
    try {
      const stats: AttachmentStat[] = await attachmentStats(paths);
      const review = operation.review(paths, stats);
      if (review.rejected.length) setAttachError({ message: review.rejected.map((item) => `Skipped ${attachmentLabel(item.path)}: ${item.reason}`).join(" · "), isCurrent: operation.isCurrent });
      else if (operation.isCurrent()) setAttachError((current) => current?.isCurrent() ? null : current);
    } catch (reason) { setAttachError({ message: `Could not attach files: ${String(reason)}`, isCurrent: operation.isCurrent }); }
    finally { operation.finish(); }
  }
  async function attachFiles() {
    const operation = beginAttach();
    try {
      const picked = await openFileDialog({ multiple: true, directory: false, filters: attachmentFilters, ...(session?.workspacePath ? { defaultPath: session.workspacePath } : {}) });
      if (picked !== null) await attachPaths(Array.isArray(picked) ? picked : [picked], operation);
      else operation.finish();
    } catch (reason) { operation.finish(); setAttachError({ message: `Could not attach files: ${String(reason)}`, isCurrent: operation.isCurrent }); }
  }
  function addPaste(entry: string, operation: ReturnType<typeof beginAttach>) {
    const review = operation.review([entry], []);
    if (review.rejected.length) setAttachError({ message: `Skipped pasted text: ${review.rejected[0].reason}`, isCurrent: operation.isCurrent });
  }
  function pasteLongText(text: string): boolean {
    const kind = pasteKind(text);
    // At the attachment cap the text goes into the editor as usual, so nothing is lost.
    if (!kind || attachments.length >= MAX_ATTACHMENTS) return false;
    if (new TextEncoder().encode(text).length > MAX_ATTACHMENT_BYTES) {
      setAttachError({ message: "Skipped pasted text: larger than 10 MB", isCurrent: () => true });
      return true;
    }
    const operation = beginAttach();
    if (kind === "inline") {
      addPaste(inlineEntry(text), operation);
      operation.finish();
      return true;
    }
    setSavingPastes((current) => [...current, operation.isCurrent]);
    void savePaste(text)
      .then((path) => addPaste(fileEntry(path, text), operation))
      .catch((reason) => {
        addPaste(inlineEntry(text), operation);
        setAttachError({ message: `Could not save the paste as a file, sending it inline: ${String(reason)}`, isCurrent: operation.isCurrent });
      })
      .finally(() => {
        operation.finish();
        setSavingPastes((current) => current.filter((item) => item !== operation.isCurrent));
      });
    return true;
  }
  function handlePaste(event: ClipboardEvent): boolean {
    if (!session && !isDraft) return false;
    if (!isTauri() || !hasClipboardAttachment(event.clipboardData)) return pasteLongText(event.clipboardData?.getData("text/plain") ?? "");
    const operation = beginAttach();
    void attachmentReadClipboard()
      .then((paths) => {
        if (paths.length > 0) return attachPaths(paths, operation);
        operation.finish();
      })
      .catch((reason) => {
        operation.finish();
        setAttachError({ message: `Could not paste files: ${String(reason)}`, isCurrent: operation.isCurrent });
      });
    return true;
  }
  const dropHandler = useRef({ enabled: !!session || isDraft, attachPaths });
  dropHandler.current = { enabled: !!session || isDraft, attachPaths };
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "leave") { setDraggingFiles(false); return; }
      const rect = composerRef.current?.getBoundingClientRect();
      const position = event.payload.position;
      const scale = window.devicePixelRatio || 1;
      const inside = !!rect && position.x / scale >= rect.left && position.x / scale <= rect.right && position.y / scale >= rect.top && position.y / scale <= rect.bottom && dropHandler.current.enabled;
      if (event.payload.type === "drop") {
        setDraggingFiles(false);
        if (inside) void dropHandler.current.attachPaths(event.payload.paths);
      } else setDraggingFiles(inside);
    }).then((stop) => { if (disposed) stop(); else unlisten = stop; }).catch(() => {});
    return () => { disposed = true; unlisten?.(); };
  }, []);
  async function forkAgent(taskId: string) {
    if (!session || forkState.busy) return;
    setForkState({ busy: taskId, error: null });
    const sent = sentDraft();
    try {
      const forked = await forkFromBranch(session.id, taskId, appendAttachments(prompt, attachments));
      if (session.id === activeSessionRef.current) { setForkState({ busy: null, error: null }); clearSentDraft(sent); onForked?.(forked); }
    } catch (reason) {
      if (session.id === activeSessionRef.current) setForkState({ busy: null, error: `Could not start a session from ${taskId}: ${String(reason)}` });
    }
  }
  const permissions = chatItems.filter(({ event }) => event.kind === "permission_request");
  const task = tasks.length === 1 ? tasks[0] : null;
  const activeTools = new Map<string, { name: string | null; active: boolean; id: number }>();
  if (task && (task.status === "running" || task.status === "queued")) {
    const own = taskEvents(events ?? [], task);
    const turnStart = own.reduce((last, event) => event.kind === "user_message" ? event.id : last, 0);
    for (const event of own) {
      if (event.id < turnStart || (event.kind !== "tool_call" && event.kind !== "tool_call_update")) continue;
      const data = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload as Record<string, JsonValue> : {};
      const key = typeof data.tool_call_id === "string" && data.tool_call_id ? data.tool_call_id : `event:${event.id}`;
      const status = typeof data.status === "string" ? data.status : null;
      activeTools.set(key, { name: typeof data.tool === "string" ? data.tool : activeTools.get(key)?.name ?? null, active: status !== "completed" && status !== "failed" && status !== "cancelled", id: event.id });
    }
  }
  const activeTool = [...activeTools.values()].filter((tool) => tool.active && tool.name).sort((a, b) => b.id - a.id)[0]?.name ?? null;
  useEffect(() => { setHandoffOpen(false); }, [session?.id, task?.id, task?.status]);
  let modes: { id: string; name: string }[] = [];
  let currentMode: string | null = null;
  let liveModels: ModelOption[] | null = null;
  let liveModelId: string | null | undefined;
  let liveEffort: EffortCatalog | null | undefined;
  let contextUsage: { used: number; size: number } | null = null;
  let agentCommands: string[] = [];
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
    } else if (event.kind === "acp_usage_snapshot" && typeof payload.used === "number" && typeof payload.size === "number") {
      contextUsage = { used: payload.used, size: payload.size };
    } else if (event.kind === "available_commands" && Array.isArray(payload.commands)) {
      agentCommands = payload.commands.filter((name): name is string => typeof name === "string");
    }
  }

  const pickerState = modelPickerState(modelCatalog);
  const isRunActive = Boolean(task && (task.status === "running" || task.status === "review"));
  const isLivePicker = Boolean(isRunActive && task && selectedHarness === task.harness);
  const canCompact = Boolean(task && isRunActive && onCompact && agentCommands.includes("compact"));
  const compacting = compactions.some((item) => item.status === "in_progress");
  const autoCompactKey = useRef<string | null>(null);
  const contextUsed = contextUsage?.used ?? 0;
  const contextSize = contextUsage?.size ?? 0;
  useEffect(() => {
    if (!task || !onCompact || !shouldAutoCompact({ enabled: autoCompact, status: task.status, canCompact, used: contextUsed, size: contextSize, compacting })) return;
    const key = `${task.id}:${contextUsed}`;
    if (autoCompactKey.current === key) return;
    autoCompactKey.current = key;
    onCompact(task.id);
  }, [autoCompact, task, canCompact, contextUsed, contextSize, compacting, onCompact]);
  const activeModelId = isLivePicker && liveModelId !== undefined ? liveModelId : (session?.model ?? (typeof draftSelection?.model === "string" ? draftSelection.model : null));
  const availableModels = isLivePicker ? liveModels ?? [] : pickerState.models;
  const liveCatalog: ModelCatalog | null = isLivePicker && liveModels !== null ? { status: liveModels.length ? "ready" : "unadvertised", note: null, currentModel: liveModelId ?? null, models: liveModels, effort: liveEffort ?? null } : null;
  const selectedPickerCatalog = liveCatalog ?? (modelCatalog && typeof modelCatalog !== "string" && isLivePicker ? { ...modelCatalog, models: availableModels } : modelCatalog);

  const turnProgress = (userId: number, turnTask: PlanTask) => {
    const turnEvents = activityByTurn.get(userId)!;
    const lastActivityId = turnEvents[turnEvents.length - 1].id;
    const following = chatItems.filter((item) => item.task.id === turnTask.id && item.event.id > userId);
    const nextUserId = following.find((item) => item.event.kind === "user_message")?.event.id ?? Infinity;
    const reply = following.find((item) => item.event.kind === "agent_message" && item.event.id > lastActivityId && item.event.id < nextUserId)?.event;
    return { turnEvents, nextUserId, reply, inProgress: turnTask.status === "running" && !reply && nextUserId === Infinity };
  };
  const hasLiveActivity = Boolean(task && task.status === "running" && [...activityByTurn.keys()].some((userId) => {
    const item = chatItems.find((entry) => entry.event.id === userId);
    return item?.task.id === task.id && turnProgress(userId, item.task).inProgress;
  }));

  const renderActivity = (userId: number, turnTask: PlanTask) => {
    const { turnEvents, nextUserId, reply, inProgress } = turnProgress(userId, turnTask);
    const activity = summarizeTurn(turnEvents);
    const times = turnEvents.map((item) => Date.parse(item.created_at)).filter((time) => !Number.isNaN(time));
    const replyTime = reply ? Date.parse(reply.created_at) : NaN;
    const end = inProgress ? activityNow : !Number.isNaN(replyTime) ? replyTime : Math.max(...times);
    const elapsedSeconds = times.length ? Math.max(0, Math.floor((end - Math.min(...times)) / 1000)) : null;
    if (!inProgress && reply) answerIds.push(reply.id);
    const turnChangedFiles = changedFiles(taskEvents(events ?? [], turnTask), userId, nextUserId);
    const thoughts = thoughtText(turnEvents);
    return (
      <div key={`activity-${userId}`} data-chat-role="activity" className="space-y-1.5 text-sm">
        {!inProgress && thoughts && <Reasoning streaming={false} seconds={elapsedSeconds}>{thoughts}</Reasoning>}
        <PlanSteps entries={planEntries(turnEvents)} running={inProgress} />
        <ToolActivity {...activity} inProgress={inProgress} elapsedSeconds={elapsedSeconds} now={activityNow} thoughts={thoughts} defaultOpen={showActivity} stopping={stoppingTaskId === turnTask.id} onStop={() => onStop?.(turnTask.id)} />
        <ChangedFiles files={turnChangedFiles} />
      </div>
    );
  };

  const railTurns = [
    ...earlierMessages
      .filter((event) => event.kind === "user_message")
      .map((event) => ({ id: `earlier-${event.id}`, label: eventTurnLabel(event.payload) })),
    ...timeline
      .filter((entry) => entry.kind === "chat" && entry.event.kind === "user_message")
      .map((entry) => ({
        id: `msg-${entry.id}`,
        label: entry.kind === "chat" ? eventTurnLabel(entry.event.payload) : undefined,
      })),
  ];

  return <>
    <div ref={chatWrapperRef} className="relative flex min-h-0 flex-1 flex-col">
    <div className="flex min-h-0 flex-1">
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
    <SpacerReset running={task?.status === "running"} />
    <MessageScroller className="min-w-0 flex-1">
    <MessageScrollerViewport ref={effectiveScrollRef} className="min-h-0 min-w-0 flex-1 overflow-auto" id="chat" aria-label="Conversation">
      <MessageScrollerContent className={`mx-auto w-full gap-5 py-8 pr-6 max-w-(--chat-max-width) ${railTurns.length > 0 ? "pl-9" : "pl-6"}`} style={{ "--chat-max-width": "calc(720 * var(--fw))" } as React.CSSProperties}>
        {error && <p role="alert" className="text-sm text-muted-foreground">{error}</p>}
        {!errorDismissed && (failure || retryMessage) && (
          <div className="flex items-center gap-2 rounded-md border border-border px-2.5 py-2 text-xs" id="error-banner" role="alert">
            <span className="size-2 shrink-0 rounded-full bg-danger" />
            <span id="error-message" className="flex-1">{retryMessage ?? failureMessage}</span>
            <Button type="button" variant="outline" size="sm" className="h-7 px-3 text-xs" id="retry" data-feature="CHAT2-8" disabled={retrying} onClick={triggerRetry}>
              Retry
            </Button>
            <button type="button" aria-label="Dismiss error" className="grid size-6 place-items-center text-muted-foreground hover:text-foreground" id="dismiss" onClick={() => setErrorDismissed(true)}>
              ×
            </button>
          </div>
        )}

        {!session && !isDraft ? loading ? <div aria-busy="true" aria-label="Loading chat" className="space-y-4 py-8"><Skeleton className="h-12 w-3/4" /><Skeleton className="ml-auto h-16 w-4/5" /><Skeleton className="h-12 w-2/3" /></div> : <div className="flex flex-col items-center gap-3 py-20 text-center text-sm text-muted-foreground">Belum ada session aktif. Buat session baru untuk mulai.<Button variant="outline" onClick={onCreateSession} disabled={loading}>New session</Button></div> : !session ? null : <>
          {planLoading && !plan && <div role="status" aria-busy="true" aria-label="Loading plan" className="space-y-3 rounded-lg border border-border p-3"><Skeleton className="h-5 w-1/3" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>}
          {showsPlanCard(plan) && plan && <PlanCard key={plan.session_id} plan={plan} busy={busy || revisionBusy} error={revisionError ?? defaultsError ?? undefined} onApprove={onApprove} onDismiss={onDismiss} onPlanChange={(updated) => { if (activeSessionRef.current === updated.session_id) onPlanChange?.(updated); }} onRevisionBusyChange={setRevisionBusy} harnesses={harnesses} availableTeams={teams} pickerCatalogs={pickerCatalogs} onProbeCatalog={onProbePicker} tasks={editedTasks} onTasksChange={setEditedTasks} feedback={planFeedback} onFeedbackChange={setPlanFeedback} defaultHarness={defaultHarness ?? selectedHarness ?? undefined} defaultTeam={defaultTeam ?? teams.find((team) => team.role === "orchestrator" && team.isDefault)?.id ?? undefined} taskDefaults={taskDefaults && taskDefaults.projectId === projectId ? { ...taskDefaults.settings, effort: taskDefaults.settings.effort ?? taskDefaults.effort, worktree: !nonGit && taskDefaults.settings.worktree } : undefined} taskDefaultsUnavailable={projectId !== undefined && taskDefaults?.projectId !== projectId} />}
          {eventsError && <p role="alert">{eventsError}</p>}
          {eventsTruncated && <p role="status">Showing the first 5,000 events</p>}
          {events === null && !eventsError && <div aria-busy="true" aria-label="Loading chat" className="space-y-4"><Skeleton className="h-12 w-3/4" /><Skeleton className="ml-auto h-16 w-4/5" /><Skeleton className="h-12 w-2/3" /></div>}
          {earlierMessages.length > 0 && <>
            {earlierMessages.map((event) => {
              const rawText = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) && typeof event.payload.text === "string" ? event.payload.text : "";
              if (event.kind === "user_message") {
                const unpasted = extractPastes(rawText);
                const { text, images } = extractAttachedImages(unpasted.text);
                return <MessageScrollerItem key={`earlier-${event.id}`} messageId={`earlier-${event.id}`} scrollAnchor><Message align="end"><MessageContent><Bubble variant="secondary" align="end" data-chat-role="user" className="*:data-[slot=bubble-content]:bg-surface-elevated"><BubbleContent>{(text || images.length + unpasted.pastes.length === 0) && <CollapsibleContent id={`earlier-${event.id}`} lines={25}><Markdown source={text} breaks /></CollapsibleContent>}<ChatImageAttachments paths={images} onPreview={setImagePreview} />{unpasted.pastes.map((entry) => <PasteChip key={entry} entry={entry} />)}</BubbleContent></Bubble></MessageContent></Message></MessageScrollerItem>;
              }
              return <MessageScrollerItem key={`earlier-${event.id}`} messageId={`earlier-${event.id}`} scrollAnchor={false}><Message data-chat-role="assistant" className="text-foreground"><MessageContent><CollapsibleContent id={`earlier-${event.id}`}><Markdown source={rawText} onRunCommand={session ? (cmd) => runAndSendCommand(tasks[0]?.id, cmd) : undefined} onRunInTerminal={runInTerminalOnly} /></CollapsibleContent></MessageContent></Message></MessageScrollerItem>;
            })}
            {timeline.length > 0 && <Marker variant="separator" role="separator" className="text-meta"><MarkerContent>Continued in a new run</MarkerContent></Marker>}
          </>}
          {timeline.map((entry) => { const node = (() => {
            if (entry.kind === "compaction") {
              const { compaction } = entry;
              const label = compaction.status === "completed" ? "Context compacted" : compaction.status === "failed" ? "Context compaction failed" : compaction.status === "cancelled" ? "Context compaction cancelled" : "Compacting context…";
              return <div key={`compaction-${compaction.id}`} data-chat-role="compaction" className="text-sm"><details className="text-xs text-muted-foreground">
                <summary className={`w-fit cursor-pointer rounded-full border border-border px-2 py-1 ${compaction.status === "failed" ? "text-destructive" : ""}`}>{label}</summary>
                {compaction.error && <p className="pt-1.5 text-destructive">{compaction.error}</p>}
                {compaction.summary.trim() && <div className="pt-1.5"><Markdown source={compaction.summary} /></div>}
              </details></div>;
            }
            if (entry.kind === "card") {
              const item = entry.task;
              return <SubAgentCard key={`card-${item.id}`} task={item} events={events} onStop={onStop} stopping={stoppingTaskId === item.id} onOpen={() => onOpenAgent(item.id)} sourceSessionId={session.id} sessions={handoffSessions} harnesses={harnesses} catalogs={pickerCatalogs} onProbe={onProbePicker} onSubmitHandoff={onSubmitHandoff ? (selection) => onSubmitHandoff(item.id, selection) : undefined} />;
            }
            const { task: turnTask, event } = entry;
            const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload as Record<string, JsonValue> : {};
            if (event.kind === "command_not_run") {
              // ADR-0020.D4: a `/name` the agent does not advertise went as ordinary text.
              return <Marker key={event.id} data-chat-role="command-not-run" className="text-meta"><MarkerContent>/{String(payload.name)} was sent as text: this agent does not offer that command.</MarkerContent></Marker>;
            }
            if (event.kind === "subagent_event") {
              // ADR-0012.D9: lifecycle notices the main agent also received (queued too long, silent).
              return <Marker key={event.id} data-chat-role="subagent-event" className="text-meta"><MarkerContent>{typeof payload.text === "string" ? payload.text : "Sub-agent update"}</MarkerContent></Marker>;
            }
            if (event.kind === "subagent_result") {
              const sub = subAgents.find((item) => item.id === payload.plan_task_id);
              const tools = new Set<string>();
              if (sub) for (const item of taskEvents(events ?? [], sub)) {
                if (item.kind !== "tool_call" && item.kind !== "tool_call_update") continue;
                if (item.payload && typeof item.payload === "object" && !Array.isArray(item.payload) && item.payload.synthetic === true) continue;
                const data = item.payload && typeof item.payload === "object" && !Array.isArray(item.payload) ? item.payload : {};
                tools.add(typeof data.tool_call_id === "string" && data.tool_call_id ? data.tool_call_id : `event:${item.id}`);
              }
              const outcome = payload.outcome === "failed" || payload.outcome === "cancelled" ? payload.outcome : null;
              return <button key={event.id} type="button" data-chat-role="subagent-result" className={`w-fit rounded-full border border-border px-2 py-1 text-left text-xs ${outcome ? "text-destructive" : "text-muted-foreground"}`} onClick={() => onOpenAgent(String(payload.plan_task_id))}>
                Sub-agent {outcome ?? "finished"} · {String(payload.label ?? "Agent")}{typeof payload.duration_secs === "number" ? ` · ${payload.duration_secs}s` : ""}{tools.size ? ` · ${tools.size} ${tools.size === 1 ? "tool" : "tools"}` : ""} ›
              </button>;
            }
            if (event.kind === "user_message" || event.kind === "queued_message") {
              const isPending = event.kind === "queued_message";
              const unpasted = extractPastes(typeof payload.text === "string" ? payload.text : "");
              const routed = splitRoutingNote(unpasted.text);
              const { text, images } = extractAttachedImages(routed.text);
              return (
                <Fragment key={event.id}>
                  <Message align="end"><MessageContent>
                    <Bubble variant="secondary" align="end" data-chat-role="user" data-pending={isPending ? "true" : undefined} className={isPending ? "*:data-[slot=bubble-content]:bg-surface-elevated/70 opacity-80" : "*:data-[slot=bubble-content]:bg-surface-elevated"}>
                      <BubbleContent>
                        {(text || images.length + unpasted.pastes.length === 0) && <CollapsibleContent id={`user-${event.id}`} lines={25}><Markdown source={text} breaks /></CollapsibleContent>}
                        <ChatImageAttachments paths={images} onPreview={setImagePreview} />
                        {unpasted.pastes.map((entry) => <PasteChip key={entry} entry={entry} />)}
                        {routed.targets.length > 0 && <div className="mt-1 text-meta text-muted-foreground">Routed to {routed.targets.join(", ")}</div>}
                      </BubbleContent>
                    </Bubble>
                  </MessageContent></Message>
                  {activityAnchors.has(event.id) && renderActivity(activityAnchors.get(event.id)!, turnTask)}
                </Fragment>
              );
            }
            if (event.kind === "agent_message") {
              const text = typeof payload.text === "string" ? payload.text : "";
              return (
                <Fragment key={event.id}>
                  <Message data-chat-role="assistant" className="group text-foreground"><MessageContent className="relative">
                    <CollapsibleContent id={`reply-${event.id}`} streaming={turnTask.status === "running" && event.id === Math.max(...chatItems.filter((item) => item.task.id === turnTask.id && (item.event.kind === "agent_message" || item.event.kind === "user_message")).map((item) => item.event.id))}><Markdown source={text} onRunCommand={session ? (cmd) => runAndSendCommand(turnTask.id, cmd) : undefined} onRunInTerminal={runInTerminalOnly} /></CollapsibleContent>
                    {text.trim() && <div className={`absolute top-full left-0 z-10 mt-1 flex items-center gap-1 text-meta text-muted-foreground transition-opacity focus-within:pointer-events-auto focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 ${copyResult?.id === event.id && !copyResult.ok ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"}`}>
                      <button type="button" aria-label={copyResult?.id === event.id && !copyResult.ok ? "Copy unavailable" : "Copy reply"} title={copyResult?.id === event.id && !copyResult.ok ? "Copy unavailable" : "Copy reply"} className="inline-flex items-center gap-1 rounded border bg-background/90 px-1.5 hover:bg-surface-elevated" onClick={async () => { const ok = await copyText(text); setCopyResult({ id: event.id, ok }); }}>{copyResult?.id === event.id && copyResult.ok ? <Check className="size-3" aria-hidden="true" /> : <Copy className="size-3" aria-hidden="true" />}{copyResult?.id === event.id ? (copyResult.ok ? "Copied" : "Copy unavailable") : "Copy"}</button>
                    </div>}
                  </MessageContent></Message>
                  {activityAnchors.has(event.id) && renderActivity(activityAnchors.get(event.id)!, turnTask)}
                </Fragment>
              );
            }
            if (event.kind === "undelivered_message") {
              return <div key={event.id} role="alert" className="text-sm text-destructive"><p>Message not delivered:</p><Markdown source={typeof payload.text === "string" ? payload.text : ""} /></div>;
            }
            return null;
          })();
            if (!node) return null;
            const itemKey = entry.kind === "compaction" ? `compaction-${entry.compaction.id}` : entry.kind === "card" ? `card-${entry.task.id}` : String(entry.event.id);
            return <MessageScrollerItem key={itemKey} messageId={entry.kind === "chat" ? `msg-${itemKey}` : itemKey} scrollAnchor={entry.kind === "chat" && entry.event.kind === "user_message"} className="flex flex-col gap-5">{node}</MessageScrollerItem>;
          })}
          {tasks.length > 1 && tasks.some((item) => item.status === "running") && (
            <p role="status" className="text-sm text-muted-foreground">Agent working…</p>
          )}
          {liveStream && liveStream.kind === "agent_message" && liveStream.text.trim() && tasks.some((item) => item.id === liveStream.taskId && item.status === "running") && (
            <Message data-chat-role="assistant" data-streaming="true" className="text-foreground"><MessageContent>
              <CollapsibleContent id="reply-live" streaming><Markdown source={liveStream.text} onRunCommand={session ? (cmd) => runAndSendCommand(liveStream.taskId, cmd) : undefined} onRunInTerminal={runInTerminalOnly} /></CollapsibleContent>
            </MessageContent></Message>
          )}
          {task && plan?.tasks_started && (task.status === "running" || task.status === "queued") && !hasLiveActivity && (() => {
            // ADR-0083.D2: a task waiting for a slot shows its message and why it waits, never a silent "Thinking…".
            const wait = slotWait(events ?? [], task);
            const reason = waitReason(wait, task);
            if (reason) {
              const queued = wait?.pendingText ? extractPastes(wait.pendingText) : null;
            const pending = queued ? { ...extractAttachedImages(splitRoutingNote(queued.text).text), pastes: queued.pastes } : null;
              return <>
              {pending && <Message align="end"><MessageContent>
                <Bubble variant="secondary" align="end" data-chat-role="user" data-pending="true" className="*:data-[slot=bubble-content]:bg-surface-elevated/70 opacity-80">
                  <BubbleContent>
                    {(pending.text || pending.images.length + pending.pastes.length === 0) && <Markdown source={pending.text} breaks />}
                    <ChatImageAttachments paths={pending.images} onPreview={setImagePreview} />
                    {pending.pastes.map((entry) => <PasteChip key={entry} entry={entry} />)}
                  </BubbleContent>
                </Bubble>
              </MessageContent></Message>}
              <div role="status" data-chat-role="slot-wait" className="flex items-start justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-foreground">{reason}</p>
                  {wait && <p className="text-meta text-muted-foreground">Your message is kept and sent automatically. Raise the {wait.harness} concurrency in Settings → Harnesses to run more at once.</p>}
                </div>
                <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" disabled={stoppingTaskId === task.id} onClick={() => onStop?.(task.id)}>
                  {stoppingTaskId === task.id ? "Stopping…" : "Stop"}
                </Button>
              </div>
            </>;
            }
            const lastUser = Math.max(0, ...(events ?? []).filter((item) => item.kind === "user_message").map((item) => item.id));
            const turnThoughts = (events ?? []).filter((item) => item.id > lastUser && item.kind === "agent_thought");
            const liveThought = liveStream?.kind === "agent_thought" && liveStream.taskId === task.id ? liveStream.text : "";
            const thoughts = [thoughtText(turnThoughts), liveThought].filter(Boolean).join("");
            return <div role="status" className="flex w-fit max-w-full items-center gap-2.5 text-sm">
              <Reasoning streaming seconds={null} title={activeTool ? `Running ${activeTool}...` : "Thinking..."} className="min-w-0">{thoughts || null}</Reasoning>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-6 shrink-0 px-2 text-xs"
                disabled={stoppingTaskId === task.id}
                onClick={() => onStop?.(task.id)}
              >
                {stoppingTaskId === task.id ? "Stopping…" : "Stop"}
              </Button>
            </div>;
          })()}
          {task && handoffOpen && (task.status === "review" || task.status === "completed") && <HandoffModal task={task} isOpen onClose={() => setHandoffOpen(false)} sourceSessionId={session.id} sessions={handoffSessions} harnesses={harnesses} catalogs={pickerCatalogs} onProbe={onProbePicker} onSubmit={onSubmitHandoff ? (selection) => onSubmitHandoff(task.id, selection) : undefined} />}

        </>}
        <AnswerAnchor answerId={answerIds.length ? Math.max(...answerIds) : null} resetKey={session?.id ?? null} />
      </MessageScrollerContent>
    </MessageScrollerViewport>
    <ScrollRail turns={railTurns} />
    <MessageScrollerButton direction="start" variant="outline" size="sm" className="top-auto bottom-3 -ml-28 rounded-full px-3 text-xs">↑ Jump to top</MessageScrollerButton>
    <MessageScrollerButton id="jump" data-feature="CHAT2-7" variant="outline" size="sm" className="bottom-3 rounded-full px-3 text-xs"><span aria-hidden="true">↓</span> Jump to latest</MessageScrollerButton>
    </MessageScroller>
    </MessageScrollerProvider>
    {railVisible && session && <AgentRail active={railAgents} recent={recentRail} onDismiss={(id) => setDismissedRecent((current) => new Set([...current, id]))} events={events ?? []} now={activityNow} repoPath={session.workspacePath} sessionId={session.id} onOpenAgent={onOpenAgent} onStop={onStop} onFork={onForked ? (taskId) => void forkAgent(taskId) : undefined} />}
    </div>
    </div>
    {/* @adr ADR-0061.D4 */}
    <div data-chat-role="composer-row" className={railVisible ? "pe-[308px]" : undefined}>
    <div className="mx-auto w-full px-6 pb-5 max-w-(--chat-max-width)" style={{ "--chat-max-width": "calc(720 * var(--fw))" } as React.CSSProperties}>
      {permissions.map(({ task: itemTask, event }) => {
        const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload as Record<string, JsonValue> : {};
        const requestId = String(payload.request_id ?? event.id);
        const locked = Boolean(permissionsInFlight?.has(`${session?.id}:${itemTask.id}:${requestId}`));
        const diffs = Array.isArray(payload.proposed_diffs) ? payload.proposed_diffs.flatMap((item) =>
          item && typeof item === "object" && !Array.isArray(item) && typeof item.path === "string" && typeof item.diff === "string"
            ? [{ path: item.path, diff: item.diff, pathEscaped: item.path_escaped === true, lineEndingsIncomplete: item.line_endings_incomplete === true }] : []) : [];
        const hasDiff = diffs.some((diff) => diff.diff !== "Diff unavailable: size limit exceeded");
        const escapedDiffControls = diffs.some((diff) => diff.pathEscaped || escapePathControls(diff.path) !== diff.path || escapeDiffControls(diff.diff) !== diff.diff);
        const operationText = typeof payload.operation === "string" ? sanitizeOperationText(payload.operation) : null;
        const targetText = typeof payload.target === "string" ? escapePathControls(payload.target) : null;
        const descriptionText = [operationText, targetText].filter((v): v is string => v !== null).join(" ") || "Operation requested";
        const diffMessage = hasDiff ? null : permissionDiffUnavailableMessage(payload, diffs);
        const commandPrefix = Array.isArray(payload.command_prefix) ? payload.command_prefix.filter((t): t is string => typeof t === "string" && t.length > 0) : [];
        const hasCommandPrefix = commandPrefix.length > 0;
        const prefixLabel = formatPermissionPrefixLabel(commandPrefix, payload.is_mcp === true);
        return (
          <Confirmation key={event.id} aria-label="Pending permission" data-feature="CHAT2-6">
            <ConfirmationHeader>
              <ConfirmationTitle>Permission required</ConfirmationTitle>
              <ConfirmationDescription className="whitespace-pre-wrap break-words">{descriptionText}</ConfirmationDescription>
              <span className="flex-1" />
              <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => onOpenAgent(itemTask.id)}>
                Open agent
              </Button>
            </ConfirmationHeader>
            {payload.proposed_diffs_truncated === true && <ConfirmationNote>Preview incomplete: some proposed changes were omitted due to size limits.</ConfirmationNote>}
            {diffs.some((diff) => diff.lineEndingsIncomplete) && <ConfirmationNote>Preview incomplete: line endings or the final newline are not represented exactly.</ConfirmationNote>}
            {escapedDiffControls && <ConfirmationNote>Special characters in the preview are shown using escapes.</ConfirmationNote>}
            {diffs.length > 0 && <ConfirmationNote>{diffs.some((diff) => diff.path.includes("[REDACTED]") || diff.diff.includes("[REDACTED]")) ? "Preview contains redacted content and cannot be fully reviewed here." : "Preview content may be redacted and cannot necessarily be fully reviewed here."} Inspect the original proposed changes before allowing.</ConfirmationNote>}
            {hasDiff ? (
              <details className="mt-1.5 text-xs">
                <summary className="cursor-pointer">View diff</summary>
                {diffs.map((diff, index) => (
                  <div key={index} className="mt-2">
                    <strong>{diff.pathEscaped ? diff.path : escapePathControls(diff.path)}</strong>
                    <pre className="max-h-64 overflow-auto whitespace-pre font-mono">{escapeDiffControls(diff.diff)}</pre>
                  </div>
                ))}
              </details>
            ) : diffMessage && <ConfirmationNote tone="muted">{diffMessage}</ConfirmationNote>}
            <ConfirmationActions id="permission-actions">
              <Button type="button" size="sm" variant="outline" className="h-7 px-3 text-xs" disabled={locked || payload.can_deny === false} onClick={() => onPermission?.(itemTask.id, requestId, "deny")}>
                Deny
              </Button>
              <Button type="button" size="sm" className="h-7 px-3 text-xs bg-primary text-primary-foreground hover:bg-primary/90" disabled={locked || payload.can_allow === false} onClick={() => onPermission?.(itemTask.id, requestId, "allow")}>
                Allow
              </Button>
              {hasCommandPrefix && payload.can_allow !== false && payload.has_project === true && (
                <Button type="button" size="sm" variant="outline" className="h-7 px-3 text-xs" disabled={locked} title={`Always allow "${prefixLabel}" for this project`} onClick={() => onPermission?.(itemTask.id, requestId, "allow_always_project")}>
                  Always allow (Project)
                </Button>
              )}
              {hasCommandPrefix && payload.can_allow !== false && (
                <Button type="button" size="sm" variant="outline" className="h-7 px-3 text-xs" disabled={locked} title={`Always allow "${prefixLabel}" across all projects`} onClick={() => onPermission?.(itemTask.id, requestId, "allow_always_user")}>
                  Always allow (User)
                </Button>
              )}
              {!hasCommandPrefix && payload.allow_always === true && (
                <Button type="button" size="sm" variant="outline" className="h-7 px-3 text-xs" disabled={locked} onClick={() => onPermission?.(itemTask.id, requestId, "allow_always")}>
                  Always allow
                </Button>
              )}
              <ConfirmationState id="permission-state" aria-live="polite">
                {locked ? "Answering…" : "Waiting for your response"}
              </ConfirmationState>
            </ConfirmationActions>
          </Confirmation>
        );
      })}
      {task && (task.status === "review" || task.status === "completed") && !prompt.trim() && <Suggestions data-feature="CHAT-SUGGEST">{followUpSuggestions({ failed: false, changedFiles: activityItems.some((item) => item.kind === "tool_call") ? 1 : 0 }).map((text) => <Suggestion key={text} suggestion={text} onSelect={(value) => onPromptChange(value)} />)}</Suggestions>}
      {(session || isDraft) && <>
      <form ref={composerRef} onSubmit={(event) => { event.preventDefault(); if (!sendDisabled && send) send(); }} className="relative" data-feature="CHAT2-4">
        {runningAgents.length > 0 && <div data-feature="CHAT-RAIL" className="absolute -top-2.5 left-1/2 -translate-x-1/2 flex items-center gap-2 rounded-full border bg-background px-2.5 py-0.5 text-meta text-muted-foreground whitespace-nowrap">
          <span aria-hidden="true" className="size-2 animate-pulse rounded-full bg-warning" />
          <span>{runningAgents.length} {runningAgents.length === 1 ? "agent" : "agents"} running · {agentElapsed(events ?? [], runningAgents, activityNow)}</span>
          <button type="button" className="underline" onClick={() => onStopAgents?.(runningAgents.map((item) => item.id))}>Stop</button>
        </div>}
        {draggingFiles && <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-background/90 text-sm">Drop files to attach</div>}
        <PromptShell className={draggingFiles ? "ring-2 ring-ring" : undefined}
          editor={<RouteInput prompt={prompt} onPromptChange={onPromptChange} onSend={!sendDisabled ? send : undefined} onPaste={handlePaste} harnesses={harnesses} plan={plan} root={projectPath} />}
          attachments={attachments.length > 0 ? <AttachmentChips paths={attachments} onRemove={onDetachAttachment} onEditPaste={(entry, text) => { onDetachAttachment?.(entry); onPromptChange(prompt ? `${prompt}\n${text}` : text); }} /> : undefined}
          notices={<>
        {savingPaste && <p role="status" className="px-3 pb-1 text-xs text-muted-foreground">Saving pasted text…</p>}
        {forkSource && <div className="flex flex-wrap items-center gap-1.5 px-3 pb-1 text-xs" data-feature="CHAT-FORK">
          <GitFork className="size-3 text-muted-foreground" aria-hidden="true" />
          <span className="text-muted-foreground">Based on</span>
          <span className="rounded border border-border px-1.5 py-0.5 font-mono text-meta">{forkSource.branch} @ {forkSource.commit.slice(0, 7)}</span>
        </div>}
        {forkState.error && <p role="alert" className="px-3 pb-1 text-xs text-destructive">{forkState.error}</p>}
        {currentSendState.reason && (
          <p
            id="send-disabled-reason"
            className={currentSendState.reason === "Describe a goal for the agent." ? "sr-only" : "px-3 text-xs text-muted-foreground"}
          >
            {currentSendState.reason}
          </p>
        )}
          </>}
          toolbar={<>
          <ContextUsage data-feature="CHAT-CONTEXT" used={contextUsage?.used ?? 0} size={contextUsage?.size ?? 0} format={formatTokens} />
          <ComposerPicker openPickerSignal={openPickerSignal} onPickerSignalHandled={onPickerSignalHandled} harnesses={harnesses} selectedHarness={selectedHarness} model={activeModelId} effort={session?.effort ?? draftSelection?.effort ?? null} catalogs={{ ...pickerCatalogs, ...(selectedHarness && selectedPickerCatalog ? { [selectedHarness]: selectedPickerCatalog } : {}) }} live={isLivePicker} liveEffort={isLivePicker ? liveEffort ?? null : undefined} onProbe={(id, refresh) => onProbePicker?.(id, refresh)} onSelect={(id, model, effort) => onSelectPicker?.(id, model, effort)} onFavoriteSelect={isDraft ? (id, model, effort) => onSelectPicker?.(id, model, effort, true) : undefined} onEffort={(id, model, effort) => onSelectPicker?.(id, model, effort, true)} onSettings={() => onPickerSettings?.()} />
          {task && task.status === "running" && modes.length > 1 && (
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
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="icon-sm" aria-label="More options"><MoreHorizontal className="size-4" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuCheckboxItem checked={session?.conciseReplies ?? false} disabled={!session} onCheckedChange={onToggleConcise}>Concise replies</DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem checked={showActivity} onCheckedChange={(next) => {
                const previous = showActivity;
                const write = ++activityWrite.current;
                setShowActivity(next);
                setActivityError(null);
                void settingsSet("chat.show_activity", next).catch((reason: unknown) => {
                  if (write !== activityWrite.current) return;
                  setShowActivity(previous);
                  setActivityError(`Could not save Show activity: ${String(reason)}`);
                });
              }}>Show tool activity</DropdownMenuCheckboxItem>
              {task && plan?.tasks_started && (task.status === "review" || task.status === "completed") && <DropdownMenuItem onClick={() => setHandoffOpen(true)} data-feature="WT-11">Hand off...</DropdownMenuItem>}
              {canCompact && <DropdownMenuCheckboxItem data-feature="CHAT-COMPACT" checked={autoCompact} onCheckedChange={(next) => { setAutoCompact(next); void settingsSet("chat.auto_compact", next).catch(() => setAutoCompact(!next)); }}>Auto-compact context</DropdownMenuCheckboxItem>}
              {teams.length > 0 && <DropdownMenuSub>
                <DropdownMenuSubTrigger disabled={!session || !onSelectTeam}>Team</DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuCheckboxItem checked={!session?.team} onCheckedChange={() => onSelectTeam?.(null)}>No team</DropdownMenuCheckboxItem>
                  {teams.map((team) => <DropdownMenuCheckboxItem key={team.id} checked={session?.team === team.id} onCheckedChange={() => onSelectTeam?.(team.id)}>{team.name}</DropdownMenuCheckboxItem>)}
                </DropdownMenuSubContent>
              </DropdownMenuSub>}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button type="button" variant="outline" size="icon-sm" aria-label="Attach files" title="Attach files (images, documents, code; 10 MB each)" disabled={!session && !isDraft} onClick={() => void attachFiles()}><Paperclip className="size-4" /></Button>
          {attachError?.isCurrent() && <span role="alert" className="text-xs text-destructive">{attachError.message}</span>}
          {activityError && <span role="alert" className="text-xs text-destructive">{activityError}</span>}
          </>}
          submit={task?.status === "running" && !sendText.trim() ? <Button type="button" size="sm" aria-label="Stop" disabled={stoppingTaskId === task.id} onClick={() => onStop?.(task.id)}>{stoppingTaskId === task.id ? "Stopping…" : "Stop"}</Button> : <Button type="submit" size="icon-sm" disabled={sendDisabled} aria-label="Send" aria-describedby={currentSendState.reason ? "send-disabled-reason" : undefined}><ArrowUp className="size-4" /></Button>}
        />
      </form>
      <div className="flex items-center justify-between gap-3 pt-1 text-meta text-muted-foreground text-xs">
        <span>Enter to send · Shift+Enter newline · {shortcutHint} shortcuts</span>
        <BranchChip repoPath={projectPath ?? session?.workspacePath} worktree={session?.optInWorktree ?? false} nonGit={nonGit} disabled={!session} onToggleWorktree={onToggleWorktree} />
      </div>
      </>}
    </div>
    </div>
    <ImagePreviewModal preview={imagePreview} onClose={() => setImagePreview(null)} />
  </>;
}

/** A context compaction reported by an agent, folded from its patch events (ADR-0049.D3). */
interface CompactionView { id: number; compactionId: string; status: string; summary: string; error: string | null }

/** @adr ADR-0049.D3 */
export function sessionCompactions(events: DbEvent[], taskIds: ReadonlySet<string>): CompactionView[] {
  const byId = new Map<string, CompactionView>();
  for (const event of events) {
    if (event.kind !== "compaction" && event.kind !== "compaction_summary_chunk") continue;
    const data = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload : null;
    if (!data || typeof data.compaction_id !== "string" || typeof data.plan_task_id !== "string" || !taskIds.has(data.plan_task_id)) continue;
    const key = `${data.plan_task_id}:${data.compaction_id}`;
    const entry = byId.get(key) ?? { id: event.id, compactionId: data.compaction_id, status: "in_progress", summary: "", error: null };
    if (event.kind === "compaction") {
      if (typeof data.status === "string") entry.status = data.status;
      if (typeof data.summary === "string") entry.summary = data.summary;
      if (typeof data.error === "string") entry.error = data.error;
    } else if (typeof data.text === "string") entry.summary += data.text;
    byId.set(key, entry);
  }
  return [...byId.values()];
}

/** Compact automatically at this share of the context window. @adr ADR-0066.D2 */
export const AUTO_COMPACT_RATIO = 0.85;

/** True when an idle run should compact on its own: between turns, agent supports it, usage at or above the threshold, none already running. @adr ADR-0066.D2 */
export function shouldAutoCompact(input: { enabled: boolean; status: string; canCompact: boolean; used: number; size: number; compacting: boolean }): boolean {
  return input.enabled && input.canCompact && !input.compacting && input.status === "review" && input.size > 0 && input.used / input.size >= AUTO_COMPACT_RATIO;
}

/** @adr ADR-0049.D3 */
export function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(count >= 10_000_000 ? 0 : 1)}M`;
  if (count >= 1_000) return `${Math.round(count / 1_000)}k`;
  return String(count);
}
