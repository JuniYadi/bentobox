import { Chat, RoutingContext } from "./features/session/ChatView";
import { CommandPalette, type PaletteView } from "./features/session/CommandPalette";
import { sessionArchive, sessionDelete, sessionRename, sessionSetSticky } from "./features/session/api";
import { projectRemove } from "./features/project/api";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { ChevronRight, PanelRight, Search } from "lucide-react";
import { Skeleton } from "./components/ui/skeleton";
import { Button } from "./components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./components/ui/tooltip";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "./components/ui/alert-dialog";
import { Dialog } from "radix-ui";
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarProvider } from "./components/ui/sidebar";
import { geometry, regionWidthCss, regionWidths, storedFraction } from "./components/layout/geometry";
import { defaultShortcuts, formatShortcut, isMacPlatform, resizedFraction, shortcut, type ShortcutBindings } from "./components/layout/keyboard";
import { ProjectTree } from "./components/layout/ProjectTree";
import { CollapsedSidebarRail, SidebarActions } from "./components/layout/Shell";
import { RightPanel } from "./components/layout/RightPanel";
import { gitFetch, gitPull, gitPush, gitStageAll } from "./features/git/api";
import { handleGitHubPrMerged, syncOpenSessionPrs } from "./features/github/api";
import { CenterTabStrip } from "./features/tabs/CenterTabStrip";
import { FileEditorTab } from "./features/tabs/FileEditorTab";
import { centerTabsReducer, fileTab, loadCenterTabs, saveCenterTabs, sessionTab, type CenterTab } from "./features/tabs/tabs";
import { StatusBar } from "./components/layout/StatusBar";
import { addProjectFromPicker, projectReorder, projectTree, projectUnassignedSessions, sessionGlyph, type Project, type ProjectSession } from "./features/project/api";
import { Onboarding } from "./features/project/Onboarding";
import { approvePlan, cancelPlan, createSession, getPlan, listSessions, planGoal, rejectPlan, sessionSetConcise, sessionSetModel, sessionSetEffort, sessionSetTeam, sessionSetHarness, setSessionWorktree, spawnSubAgent, startDirectRun, type ForkedSession } from "./features/session/api";
import { buildOneTaskPlan, buildSubAgentTask, getComposerHarnessOptions, parsePlanCommand, orchestrationReady, primaryTasks, queuedOnlyPlan, resolveSendRoute, routeTarget, routingNote, sendState, settledDirectRun, toggleSessionConcise, validateHarnessRoute, type ResolvedSendRoute } from "./features/session/composer";
import { AgentDetailView, AgentRightPanel } from "./features/agent-detail";
import { appendAttachments, reviewAttachments, type AttachmentStat } from "./features/session/attachments";
import { parsePaste } from "./features/session/pastes";
import { fetchIncrementalEvents, loadSessionEvents, mergeEvents } from "./features/agent-detail/timeline";
import { agentCachedModels, agentListModels, harnessesNeedingCatalogRefresh, listDetectedHarnesses, type DetectedHarness, type ModelCatalog } from "./features/agent/api";
import { notifyRunnableCommand, onRunnerEvent, onSessionTitle, runnerRespondPermission, runnerAllowSubagentTargets, runnerSend, runnerSetMode, runnerSetModel, runnerResetModel, runnerSetEffort, runnerStart, runnerStop } from "./features/runner/api";
import { extractFirstShellCommand } from "./features/terminal/run";
import type { DbEvent } from "../src-tauri/src/db/api";
import { dbEvents } from "../src-tauri/src/db/api";
import { SettingsView } from "./features/settings/SettingsView";
import type { Plan, Session } from "./features/session/types";
import { teamsList, type Team } from "./features/teams/api";
import { settingsGet, settingsSet } from "./features/settings/api";
import { formatInlineRoute, parseInlineRoute, type InlineRoute } from "./features/routing/parser";
import { applyPickerSelection, type ModelTarget } from "./features/picker/selection";
import packageJson from "../package.json";
import { WorktreePopover } from "./features/workspace/WorktreePopover";
import { WorktreeDiffView } from "./features/workspace/WorktreeDiffView";
import { ProjectSettingsPopover } from "./features/settings/ProjectSettingsPopover";
import { projectSettingsGet } from "./features/settings/api";
import { handoffDispatch } from "./features/session/api";
import type { HandoffSelection } from "./features/handoff/HandoffModal";
import { UpdateDialog } from "./features/updater/UpdateDialog";
import { toast } from "sonner";
import { applyTheme } from "./features/settings/themes";
import { Toaster } from "./components/ui/sonner";
import { useWorktreeBase } from "./features/workspace/useWorktreeBase";
import { useBackgroundUpdateCheck } from "./features/updater/useBackgroundUpdateCheck";
import { loadProjectPanelWidth, rightPanelTabShortcutLabel, saveProjectPanelWidth } from "./features/right-panel/layout";


const version = packageJson.version;
const storage = { left: "bentobox.leftWidth", right: "bentobox.rightWidth", leftCollapsed: "bentobox.leftCollapsed", rightCollapsed: "bentobox.rightCollapsed", hiddenProjects: "bentobox.hiddenProjects", focusedProjects: "bentobox.focusedProjects", focusMode: "bentobox.focusMode" };
const treeStatusKinds: Record<string, true> = { task_state: true, permission_request: true, permission_resolved: true, plan_update: true, user_message: true };

function readFraction(key: string) {
  try { return storedFraction(localStorage.getItem(key)); } catch { return null; }
}

function readIdList(key: string): number[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is number => typeof id === "number" && Number.isFinite(id)) : [];
  } catch {
    return [];
  }
}

function saveIdList(key: string, ids: number[]) {
  try { localStorage.setItem(key, JSON.stringify(ids)); } catch { /* ignore */ }
}


function storedBool(key: string, fallback: boolean) {
  try { return localStorage.getItem(key) === null ? fallback : localStorage.getItem(key) === "true"; }
  catch { return fallback; }
}
const widthChanged = new Event("bentobox-width");
/** Project whose right-panel width a resize also saves (ADR-0061.D3). */
let rightWidthProject: string | null = null;

function useLayoutPreference<T extends boolean | number | null>(key: string, localKey: string, kind: "boolean" | "fraction", value: T, setValue: React.Dispatch<React.SetStateAction<T>>) {
  const current = useRef(value);
  current.current = value;
  const revision = useRef(0);
  const previous = useRef(value);
  const pending = useRef<boolean | string | undefined>(undefined);
  const writing = useRef(false);
  const save = (next: T) => {
    pending.current = kind === "boolean" ? next as boolean : next === null ? "" : String(next);
    if (writing.current) return;
    writing.current = true;
    void (async () => {
      while (pending.current !== undefined) {
        const latest = pending.current;
        pending.current = undefined;
        try { await settingsSet(key, latest); } catch (error) { console.error(`Could not save ${key}`, error); }
      }
      writing.current = false;
    })();
  };
  useEffect(() => {
    let active = true;
    const initialRevision = revision.current;
    void settingsGet(key).then((saved) => {
      if (!active || revision.current !== initialRevision) return;
      if (saved === null) {
        try { if (localStorage.getItem(localKey) !== null) save(current.current); } catch { /* The settings store remains available without local storage. */ }
        return;
      }
      const parsed = kind === "boolean" ? typeof saved === "boolean" ? saved : undefined : typeof saved === "string" && (saved === "" || storedFraction(saved) !== null) ? storedFraction(saved) : undefined;
      if (parsed === undefined) return;
      try { if (parsed === null) localStorage.removeItem(localKey); else localStorage.setItem(localKey, String(parsed)); } catch { /* Local storage is only an immediate cache. */ }
      setValue(parsed as T);
    }).catch((error) => console.error(`Could not load ${key}`, error));
    return () => { active = false; };
  }, [key, localKey, kind, setValue]);
  useEffect(() => {
    if (Object.is(previous.current, value)) return;
    previous.current = value;
    revision.current++;
    save(value);
  }, [value]);
}


/** @adr ADR-0016.D2 */
export function nextStateAfterCreate<T extends { sessions: Session[] }>(previous: T, session: Session): T {
  return { ...previous, sessions: [...previous.sessions, session] };
}

/** @adr ADR-0018.D5 */
export function withSessionTitle<T extends { id: number; title: string }>(items: T[], sessionId: number, title: string): T[] {
  return items.map((item) => item.id === sessionId ? { ...item, title } : item);
}

/** @adr ADR-0018.D5 */
export function applyRecentTitles<T extends { id: number; title: string }>(items: T[], updates: Map<number, { sequence: number; title: string }>, after: number): T[] {
  return items.map((item) => {
    const update = updates.get(item.id);
    return update && update.sequence > after ? { ...item, title: update.title } : item;
  });
}

/** @adr ADR-0016.D2 */
export default function App() {
  const updates = useBackgroundUpdateCheck();
  const [projects, setProjects] = useState<Project[]>([]);
  const [tree, setTree] = useState<Record<number, ProjectSession[]>>({});
  const [unassigned, setUnassigned] = useState<ProjectSession[]>([]);
  const [conversation, setConversation] = useState<{ sessions: Session[]; prompt: string; attachments: string[] }>({ sessions: [], prompt: "", attachments: [] });
  const { sessions, prompt, attachments } = conversation;
  const [stoppingTaskId, setStoppingTaskId] = useState<string | null>(null);
  const [stopCandidate, setStopCandidate] = useState<{ sessionId: number; taskIds: string[] } | null>(null);
  const stoppingRef = useRef(false);
  const setPrompt = (value: string) => {
    composerSnapshot.current.prompt = value;
    setConversation((current) => ({ ...current, prompt: value }));
    setRouteError(null);
    if (draftRef.current && (value.length > 0 || prompt.length > 0)) void ensureDraftSession().catch(() => {});
  };
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  type DraftSelection = { harness: string; model: ModelTarget; effort: string | null; effortExplicit: boolean };
  type Draft = { project: Project; flight: Promise<Session | null> | null; selection: DraftSelection | null; error: string | null; pendingAttachments: number; sessionId: number | null };
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef(draft);
  const drafts = useRef(new Map<number, Draft>());
  const composers = useRef(new Map<string, { prompt: string; attachments: string[] }>());
  const composerSnapshot = useRef<{ owner: string | null; prompt: string; attachments: string[] }>({ owner: null, prompt: "", attachments: [] });
  const [draftSelection, setDraftSelection] = useState<DraftSelection | null>(null);
  function discardDraft() {
    const current = draftRef.current;
    if (!current) return;
    const snapshot = composerSnapshot.current;
    if (snapshot.owner === `draft:${current.project.id}`) composers.current.set(snapshot.owner, { prompt: snapshot.prompt, attachments: snapshot.attachments });
    const saved = composers.current.get(`draft:${current.project.id}`);
    if (!saved?.prompt && !saved?.attachments.length && !current.flight && !current.pendingAttachments) {
      drafts.current.delete(current.project.id);
      composers.current.delete(`draft:${current.project.id}`);
    }
    draftRef.current = null;
    setDraft(null);
    setDraftSelection(null);
    setError(null);
  }
  const activeSessionIdRef = useRef(activeSessionId);
  const latestAgentMessageRef = useRef(new Map<number, { id: number; text: string }>());
  const notifiedRunnableEventsRef = useRef(new Set<number>());
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const maybeNotifyRunnableCommand = (sessionId: number, batch: DbEvent[]) => {
    let finished = false;
    for (const event of batch) {
      const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) ? event.payload : null;
      if (event.kind === "agent_message" && payload && typeof payload.parent_tool_call_id !== "string" && typeof payload.text === "string") {
        latestAgentMessageRef.current.set(sessionId, { id: event.id, text: payload.text });
      } else if (event.kind === "task_state" && payload && (payload.status === "review" || payload.status === "completed")) {
        finished = true;
      }
    }
    if (!finished) return;
    const latest = latestAgentMessageRef.current.get(sessionId);
    if (!latest || notifiedRunnableEventsRef.current.has(latest.id)) return;
    const command = extractFirstShellCommand(latest.text);
    if (!command) return;
    notifiedRunnableEventsRef.current.add(latest.id);
    const sessionTitle = sessionsRef.current.find((item) => item.id === sessionId)?.title ?? `Session ${sessionId}`;
    void notifyRunnableCommand(sessionId, sessionTitle, command, sessionId === activeSessionIdRef.current);
  };
  const forkLoadGeneration = useRef(0);
  if (activeSessionIdRef.current !== activeSessionId) forkLoadGeneration.current++;
  activeSessionIdRef.current = activeSessionId;
  const requestTreeRefresh = useRef<() => void>(() => {});
  const [view, setView] = useState<{ kind: "main" } | { kind: "settings" } | { kind: "agent"; taskId: string } | { kind: "worktree-diff"; sessionId: number; repoPath: string; taskId: string; baseBranch: string }>({ kind: "main" });
  const composerOwner = draft ? `draft:${draft.project.id}` : activeSessionId !== null ? `session:${activeSessionId}` : null;
  useLayoutEffect(() => {
    const previous = composerSnapshot.current;
    if (previous.owner !== composerOwner) {
      if (previous.owner && (!previous.owner.startsWith("draft:") || drafts.current.has(Number(previous.owner.slice(6))))) composers.current.set(previous.owner, { prompt: previous.prompt, attachments: previous.attachments });
      const saved = composerOwner ? composers.current.get(composerOwner) : undefined;
      const next = saved ?? (previous.owner?.startsWith("session:") && composerOwner?.startsWith("session:") ? { prompt: previous.prompt, attachments: [] } : { prompt: "", attachments: [] });
      composerSnapshot.current = { owner: composerOwner, ...next };
      setConversation((current) => ({ ...current, ...next }));
    } else {
      composerSnapshot.current = { owner: composerOwner, prompt, attachments };
      if (composerOwner) composers.current.set(composerOwner, { prompt, attachments });
    }
  }, [composerOwner, prompt, attachments]);
  function beginAttachment() {
    const originatingDraft = draft;
    const originalOwner = composerOwner!;
    if (originatingDraft) originatingDraft.pendingAttachments++;
    return {
      isCurrent: () => composerSnapshot.current.owner === (originatingDraft?.sessionId != null ? `session:${originatingDraft.sessionId}` : originalOwner),
      review(paths: string[], stats: AttachmentStat[]) {
        const key = originatingDraft?.sessionId != null ? `session:${originatingDraft.sessionId}` : originalOwner;
        const snapshot = composerSnapshot.current;
        const current = snapshot.owner === key ? snapshot : composers.current.get(key) ?? { prompt: "", attachments: [] };
        const review = reviewAttachments(paths, stats, current.attachments);
        if (review.accepted.length) {
          const next = { prompt: current.prompt, attachments: [...current.attachments, ...review.accepted] };
          composers.current.set(key, next);
          if (snapshot.owner === key) {
            composerSnapshot.current = { owner: key, ...next };
            setConversation((state) => ({ ...state, attachments: next.attachments }));
          }
        }
        return review;
      },
      finish() {
        if (!originatingDraft) return;
        originatingDraft.pendingAttachments--;
        const saved = composers.current.get(originalOwner);
        if (!originatingDraft.pendingAttachments && !originatingDraft.flight && !originatingDraft.sessionId && draftRef.current !== originatingDraft && !saved?.prompt && !saved?.attachments.length && drafts.current.get(originatingDraft.project.id) === originatingDraft) {
          drafts.current.delete(originatingDraft.project.id);
          composers.current.delete(originalOwner);
        }
      },
    };
  }
  useLayoutEffect(() => {
    if (draftRef.current && (activeSessionId !== null || view.kind !== "main")) discardDraft();
  }, [activeSessionId, view.kind]);
  const [reopenPickerOnReturn, setReopenPickerOnReturn] = useState(false);
  const focusComposerOnReturn = useRef(false);
  const focusWorktreeOnReturn = useRef(false);
  useLayoutEffect(() => {
    if (view.kind === "main" && focusComposerOnReturn.current) {
      focusComposerOnReturn.current = false;
      requestAnimationFrame(() => {
        const editor = document.querySelector<HTMLElement>('[data-feature="PROMPT-EDITOR"] .cm-content');
        if (editor && document.activeElement !== editor && !editor.contains(document.activeElement)) editor.focus({ preventScroll: true });
      });
    } else if (view.kind === "main" && focusWorktreeOnReturn.current) {
      focusWorktreeOnReturn.current = false;
      (document.querySelector<HTMLButtonElement>("#worktree-button") ?? document.querySelector<HTMLElement>('[data-feature="PROMPT-EDITOR"] .cm-content'))?.focus();
    }
  }, [view.kind, activeSessionId]);
  function openPickerSettings() {
    window.history.replaceState(null, "", "#harnesses");
    setReopenPickerOnReturn(true);
    setView({ kind: "settings" });
  }
  function openSettings() {
    setReopenPickerOnReturn(false);
    setOpenPickerSignal(0);
    setView({ kind: "settings" });
  }
  function closeSettings() {
    focusComposerOnReturn.current = !reopenPickerOnReturn;
    setView({ kind: "main" });
    setOpenPickerSignal((value) => reopenPickerOnReturn ? value + 1 : 0);
    setReopenPickerOnReturn(false);
  }
  const [openPickerSignal, setOpenPickerSignal] = useState(0);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planLoadingSessionId, setPlanLoadingSessionId] = useState<number | null>(null);
  const [events, setEvents] = useState<DbEvent[] | null>(null);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [eventsTruncated, setEventsTruncated] = useState(false);
  const [approvingSessionId, setApprovingSessionId] = useState<number | null>(null);
  const sendingRef = useRef(new Set<number>());
  const [submitting, setSubmitting] = useState<Set<number>>(() => new Set());
  function setSessionSubmitting(id: number, busy: boolean) {
    if (busy) sendingRef.current.add(id); else sendingRef.current.delete(id);
    setSubmitting((current) => { const next = new Set(current); if (busy) next.add(id); else next.delete(id); return next; });
  }
  const creatingSessionRef = useRef(false);
  const [creatingSession, setCreatingSession] = useState(false);
  const permissionRequests = useRef(new Set<string>());
  const [permissionsInFlight, setPermissionsInFlight] = useState<Set<string>>(() => new Set());
  const [detectedHarnesses, setDetectedHarnesses] = useState<DetectedHarness[]>([]);
  const [harnessesLoading, setHarnessesLoading] = useState(true);
  const [harnessesError, setHarnessesError] = useState<string | null>(null);
  const [harnessesAttempt, setHarnessesAttempt] = useState(0);
  const [addingProject, setAddingProject] = useState(false);
  const addingProjectRef = useRef(false);
  const [selectedHarness, setSelectedHarness] = useState<string | null>(null);
  const catalogGeneration = useRef(0);
  const catalogRequests = useRef<Record<string, number>>({});
  const catalogRefreshRunning = useRef(false);
  const catalogRefreshAttempts = useRef<Record<string, { generation: number; at: number }>>({});
  const [cachedCatalogsLoaded, setCachedCatalogsLoaded] = useState(false);
  const [catalogRefreshTick, setCatalogRefreshTick] = useState(0);
  const catalogInFlight = useRef<Record<string, { generation: number; promise: Promise<ModelCatalog | "error"> }>>({});
  const [modelCatalogs, setModelCatalogs] = useState<Record<string, ModelCatalog | "loading" | "error">>({});
  const [teams, setTeams] = useState<Team[]>([]);
  const [routeError, setRouteError] = useState<string | null>(null);
  const planGeneration = useRef(0);
  const titleUpdates = useRef<{ sequence: number; titles: Map<number, { sequence: number; title: string }> }>({ sequence: 0, titles: new Map() });
  const projectLoadGeneration = useRef(0);
  const eventsRef = useRef(events);
  eventsRef.current = events;
  const eventsGeneration = useRef(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteInitialView, setPaletteInitialView] = useState<PaletteView>({ kind: "root" });
  const [removeCandidate, setRemoveCandidate] = useState<{ kind: "session"; item: ProjectSession } | { kind: "project"; item: Project } | null>(null);
  const [removing, setRemoving] = useState(false);
  const removingRef = useRef(false);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [hiddenProjectIds, setHiddenProjectIds] = useState<number[]>(() => readIdList(storage.hiddenProjects));
  const [focusedProjectIds, setFocusedProjectIds] = useState<number[]>(() => readIdList(storage.focusedProjects));
  const [focusMode, setFocusMode] = useState(() => storedBool(storage.focusMode, false));
  const toggleHideProject = (id: number, hidden: boolean) => {
    setHiddenProjectIds((current) => {
      const next = hidden ? (current.includes(id) ? current : [...current, id]) : current.filter((item) => item !== id);
      saveIdList(storage.hiddenProjects, next);
      return next;
    });
  };
  const toggleFocusProject = (id: number, focused: boolean) => {
    setFocusedProjectIds((current) => {
      const next = focused ? (current.includes(id) ? current : [...current, id]) : current.filter((item) => item !== id);
      saveIdList(storage.focusedProjects, next);
      if (next.length === 0) {
        setFocusMode(false);
        try { localStorage.setItem(storage.focusMode, "false"); } catch { /* ignore */ }
      }
      return next;
    });
  };
  const toggleFocusMode = (enabled: boolean) => {
    setFocusMode(enabled);
    try { localStorage.setItem(storage.focusMode, String(enabled)); } catch { /* ignore */ }
  };
  const [error, setError] = useState<string | null>(null);
  const [initialLoadError, setInitialLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { confirmBase: confirmWorktreeBase, dialog: worktreeBaseDialog } = useWorktreeBase();
  const [leftCollapsed, setLeftCollapsed] = useState(() => storedBool(storage.leftCollapsed, false));
  const pendingRailFocusProjectId = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!leftCollapsed && pendingRailFocusProjectId.current !== null) {
      const targetId = pendingRailFocusProjectId.current;
      pendingRailFocusProjectId.current = null;
      const projectRow = document.querySelector<HTMLButtonElement>(`[data-region="left"] button[data-project-id="${targetId}"]`);
      if (projectRow) {
        projectRow.focus();
      } else {
        const fallback = document.querySelector<HTMLButtonElement>('[data-region="left"] button[aria-label="Search sessions"]') ?? document.querySelector<HTMLButtonElement>('[data-region="left"] button');
        fallback?.focus();
      }
    }
  }, [leftCollapsed, expanded]);
  const [shortcuts, setShortcuts] = useState<Partial<ShortcutBindings>>({});
  useEffect(() => {
    let active = true;
    let changedSinceLoad = false;
    const changed = (event: Event) => { changedSinceLoad = true; setShortcuts((event as CustomEvent<Partial<ShortcutBindings>>).detail); };
    window.addEventListener("bentobox-shortcuts", changed);
    void settingsGet("keyboard.bindings").then((value) => { if (active && !changedSinceLoad && typeof value === "string") setShortcuts(JSON.parse(value) as Partial<ShortcutBindings>); }).catch(() => {});
    return () => { active = false; window.removeEventListener("bentobox-shortcuts", changed); };
  }, []);
  const [rightCollapsed, setRightCollapsed] = useState(() => storedBool(storage.rightCollapsed, window.innerWidth < 1200));
  const [agentRightCollapsed, setAgentRightCollapsed] = useState(false);
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  const [leftFraction, setLeftFraction] = useState(() => readFraction(storage.left));
  const [rightFraction, setRightFraction] = useState(() => readFraction(storage.right));
  useLayoutPreference("layout.left_width", storage.left, "fraction", leftFraction, setLeftFraction);
  useLayoutPreference("layout.right_width", storage.right, "fraction", rightFraction, setRightFraction);
  useLayoutPreference("layout.left_collapsed", storage.leftCollapsed, "boolean", leftCollapsed, setLeftCollapsed);
  useLayoutPreference("layout.right_collapsed", storage.rightCollapsed, "boolean", rightCollapsed, setRightCollapsed);
  const activeSession = sessions.find((session) => session.id === activeSessionId) ?? null;
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    let preference = "system";
    let active = true;
    const apply = () => applyTheme(preference, media.matches);
    const changed = (event: Event) => { preference = (event as CustomEvent<string>).detail; apply(); };
    apply();
    void settingsGet("general.theme").then((value) => { if (active && typeof value === "string") { preference = value; apply(); } }).catch(() => {});
    media.addEventListener("change", apply);
    window.addEventListener("bentobox-theme", changed);
    return () => { active = false; media.removeEventListener("change", apply); window.removeEventListener("bentobox-theme", changed); };
  }, []);
  useEffect(() => {
    let active = true;
    const apply = (value: string) => document.documentElement.style.setProperty("--body-size", value === "small" ? "12px" : value === "large" ? "16px" : "14px");
    const changed = (event: Event) => apply((event as CustomEvent<string>).detail);
    void settingsGet("general.font_size").then((value) => { if (active && typeof value === "string") apply(value); }).catch(() => {});
    window.addEventListener("bentobox-font-size", changed);
    return () => { active = false; window.removeEventListener("bentobox-font-size", changed); };
  }, []);
  const activeSessionProjectId = projects.find((project) => (tree[project.id] ?? []).some((item) => item.id === activeSessionId))?.id ?? null;
  const activeProject = draft?.project ?? projects.find((project) => project.id === activeSessionProjectId);
  // ADR-0061.D3: the right panel's width is remembered per project; the global width is the fallback for a project with none.
  const [rightExpanded, setRightExpanded] = useState(false);
  const rightFullWidth = rightExpanded && view.kind === "main" && !rightCollapsed;
  const activeProjectKey = activeProject ? String(activeProject.id) : null;
  useEffect(() => {
    rightWidthProject = activeProjectKey;
    setRightExpanded(false);
    if (activeProjectKey === null) return;
    const saved = loadProjectPanelWidth(activeProjectKey);
    if (saved === null) return;
    try { localStorage.setItem(storage.right, String(saved)); } catch { /* Storage is optional. */ }
    setRightFraction(saved);
  }, [activeProjectKey]);

  // Center-pane tabs: open chats and files. @adr ADR-0076.D1 @adr ADR-0076.D2 @adr ADR-0076.D5
  const [centerTabs, dispatchTabs] = useReducer(centerTabsReducer, undefined, loadCenterTabs);
  const [dirtyFiles, setDirtyFiles] = useState<ReadonlySet<string>>(new Set());
  const [diffRequests, setDiffRequests] = useState<Record<string, number>>({});
  const centerTabsRef = useRef(centerTabs);
  centerTabsRef.current = centerTabs;
  const activeCenterTab = centerTabs.tabs.find((tab) => tab.id === centerTabs.activeId) ?? null;
  const fileActive = view.kind === "main" && activeCenterTab?.type === "file" && draft === null;
  useEffect(() => { saveCenterTabs(centerTabs); }, [centerTabs.tabs]);
  useEffect(() => { if (activeSessionId !== null) dispatchTabs({ type: "open", tab: sessionTab(activeSessionId) }); }, [activeSessionId]);
  useEffect(() => {
    if (loading || initialLoadError) return;
    const sessionIds = new Set([...Object.values(tree).flat(), ...unassigned].filter((item) => !item.archived).map((item) => item.id));
    if (activeSessionIdRef.current !== null) sessionIds.add(activeSessionIdRef.current);
    dispatchTabs({ type: "prune", sessionIds });
  }, [loading, initialLoadError, tree, unassigned]);
  const sessionItem = (id: number) => unassigned.find((item) => item.id === id) ?? Object.values(tree).flat().find((item) => item.id === id);
  const centerTabInfo = (tab: CenterTab) => {
    if (tab.type === "file") return { title: tab.path.split("/").pop() ?? tab.path };
    const item = sessionItem(tab.sessionId);
    return { title: item?.title ?? `Session ${tab.sessionId}`, glyph: item && tab.sessionId !== activeSessionId ? sessionGlyph(item) : undefined };
  };
  const selectCenterTab = (tab: CenterTab) => {
    if (tab.type === "session") {
      if (activeSessionIdRef.current !== tab.sessionId) { discardDraft(); setReopenPickerOnReturn(false); setOpenPickerSignal(0); setActiveSessionId(tab.sessionId); }
      setView({ kind: "main" });
    } else { discardDraft(); setView({ kind: "main" }); }
    dispatchTabs({ type: "activate", id: tab.id });
  };
  const closeCenterTab = (tab: CenterTab): boolean => {
    if (tab.type === "file" && dirtyFiles.has(tab.id) && !window.confirm(`Discard unsaved changes to ${tab.path}?`)) return false;
    const current = centerTabsRef.current;
    const next = centerTabsReducer(current, { type: "close", id: tab.id });
    dispatchTabs({ type: "close", id: tab.id });
    if (tab.type === "file") {
      setDirtyFiles((value) => { const copy = new Set(value); copy.delete(tab.id); return copy; });
      setDiffRequests((value) => { const { [tab.id]: _gone, ...rest } = value; return rest; });
      if (current.activeId !== tab.id) return true;
    } else if (tab.sessionId !== activeSessionIdRef.current && current.activeId !== tab.id) return true;
    const target = next.tabs.find((candidate) => candidate.id === next.activeId);
    if (target?.type === "session") { if (activeSessionIdRef.current !== target.sessionId) { discardDraft(); setActiveSessionId(target.sessionId); } }
    else if (tab.type === "session") { discardDraft(); setActiveSessionId(null); }
    return true;
  };
  const closeCenterBatch = (action: { type: "close-others"; id: string } | { type: "close-right"; id: string } | { type: "close-all" }) => {
    const current = centerTabsRef.current;
    const next = centerTabsReducer(current, action);
    if (next === current) return;
    const kept = new Set(next.tabs.map((tab) => tab.id));
    const closing = current.tabs.filter((tab) => !kept.has(tab.id));
    const dirtyClosing = closing.filter((tab) => tab.type === "file" && dirtyFiles.has(tab.id));
    if (dirtyClosing.length > 0 && !window.confirm(`Discard unsaved changes to ${dirtyClosing.length === 1 && dirtyClosing[0].type === "file" ? dirtyClosing[0].path : `${dirtyClosing.length} files`}?`)) return;
    dispatchTabs(action);
    const closedFiles = closing.filter((tab) => tab.type === "file");
    if (closedFiles.length > 0) {
      setDirtyFiles((value) => { const copy = new Set(value); for (const file of closedFiles) copy.delete(file.id); return copy; });
      setDiffRequests((value) => { const copy = { ...value }; for (const file of closedFiles) delete copy[file.id]; return copy; });
    }
    const target = next.tabs.find((candidate) => candidate.id === next.activeId);
    if (target?.type === "session") { if (activeSessionIdRef.current !== target.sessionId) { discardDraft(); setActiveSessionId(target.sessionId); } }
    else if (activeSessionIdRef.current !== null && !kept.has(sessionTab(activeSessionIdRef.current).id)) { discardDraft(); setActiveSessionId(null); }
  };
  const openFileTab = useCallback((root: string, path: string, diff = false) => {
    const tab = fileTab(root, path);
    dispatchTabs({ type: "open", tab });
    if (diff) setDiffRequests((value) => ({ ...value, [tab.id]: (value[tab.id] ?? 0) + 1 }));
    setView({ kind: "main" });
  }, []);
  const activeRoot = activeProject?.rootPath;
  useEffect(() => {
    if (!activeRoot) return;
    const open = (event: Event) => {
      const raw = String((event as CustomEvent<string>).detail ?? "").replace(/^\.\//, "");
      const path = raw.startsWith(`${activeRoot.replace(/\/$/, "")}/`) ? raw.slice(activeRoot.replace(/\/$/, "").length + 1) : raw;
      if (path && !path.startsWith("/") && !path.split("/").includes("..")) openFileTab(activeRoot, path, true);
    };
    window.addEventListener("bentobox-open-diff", open);
    return () => window.removeEventListener("bentobox-open-diff", open);
  }, [activeRoot, openFileTab]);
  const chatScrollRef = useRef<HTMLElement>(null);
  const activePlan = plan?.session_id === activeSessionId ? plan : null;
  const promptDisabled = (!activeSession && !draft) || !sendState({ text: "prompt", harness: selectedHarness ?? (activeSession?.team || /(?:^|\s)@\S+/.test(prompt) ? "route" : null), plan: activePlan }).enabled || primaryTasks(activePlan).some((task) => task.status === "running");
  const activeTask = view.kind === "agent" ? activePlan?.tasks.find((task) => task.id === view.taskId) : undefined;
  const effectiveRightCollapsed = view.kind === "agent" ? agentRightCollapsed : rightCollapsed;
  const widths = regionWidths(windowWidth, { leftFraction, rightFraction, leftCollapsed, rightCollapsed: effectiveRightCollapsed });
  const refreshWidths = () => { setLeftFraction(readFraction(storage.left)); setRightFraction(readFraction(storage.right)); };


  const reloadProjects = useCallback(async (isCurrent: () => boolean = () => true) => {
    const generation = ++projectLoadGeneration.current;
    const titleSequence = titleUpdates.current.sequence;
    const [entries, orphaned] = await Promise.all([projectTree(), projectUnassignedSessions()]);
    if (!isCurrent() || generation !== projectLoadGeneration.current) return;
    setProjects(entries.map((entry) => entry.project));
    setTree(Object.fromEntries(entries.map((entry) => [entry.project.id, applyRecentTitles(entry.sessions, titleUpdates.current.titles, titleSequence)])));
    setUnassigned(applyRecentTitles(orphaned, titleUpdates.current.titles, titleSequence));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setInitialLoadError(null);
    const generation = ++projectLoadGeneration.current;
    const titleSequence = titleUpdates.current.sequence;
    Promise.all([projectTree(), projectUnassignedSessions(), listSessions()]).then(([entries, orphaned, allSessions]) => {
      if (cancelled) return;
      if (generation === projectLoadGeneration.current) {
        setProjects(entries.map((entry) => entry.project));
        setTree(Object.fromEntries(entries.map((entry) => [entry.project.id, applyRecentTitles(entry.sessions, titleUpdates.current.titles, titleSequence)])));
        setUnassigned(applyRecentTitles(orphaned, titleUpdates.current.titles, titleSequence));
      }
      setConversation((current) => ({ ...current, sessions: applyRecentTitles(allSessions, titleUpdates.current.titles, titleSequence).map((item) => ({ ...item, subAgents: [] })) }));
      const assigned = new Set(entries.flatMap((entry) => entry.sessions.filter((session) => !session.archived).map((session) => session.id)));
      setActiveSessionId(allSessions.find((session) => assigned.has(session.id))?.id ?? null);
    }).catch((reason) => { if (!cancelled) setInitialLoadError(`Could not load projects: ${String(reason)}`); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [loadAttempt]);
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<number>("navigate_session", (event) => { discardDraft(); setActiveSessionId(event.payload); setView({ kind: "main" }); }).then((cleanup) => { if (active) unlisten = cleanup; else cleanup(); }).catch((reason) => { console.error("Could not listen for notification navigation", reason); });
    return () => { active = false; unlisten?.(); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setHarnessesLoading(true);
    setHarnessesError(null);
    listDetectedHarnesses().then((harnesses) => {
      if (cancelled) return;
      setDetectedHarnesses(harnesses);
      setSelectedHarness((current) => {
        if (current) return current;
        const runnableAcp = harnesses.find((h) => h.capabilities.transport.toLowerCase() === "acp" && h.runnable);
        return runnableAcp?.capabilities.harness_id ?? null;
      });
    }).catch((reason) => { if (!cancelled) setHarnessesError(`Could not check harnesses: ${String(reason)}`); }).finally(() => { if (!cancelled) setHarnessesLoading(false); });
    return () => { cancelled = true; };
  }, [harnessesAttempt]);
  useEffect(() => { window.dispatchEvent(new Event("bentobox-harnesses-changed")); }, [detectedHarnesses]);
  useEffect(() => {
    if (activeSessionId === null && !draft) { setSelectedHarness(null); return; }
    setSelectedHarness(activeSession?.harness ?? draftSelection?.harness ?? detectedHarnesses.find((h) => h.capabilities.transport.toLowerCase() === "acp" && h.runnable)?.capabilities.harness_id ?? null);
  }, [activeSessionId, activeSession?.harness, detectedHarnesses, draft, draftSelection]);
  useEffect(() => {
    if (view.kind !== "main") return;
    let cancelled = false;
    void teamsList().then((items) => { if (!cancelled) setTeams(items); }).catch((reason) => { if (!cancelled) setError(`Could not load teams: ${String(reason)}`); });
    return () => { cancelled = true; };
  }, [view.kind]);
  // `silent` refreshes keep the current catalog visible (no "loading") and never replace it with a failed probe.
  const fetchCatalog = useCallback((harnessId: string, refresh = false, silent = false): Promise<ModelCatalog | "error"> => {
    const generation = catalogGeneration.current;
    const pending = catalogInFlight.current[harnessId];
    if (pending?.generation === generation && (!refresh || silent)) return pending.promise;
    const request = (catalogRequests.current[harnessId] ?? 0) + 1;
    catalogRequests.current[harnessId] = request;
    if (!silent) setModelCatalogs((prev) => ({ ...prev, [harnessId]: "loading" }));
    const current = () => generation === catalogGeneration.current && catalogRequests.current[harnessId] === request;
    const promise = agentListModels(harnessId, refresh).then((catalog) => {
      if (current() && (!silent || catalog.status === "ready" || catalog.status === "unadvertised")) setModelCatalogs((prev) => ({ ...prev, [harnessId]: catalog }));
      return catalog;
    }, () => {
      if (current() && !silent) setModelCatalogs((prev) => ({ ...prev, [harnessId]: "error" }));
      return "error" as const;
    }).finally(() => {
      if (catalogInFlight.current[harnessId]?.promise === promise) delete catalogInFlight.current[harnessId];
    });
    catalogInFlight.current[harnessId] = { generation, promise };
    return promise;
  }, []);

  useEffect(() => {
    let cancelled = false;
    const generation = catalogGeneration.current;
    void agentCachedModels().then((catalogs) => { if (!cancelled && generation === catalogGeneration.current) setModelCatalogs((current) => ({ ...catalogs, ...current })); }).catch(() => {}).finally(() => { if (!cancelled) setCachedCatalogsLoaded(true); });
    return () => { cancelled = true; };
  }, []);

  // Background refresh: once cached catalogs are loaded, probe detected runnable ACP harnesses whose catalog is missing
  // or older than the 24h TTL, one at a time so startup never spawns every harness at once. Re-checked hourly.
  useEffect(() => {
    const timer = window.setInterval(() => setCatalogRefreshTick((tick) => tick + 1), 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!cachedCatalogsLoaded || catalogRefreshRunning.current) return;
    const generation = catalogGeneration.current;
    const due = harnessesNeedingCatalogRefresh(detectedHarnesses, modelCatalogs).filter(({ harnessId }) => {
      const last = catalogRefreshAttempts.current[harnessId];
      return !last || last.generation !== generation || Date.now() - last.at > 30 * 60 * 1000;
    });
    if (due.length === 0) return;
    catalogRefreshRunning.current = true;
    void (async () => {
      try {
        for (const { harnessId, refresh } of due) {
          if (generation !== catalogGeneration.current) break;
          catalogRefreshAttempts.current[harnessId] = { generation, at: Date.now() };
          await fetchCatalog(harnessId, refresh, refresh);
        }
      } finally { catalogRefreshRunning.current = false; setCatalogRefreshTick((tick) => tick + 1); }
    })();
  }, [cachedCatalogsLoaded, detectedHarnesses, modelCatalogs, catalogRefreshTick, fetchCatalog]);

  useEffect(() => {
    if (selectedHarness && !modelCatalogs[selectedHarness]) {
      void fetchCatalog(selectedHarness);
    }
  }, [selectedHarness, modelCatalogs, fetchCatalog]);

  useEffect(() => {
    const generation = ++planGeneration.current;
    setPlan(null);
    setPlanLoadingSessionId(activeSessionId);
    if (activeSessionId !== null) {
      void getPlan(activeSessionId).then((value) => {
        if (planGeneration.current === generation) setPlan(value);
      }).catch((reason) => {
        if (planGeneration.current === generation) setError(`Could not load plan: ${String(reason)}`);
      }).finally(() => {
        if (planGeneration.current === generation) setPlanLoadingSessionId(null);
      });
    }
    return () => { planGeneration.current++; };
  }, [activeSessionId]);

  useEffect(() => {
    if (activeSessionId === null) { setEvents(null); return; }
    let cancelled = false;
    eventsRef.current = null;
    setEvents(null);
    const generation = ++eventsGeneration.current;
    setEventsError(null);
    setEventsTruncated(false);
    void loadSessionEvents(activeSessionId).then((value) => {
      if (!cancelled && eventsGeneration.current === generation) {
        setEvents((current) => mergeEvents(value.events, current ?? []).events);
        setEventsTruncated(value.truncated);
      }
    }).catch((reason) => {
      if (!cancelled && eventsGeneration.current === generation) {
        setEventsError(`Could not load events: ${String(reason)}`);
      }
    });
    return () => {
      cancelled = true;
      eventsGeneration.current++;
    };
  }, [activeSessionId]);

  useEffect(() => {
    if (activeSessionId === null) return;
    const sessionId = activeSessionId;
    let debounceTimer: number | null = null;
    let unlisten: (() => void) | null = null;
    let isSubscribed = true;

    let isFetching = false;
    let pendingFetch = false;

    const runFetch = async () => {
      if (isFetching) {
        pendingFetch = true;
        return;
      }
      isFetching = true;
      const generation = eventsGeneration.current;

      try {
        try {
          const updatedPlan = await getPlan(sessionId);
          if (isSubscribed && eventsGeneration.current === generation) {
            setPlan(updatedPlan);
          }
        } catch {
          // Retain current plan on transient error
        }

        try {
          const current = eventsRef.current ?? [];
          const result = await fetchIncrementalEvents(sessionId, current);
          if (isSubscribed && eventsGeneration.current === generation) {
            if (result.events.some((event) => event.kind === "session_effort_changed" && !current.some((existing) => existing.id === event.id))) {
              void listSessions().then((items) => {
                const updated = items.find((item) => item.id === sessionId);
                if (updated && isSubscribed && eventsGeneration.current === generation) setConversation((state) => ({ ...state, sessions: state.sessions.map((item) => item.id === sessionId ? { ...item, effort: updated.effort } : item) }));
              }).catch(() => {});
            }
            if (result.events.some((event) => treeStatusKinds[event.kind] && !current.some((existing) => existing.id === event.id))) requestTreeRefresh.current();
            if (result.events.some((event) => event.kind === "user_message" && !current.some((existing) => existing.id === event.id))) void reloadProjects().catch(() => {});
            maybeNotifyRunnableCommand(sessionId, result.events);
            setEvents((latest) => mergeEvents(latest ?? [], result.events).events);
            setEventsTruncated(result.truncated);
            setEventsError(null);
          }
        } catch (err) {
          if (isSubscribed && eventsGeneration.current === generation) setEventsError(String(err instanceof Error ? err.message : err));
        }
      } finally {
        isFetching = false;
        if (pendingFetch && isSubscribed) {
          pendingFetch = false;
          void runFetch();
        }
      }
    };

    onRunnerEvent((payload) => {
      if (payload.sessionId !== sessionId) return;
      clearTimeout(debounceTimer ?? undefined);
      debounceTimer = window.setTimeout(() => {
        void runFetch();
      }, 250);
    }).then((cleanup) => {
      if (!isSubscribed) {
        cleanup();
      } else {
        unlisten = cleanup;
        void runFetch();
      }
    }).catch(() => {});

    return () => {
      isSubscribed = false;
      clearTimeout(debounceTimer ?? undefined);
      if (unlisten) unlisten();
    };
  }, [activeSessionId, reloadProjects]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    let timer: number | undefined;
    let fetching = false;
    let refreshPending = false;
    let failures = 0;
    const pending = new Map<number, { from: number; to: number }>();
    const enqueue = (sessionId: number, from: number, to: number) => {
      const range = pending.get(sessionId);
      pending.set(sessionId, range ? { from: Math.min(range.from, from), to: Math.max(range.to, to) } : { from, to });
    };
    const schedule = (delay = 250) => {
      if (active && !fetching && timer === undefined) timer = window.setTimeout(() => void flush(), delay);
    };
    const flush = async () => {
      timer = undefined;
      if (fetching || !active || (!pending.size && !refreshPending)) return;
      fetching = true;
      const batch = [...pending];
      pending.clear();
      let refresh = refreshPending;
      refreshPending = false;
      let failed = false;
      try {
        await Promise.all(batch.map(async ([sessionId, range]) => {
          let after = range.from - 1;
          while (after < range.to) {
            const events = await dbEvents(sessionId, after, 500);
            if (!events.length) break;
            maybeNotifyRunnableCommand(sessionId, events);
            if (events.some((event) => treeStatusKinds[event.kind])) refresh = true;
            const next = events[events.length - 1].id;
            if (next <= after) break;
            after = next;
          }
        }));
        if (active && refresh) await reloadProjects(() => active);
        failures = 0;
      } catch (reason) {
        failed = true;
        if (active) {
          for (const [sessionId, range] of batch) enqueue(sessionId, range.from, range.to);
          refreshPending ||= refresh;
          failures++;
          console.error("Could not refresh project session status", reason);
        }
      } finally {
        fetching = false;
        if (active && (pending.size || refreshPending) && (!failed || failures <= 2)) schedule(failed ? 250 * 2 ** failures : 250);
      }
    };
    requestTreeRefresh.current = () => {
      refreshPending = true;
      if (!fetching && timer === undefined) failures = 0;
      schedule();
    };
    void onRunnerEvent(({ sessionId, eventId }) => {
      if (sessionId === activeSessionIdRef.current) return;
      enqueue(sessionId, eventId, eventId);
      if (!fetching && timer === undefined) failures = 0;
      schedule();
    }).then((cleanup) => { if (active) unlisten = cleanup; else cleanup(); }).catch((reason) => console.error("Could not listen for session status updates", reason));
    return () => { active = false; requestTreeRefresh.current = () => {}; clearTimeout(timer); unlisten?.(); };
  }, [reloadProjects]);

  useEffect(() => {
    let subscribed = true;
    let unlisten: (() => void) | undefined;
    void onSessionTitle(({ sessionId, title }) => {
      const sequence = ++titleUpdates.current.sequence;
      titleUpdates.current.titles.set(sessionId, { sequence, title });
      setTree((current) => Object.fromEntries(Object.entries(current).map(([id, items]) => [id, withSessionTitle(items, sessionId, title)])));
      setUnassigned((current) => withSessionTitle(current, sessionId, title));
      setConversation((current) => ({ ...current, sessions: withSessionTitle(current.sessions, sessionId, title) }));
    }).then((cleanup) => { if (subscribed) unlisten = cleanup; else cleanup(); }).catch(() => {});
    return () => { subscribed = false; unlisten?.(); };
  }, []);


  useEffect(() => {
    const resize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useEffect(() => { window.addEventListener("bentobox-width", refreshWidths); return () => window.removeEventListener("bentobox-width", refreshWidths); }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (document.documentElement.dataset.recordingShortcut) return;
      const mac = isMacPlatform();
      const action = shortcut(event, mac, { ...defaultShortcuts(mac), ...shortcuts });
      if (!action) return;
      const modalOpen = document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]');
      if (modalOpen && !(shortcutsOpen && action === "shortcuts")) return;
      event.preventDefault();
      if (action === "search") { setPaletteInitialView({ kind: "root" }); setPaletteOpen(true); }
      else if (action === "right") {
        event.stopImmediatePropagation();
        if (view.kind === "agent") setAgentRightCollapsed((collapsed) => !collapsed);
        else { const next = !rightCollapsed; setRightCollapsed(next); localStorage.setItem(storage.rightCollapsed, String(next)); }
      }
      else if (action === "left") { event.stopImmediatePropagation(); const next = !leftCollapsed; setLeftCollapsed(next); localStorage.setItem(storage.leftCollapsed, String(next)); }
      else if (action === "settings") openSettings();
      else if (action === "shortcuts") setShortcutsOpen((open) => !open);
      else if (projects.length > 0) { setPaletteInitialView({ kind: "new-session", step: "project" }); setPaletteOpen(true); }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  });
  function openTeamSettings() {
    window.history.replaceState(null, "", "#teams");
    window.dispatchEvent(new Event("hashchange"));
    setView({ kind: "settings" });
  }
  function openHarnessSettings() {
    window.history.replaceState(null, "", "#harnesses");
    window.dispatchEvent(new Event("hashchange"));
    setView({ kind: "settings" });
  }

  async function resolveProjectAndGlobalDefaults(project: Project) {
    const partial: string[] = [];
    const [projectResult, worktreeResult, effortResult, teamsResult] = await Promise.allSettled([
      projectSettingsGet(project.id), settingsGet("worktrees.default_opt_in"), settingsGet("routing.default_effort"), teamsList(),
    ]);
    if (projectResult.status === "rejected") partial.push(`project defaults (${String(projectResult.reason)})`);
    if (worktreeResult.status === "rejected") partial.push(`global worktree default (${String(worktreeResult.reason)})`);
    if (effortResult.status === "rejected") partial.push(`global effort default (${String(effortResult.reason)})`);
    if (teamsResult.status === "rejected") partial.push(`default teams (${String(teamsResult.reason)})`);
    const defaults = projectResult.status === "fulfilled" ? projectResult.value : null;
    const globalWorktree = worktreeResult.status === "fulfilled" && worktreeResult.value === true;
    const globalEffort = effortResult.status === "fulfilled" && typeof effortResult.value === "string" ? effortResult.value : null;
    const currentTeams = teamsResult.status === "fulfilled" ? teamsResult.value : [];
    if (teamsResult.status === "fulfilled") setTeams(currentTeams);
    return { defaults, globalWorktree, globalEffort, currentTeams, partial };
  }
  async function applySessionDefaults(
    session: Session,
    defaults: { model: string | null; harness: string | null } | null,
    defaultEffort: string | null,
    defaultTeam: string | null,
    partial: string[]
  ) {
    if (defaults?.model) {
      try {
        await sessionSetModel(session.id, defaults.model);
        session.model = defaults.model;
        setConversation((current) => ({ ...current, sessions: current.sessions.map((item) => item.id === session.id ? { ...item, model: defaults.model } : item) }));
      } catch (reason) { partial.push(`default model (${String(reason)})`); }
    }
    if (defaultEffort) {
      try {
        await sessionSetEffort(session.id, defaultEffort);
        session.effort = defaultEffort;
        setConversation((current) => ({ ...current, sessions: current.sessions.map((item) => item.id === session.id ? { ...item, effort: defaultEffort } : item) }));
      } catch (reason) { partial.push(`default effort (${String(reason)})`); }
    }
    if (defaultTeam) {
      try {
        await sessionSetTeam(session.id, defaultTeam);
        session.team = defaultTeam;
        setConversation((current) => ({ ...current, sessions: current.sessions.map((item) => item.id === session.id ? { ...item, team: defaultTeam } : item) }));
      } catch (reason) { partial.push(`default team (${String(reason)})`); }
    }
    if (defaults?.harness) {
      try {
        await sessionSetHarness(session.id, defaults.harness);
        session.harness = defaults.harness;
        setConversation((current) => ({ ...current, sessions: current.sessions.map((item) => item.id === session.id ? { ...item, harness: defaults.harness } : item) }));
        if (activeSessionIdRef.current === session.id) setSelectedHarness(defaults.harness);
      } catch (reason) { partial.push(`default harness (${String(reason)})`); }
    }
  }
  function createNewSession(project: Project) {
    if (draftRef.current?.project.id === project.id) return;
    discardDraft();
    const next: Draft = drafts.current.get(project.id) ?? { project, flight: null, selection: null, error: null, pendingAttachments: 0, sessionId: null };
    drafts.current.set(project.id, next);
    draftRef.current = next;
    setDraft(next);
    setDraftSelection(next.selection);
    setError(next.error);
    setReopenPickerOnReturn(false); setOpenPickerSignal(0);
    setActiveSessionId(null); activeSessionIdRef.current = null;
    setExpanded((current) => ({ ...current, [project.id]: true }));
    setView({ kind: "main" });
    // Show the project's default harness, model and effort in the picker before the session exists.
    if (!next.selection) {
      void resolveProjectAndGlobalDefaults(project).then(({ defaults, globalEffort }) => {
        if (next.selection || draftRef.current !== next || !defaults || !(defaults.harness || defaults.model || defaults.effort)) return;
        const harness = defaults.harness ?? detectedHarnesses.find((h) => h.capabilities.transport.toLowerCase() === "acp" && h.runnable)?.capabilities.harness_id;
        if (!harness) return;
        const selection = { harness, model: defaults.model ?? null, effort: defaults.effort ?? globalEffort, effortExplicit: false };
        next.selection = selection;
        setDraftSelection(selection);
      }).catch(() => {});
    }
  }
  function ensureDraftSession(title = "New session"): Promise<Session | null> {
    const current = draftRef.current;
    if (!current) return Promise.resolve(null);
    if (current.flight) return current.flight;
    const promptEditorAtStart = document.querySelector<HTMLElement>('[data-feature="PROMPT-EDITOR"] .cm-content');
    const hadComposerFocusAtStart = Boolean(promptEditorAtStart && (document.activeElement === promptEditorAtStart || promptEditorAtStart.contains(document.activeElement)));
    const flight = (async () => {
      try {
        const { project } = current;
        const { defaults, globalWorktree, globalEffort, currentTeams, partial } = await resolveProjectAndGlobalDefaults(project);
        const defaultEffort = defaults?.effort ?? globalEffort;
        const defaultTeam = defaults?.team ?? currentTeams.find((team) => team.role === "orchestrator" && team.isDefault)?.id ?? null;
        const created = await createSession(title, project.id, project.isGit && (defaults?.worktree ?? globalWorktree), project.rootPath);
        const session: Session = { ...created, subAgents: [] };
        await applySessionDefaults(session, defaults, defaultEffort, defaultTeam, partial);
        let appliedSelection: typeof current.selection = null;
        while (current.selection !== appliedSelection) {
          const selection: NonNullable<typeof current.selection> = current.selection!;
          try {
            await sessionSetHarness(session.id, selection.harness);
            await sessionSetModel(session.id, typeof selection.model === "object" && selection.model !== null ? null : selection.model);
            if (selection.effortExplicit) await sessionSetEffort(session.id, selection.effort);
            session.harness = selection.harness;
            session.model = typeof selection.model === "object" && selection.model !== null ? null : selection.model;
            if (selection.effortExplicit) session.effort = selection.effort;
          } catch (reason) { partial.push(`picker selection (${String(reason)})`); }
          appliedSelection = selection;
        }
        const draftOwner = `draft:${current.project.id}`;
        const snapshot = composerSnapshot.current;
        const saved = snapshot.owner === draftOwner ? { prompt: snapshot.prompt, attachments: snapshot.attachments } : composers.current.get(draftOwner);
        if (saved) composers.current.set(`session:${session.id}`, saved);
        current.sessionId = session.id;
        if (drafts.current.get(current.project.id) === current) drafts.current.delete(current.project.id);
        composers.current.delete(draftOwner);
        setConversation((state) => nextStateAfterCreate(state, session));
        if (draftRef.current === current) {
          const promptEditor = document.querySelector<HTMLElement>('[data-feature="PROMPT-EDITOR"] .cm-content');
          const active = document.activeElement;
          const composerHasFocus = Boolean(promptEditor && (active === promptEditor || promptEditor.contains(active)));
          const focusLostToBody = hadComposerFocusAtStart && (!active || active === document.body || active === document.documentElement);
          if (composerHasFocus || focusLostToBody) focusComposerOnReturn.current = true;
          draftRef.current = null; setDraft(null); setDraftSelection(null);
          activeSessionIdRef.current = session.id; setActiveSessionId(session.id);
          dispatchTabs({ type: "open", tab: sessionTab(session.id) });
          setError(partial.length ? `Session created, but could not apply the ${partial.join(" or ")}.` : null);
        }
        void reloadProjects().catch(() => {});
        return draftRef.current === null && activeSessionIdRef.current === session.id ? session : null;
      } catch (reason) {
        current.error = `Could not create session: ${String(reason)}`;
        if (draftRef.current === current) setError(current.error);
        throw reason;
      } finally {
        current.flight = null;
      }
    })();
    current.flight = flight;
    return flight;
  }
  async function createSessionWithPrompt(project: Project, title: string, promptText: string) {
    if (creatingSessionRef.current) throw new Error("A session is already being created. Please wait for it to finish.");
    creatingSessionRef.current = true;
    setCreatingSession(true);
    let createdSessionId: number | null = null;
    const pendingDraft = draftRef.current?.project.id === project.id ? draftRef.current.flight : null;
    try {
      const { defaults, globalWorktree, globalEffort, currentTeams, partial } = await resolveProjectAndGlobalDefaults(project);
      const defaultEffort = defaults?.effort ?? globalEffort;
      const defaultTeam = defaults?.team
        ?? currentTeams.find((team) => team.role === "sub_agents" && team.isDefault && team.steps.length > 0)?.id
        ?? currentTeams.find((team) => team.role === "orchestrator" && team.isDefault && team.steps.length > 0)?.id
        ?? null;
      const defaultHarness = defaults?.harness ?? null;
      const defaultModel = defaults?.model ?? null;
      const runnableHarnesses = getComposerHarnessOptions(detectedHarnesses).filter((item) => item.runnable).map((item) => item.harnessId);
      const runnableSelectedHarness = selectedHarness && runnableHarnesses.includes(selectedHarness) ? selectedHarness : null;
      const fallbackHarness = detectedHarnesses.find((item) => item.capabilities.transport.toLowerCase() === "acp" && item.runnable)?.capabilities.harness_id ?? null;
      const targetHarness = defaultHarness ?? runnableSelectedHarness ?? fallbackHarness;
      if (runnableHarnesses.length === 0 && !defaultTeam) throw new Error("No runnable harness is available.");
      const decision = resolveSendRoute({ route: null, selectedHarness: targetHarness, sessionTeam: defaultTeam, sessionModel: defaultModel, teams: currentTeams, runnableHarnesses, unavailableAction: "ask" });
      if (!decision.harness) throw new Error("No runnable harness is available.");
      const state = sendState({ text: promptText, harness: decision.harness, plan: null });
      if (!state.enabled) throw new Error(state.reason ?? "Cannot start session");
      if (project.isGit && (defaults?.worktree ?? globalWorktree) && !(await confirmWorktreeBase(project.id))) return;
      const useDraft = Boolean(pendingDraft || draftRef.current?.project.id === project.id);
      const draftSession = pendingDraft ? await pendingDraft : useDraft ? await ensureDraftSession(title) : null;
      if (useDraft && !draftSession) throw new Error("The draft is no longer active.");
      const session: Session = draftSession ?? { ...await createSession(title, project.id, project.isGit && (defaults?.worktree ?? globalWorktree), project.rootPath), subAgents: [] };
      createdSessionId = session.id;
      if (!draftSession) {
        setReopenPickerOnReturn(false); setOpenPickerSignal(0);
        setConversation((current) => nextStateAfterCreate(current, session)); setActiveSessionId(session.id); activeSessionIdRef.current = session.id; dispatchTabs({ type: "open", tab: sessionTab(session.id) }); setView({ kind: "main" });
        await applySessionDefaults(session, defaults, defaultEffort, defaultTeam, partial);
      }
      const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const tasks = buildOneTaskPlan(promptText, decision.harness, project.isGit && session.optInWorktree, suffix, decision.model, { team: decision.team, pinned: decision.pinned, effort: session.effort });
      await startDirectRun(session.id, tasks);
      try { await reloadProjects(); } catch (reason) { partial.push(`project refresh (${String(reason)})`); }
      if (activeSessionIdRef.current === session.id) setError(partial.length ? `Session created, but could not apply the ${partial.join(" or ")}.` : null);
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-feature="PROMPT-EDITOR"] .cm-content')?.focus());
    } catch (reason) {
      if (createdSessionId !== null) void reloadProjects().catch(() => {});
      throw reason;
    } finally { creatingSessionRef.current = false; setCreatingSession(false); }
  }
  async function addProject() {
    if (addingProjectRef.current) return;
    addingProjectRef.current = true;
    setAddingProject(true);
    try { const added = await addProjectFromPicker(); if (added) { await reloadProjects(); setError(null); } }
    catch (reason) { setError(`Could not add project: ${String(reason)}`); }
    finally { addingProjectRef.current = false; setAddingProject(false); }
  }
  async function reorderProjects(projectIds: number[]) {
    const byId = new Map(projects.map((project) => [project.id, project]));
    const reordered = projectIds.map((id) => byId.get(id)).filter((project): project is Project => Boolean(project));
    if (reordered.length !== projects.length) return;
    setProjects(reordered);
    try { await projectReorder(projectIds); setError(null); }
    catch (reason) { setError(`Could not reorder projects: ${String(reason)}`); await reloadProjects().catch(() => {}); }
  }
  async function renameSession(id: number, title: string) {
    try { await sessionRename(id, title); setConversation((current) => ({ ...current, sessions: withSessionTitle(current.sessions, id, title) })); await reloadProjects(); setError(null); }
    catch (reason) { setError(`Could not rename session: ${String(reason)}`); }
  }
  async function archiveSession(id: number, archived: boolean) {
    try { await sessionArchive(id, archived); if (archived) closeCenterTab(sessionTab(id)); await reloadProjects(); setError(null); }
    catch (reason) { setError(`Could not archive session: ${String(reason)}`); }
  }
  async function toggleStickySession(id: number, sticky: boolean) {
    try { await sessionSetSticky(id, sticky); await reloadProjects(); setError(null); }
    catch (reason) { setError(`Could not update sticky state: ${String(reason)}`); }
  }
  useEffect(() => {
    let active = true;
    let inFlight = false;
    const sync = async () => {
      if (!active || inFlight) return;
      inFlight = true;
      try {
        const archivedIds = await syncOpenSessionPrs();
        if (!active || !Array.isArray(archivedIds) || archivedIds.length === 0) return;
        for (const id of archivedIds) closeCenterTab(sessionTab(id));
        await reloadProjects();
      } catch {
      } finally {
        inFlight = false;
      }
    };
    const onFocus = () => { void sync(); };
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(() => { if (!document.hidden) void sync(); }, 60_000);
    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
      window.clearInterval(timer);
    };
  }, [reloadProjects]);
  async function confirmRemove() {
    if (!removeCandidate || removingRef.current) return;
    removingRef.current = true;
    setRemoving(true);
    try {
      if (removeCandidate.kind === "session") {
        await sessionDelete(removeCandidate.item.id);
        setConversation((current) => ({ ...current, sessions: current.sessions.filter((session) => session.id !== removeCandidate.item.id) }));
        if (activeSessionIdRef.current === removeCandidate.item.id) setActiveSessionId(null);
      } else {
        await projectRemove(removeCandidate.item.id);
        if (activeSessionProjectId === removeCandidate.item.id) setActiveSessionId(null);
      }
      await reloadProjects(); setError(null); setRemoveCandidate(null);
    } catch (reason) { setError(`Could not remove ${removeCandidate.kind}: ${String(reason)}`); setRemoveCandidate(null); }
    finally { removingRef.current = false; setRemoving(false); }
  }
  async function toggleWorktree() {
    if (!activeSession || activeProject?.isGit === false) return;
    try {
      const updated = await setSessionWorktree(activeSession.id, !activeSession.optInWorktree);
      setConversation((current) => ({ ...current, sessions: current.sessions.map((item) => item.id === updated.id ? { ...item, ...updated } : item) })); setError(null);
    } catch (reason) { setError(`Could not update worktree setting: ${String(reason)}`); }
  }
  async function toggleConcise() {
    if (!activeSession) return;
    await toggleSessionConcise<Session>(
      activeSession.id,
      (updater) => {
        setConversation((current) => {
          const next = updater({ sessions: current.sessions, error });
          setError(next.error);
          return { ...current, sessions: next.sessions };
        });
      },
      sessionSetConcise
    );
  }
  async function approveCurrentPlan(revision: number) {
    if (!activeSession || approvingSessionId !== null) return;
    const sessionId = activeSession.id;
    const generation = planGeneration.current;
    setApprovingSessionId(sessionId);
    try {
      if (!activePlan?.approved) {
        const approved = await approvePlan(sessionId, revision);
        if (planGeneration.current === generation) setPlan(approved);
      } else if (activePlan.phase !== "Approve" || activePlan.tasks_started || activePlan.revision !== revision) {
        return;
      }
      await runnerStart(sessionId);
      const updated = await getPlan(sessionId);
      if (planGeneration.current === generation) { setPlan(updated); setError(null); }
    } catch (reason) {
      if (planGeneration.current === generation) {
        setError(`Could not approve, start, or reload plan: ${String(reason)}`);
        try {
          const refreshed = await getPlan(sessionId);
          if (planGeneration.current === generation) setPlan(refreshed);
        } catch {
          // Keep the original error visible if refreshing also fails.
        }
      }
    } finally {
      setApprovingSessionId(null);
    }
  }
  async function dismissCurrentPlan() {
    if (!activeSession || approvingSessionId !== null) return;
    const sessionId = activeSession.id;
    const generation = planGeneration.current;
    setApprovingSessionId(sessionId);
    try {
      const rejected = activePlan?.approved ? await cancelPlan(sessionId) : await rejectPlan(sessionId);
      if (activeSessionIdRef.current === sessionId && planGeneration.current === generation) { setPlan(rejected); setError(null); }
    } catch (reason) {
      if (activeSessionIdRef.current === sessionId && planGeneration.current === generation) setError(`Could not dismiss plan: ${String(reason)}`);
    } finally { setApprovingSessionId(null); }
  }
  function stopChatTasks(taskIds: string[]) {
    if (activeSession && taskIds.length > 0 && !stoppingRef.current) setStopCandidate({ sessionId: activeSession.id, taskIds });
  }
  function stopChatTask(taskId: string) {
    stopChatTasks([taskId]);
  }
  async function confirmStopChatTask() {
    if (!stopCandidate || stoppingRef.current) return;
    stoppingRef.current = true;
    setStoppingTaskId(stopCandidate.taskIds[0]);
    try {
      const results = await Promise.allSettled(stopCandidate.taskIds.map((taskId) => runnerStop(stopCandidate.sessionId, taskId)));
      const failures = results.flatMap((result, index) => result.status === "rejected" ? [`Could not stop task ${stopCandidate.taskIds[index]}: ${String(result.reason)}`] : []);
      setError(failures.length ? failures.join("\n") : null);
    } finally { stoppingRef.current = false; setStoppingTaskId(null); setStopCandidate(null); }
  }
  async function respondToPermission(taskId: string, requestId: string, decision: "allow" | "deny" | "allow_always" | "allow_always_project" | "allow_always_user") {
    if (!activeSession) return;
    const key = `${activeSession.id}:${taskId}:${requestId}`;
    if (permissionRequests.current.has(key)) return;
    permissionRequests.current.add(key);
    setPermissionsInFlight(new Set(permissionRequests.current));
    try { await runnerRespondPermission(activeSession.id, taskId, requestId, decision); }
    catch (reason) { if (activeSessionIdRef.current === activeSession.id) setError(`Could not respond to permission: ${String(reason)}`); }
    finally {
      permissionRequests.current.delete(key);
      setPermissionsInFlight(new Set(permissionRequests.current));
    }
  }
  async function handlePickerSelection(harnessId: string, modelId: ModelTarget, effort: string | null, effortExplicit = false) {
    if (!activeSession) {
      if (draftRef.current) {
        const selection = { harness: harnessId, model: modelId, effort, effortExplicit: effortExplicit || effort !== null || (draftRef.current.selection?.effortExplicit ?? false) };
        draftRef.current.selection = selection;
        setDraftSelection(selection);
        setSelectedHarness(harnessId);
      }
      return;
    }
    try {
      const primary = primaryTasks(activePlan);
      const task = primary.length === 1 ? primary[0] : null;
      const live = task && (task.status === "running" || task.status === "review") && harnessId === task.harness;
      await applyPickerSelection(
        { harness: selectedHarness, model: activeSession.model, effort: activeSession.effort },
        { harness: harnessId, model: modelId, effort },
        !!live,
        {
          setModel: (value) => sessionSetModel(activeSession.id, value),
          setEffort: (value) => sessionSetEffort(activeSession.id, value),
          setLiveModel: (value) => runnerSetModel(activeSession.id, task!.id, value),
          resetLiveModel: () => runnerResetModel(activeSession.id, task!.id),
          setLiveEffort: (value) => runnerSetEffort(activeSession.id, task!.id, value),
        },
      );
      await sessionSetHarness(activeSession.id, harnessId);
      const needsSync = !!live && (typeof modelId === "object" && modelId !== null || modelId !== activeSession.model || effort !== activeSession.effort);
      const persisted = needsSync ? (await listSessions()).find((item) => item.id === activeSession.id) : undefined;
      if (needsSync && !persisted) throw new Error("The session no longer exists.");
      if (activeSessionIdRef.current === activeSession.id) setSelectedHarness(harnessId);
      setConversation((current) => ({ ...current, sessions: current.sessions.map((item) => item.id === activeSession.id ? { ...item, harness: harnessId, model: persisted ? persisted.model : typeof modelId === "object" && modelId !== null ? null : modelId, effort: persisted ? persisted.effort : effort } : item) }));
      if (activeSessionIdRef.current === activeSession.id) setError(null);
    } catch (reason) {
      if (activeSessionIdRef.current === activeSession.id) setError(`Could not change picker selection: ${String(reason)}`);
      void listSessions().then((items) => {
        const updated = items.find((item) => item.id === activeSession.id);
        if (updated) setConversation((current) => ({ ...current, sessions: current.sessions.map((item) => item.id === updated.id ? { ...item, model: updated.model, effort: updated.effort } : item) }));
      }).catch(() => {});
    }
  }
  async function handleSelectTeam(teamId: string | null) {
    if (!activeSession) return;
    try {
      await sessionSetTeam(activeSession.id, teamId);
      setConversation((current) => ({ ...current, sessions: current.sessions.map((item) => item.id === activeSession.id ? { ...item, team: teamId } : item) }));
      setError(null);
    } catch (reason) { setError(`Could not set session team: ${String(reason)}`); }
  }
  async function submitHandoff(taskId: string, selection: HandoffSelection) {
    if (!activeSession) throw new Error("No source session selected.");
    const result = await handoffDispatch(activeSession.id, taskId, selection.targetSessionId, selection.harness, selection.model, selection.handoff);
    setActiveSessionId(result.session_id);
    setView({ kind: "main" });
    try {
      const allSessions = await listSessions();
      setConversation((current) => ({ ...current, sessions: allSessions.map((item) => ({ ...item, subAgents: current.sessions.find((s) => s.id === item.id)?.subAgents ?? [] })) }));
    } catch (reason) {
      setNotice(`Handoff created, but sessions could not be refreshed: ${String(reason)}`);
    }
    void reloadProjects().catch((reason) => setNotice(`Handoff created, but projects could not be refreshed: ${String(reason)}`));
  }
  async function handleForked(forked: ForkedSession) {
    const sourceSessionId = activeSessionIdRef.current;
    const generation = ++forkLoadGeneration.current;
    void reloadProjects().catch((reason) => {
      if (forkLoadGeneration.current === generation && (activeSessionIdRef.current === sourceSessionId || activeSessionIdRef.current === forked.session_id)) setNotice(`Session started from ${forked.branch}, but projects could not be refreshed: ${String(reason)}`);
    });
    try {
      const session = (await listSessions()).find((item) => item.id === forked.session_id);
      if (!session) throw new Error("The new session was not found.");
      setConversation((current) => ({ ...current, sessions: current.sessions.some((item) => item.id === session.id) ? current.sessions : [...current.sessions, { ...session, subAgents: [] }] }));
      if (activeSessionIdRef.current !== sourceSessionId || forkLoadGeneration.current !== generation) return;
      setActiveSessionId(session.id);
      activeSessionIdRef.current = session.id;
      setView({ kind: "main" });
      setNotice(forked.uncommitted
        ? `Session started from ${forked.branch} @ ${forked.commit.slice(0, 7)}. Uncommitted changes in the source worktree were not copied.`
        : `Session started from ${forked.branch} @ ${forked.commit.slice(0, 7)}.`);
    } catch (reason) {
      if (activeSessionIdRef.current === sourceSessionId && forkLoadGeneration.current === generation) setNotice(`Session started from ${forked.branch}, but the new session could not be loaded: ${String(reason)}`);
    }
  }
  function clearSentComposer(sessionId: number, text: string, sentAttachments: string[]) {
    const owner = `session:${sessionId}`;
    const saved = composers.current.get(owner);
    if (saved?.prompt === text && saved.attachments === sentAttachments) composers.current.set(owner, { prompt: "", attachments: [] });
    const snapshot = composerSnapshot.current;
    if (snapshot.owner === owner && snapshot.prompt === text && snapshot.attachments === sentAttachments) {
      composerSnapshot.current = { owner, prompt: "", attachments: [] };
      setConversation((current) => ({ ...current, ...(current.prompt === text && current.attachments === sentAttachments ? { prompt: "", attachments: [] } : {}) }));
    }
  }
  async function handleSend() {
    const pasted = attachments.some((entry) => parsePaste(entry));
    if (!prompt.trim() && !pasted) return;
    let activeSession = sessions.find((session) => session.id === activeSessionId) ?? null;
    if (!activeSession) {
      try { activeSession = await ensureDraftSession(); } catch { return; }
    }
    if (!activeSession || sendingRef.current.has(activeSession.id)) return;
    const planGoalText = parsePlanCommand(prompt);
    if (planGoalText !== null) { await handlePlanGoal(planGoalText, activeSession); return; }
    const parsed = parseInlineRoute(prompt, detectedHarnesses.map((h) => h.capabilities.harness_id), teams.map((team) => team.name));
    if (parsed.error) { setRouteError(parsed.error); return; }
    if (!parsed.promptText.trim() && !pasted) { setRouteError("Describe a goal for the agent."); return; }
    const messageText = appendAttachments(parsed.promptText, attachments);
    let sendPlan = activePlan;
    const generation = planGeneration.current;
    setSessionSubmitting(activeSession.id, true);
    try {
      // ADR-0056.D3: a plan stuck with only queued tasks is cancelled so the new message can start.
      if (queuedOnlyPlan(sendPlan)) {
        await Promise.allSettled(sendPlan!.tasks.filter((item) => item.status === "queued").map((item) => runnerStop(activeSession.id, item.id)));
        sendPlan = await getPlan(activeSession.id);
      }
      const primary = primaryTasks(sendPlan);
      const task = primary.length === 1 ? primary[0] : null;
      const runnableHarnesses = getComposerHarnessOptions(detectedHarnesses).filter((item) => item.runnable).map((item) => item.harnessId);
      const labelled = (route: InlineRoute | null, message: string) => route && parsed.routes.length > 1 ? `${formatInlineRoute(route)}: ${message}` : message;
      let unavailableAction: "ask" | "fallback" = "ask";
      if (parsed.routes.some((route) => route.kind === "harness" && !runnableHarnesses.includes(route.harness))) {
        const setting = await settingsGet("routing.unavailable_action").catch(() => null);
        if (activeSessionIdRef.current !== activeSession.id) return;
        if (setting === "fallback") unavailableAction = "fallback";
      }
      const routeList: (InlineRoute | null)[] = parsed.routes.length > 0 ? parsed.routes : [null];
      const resolved: { route: InlineRoute | null; decision: ResolvedSendRoute }[] = [];
      const fetchedCatalogs: Partial<Record<string, ModelCatalog | "error">> = {};
      for (const route of routeList) {
        const decision = resolveSendRoute({ route, selectedHarness: activeSession.harness ?? selectedHarness ?? detectedHarnesses.find((item) => item.capabilities.transport.toLowerCase() === "acp" && item.runnable)?.capabilities.harness_id ?? null, sessionTeam: activeSession.team, sessionModel: activeSession.model, teams, runnableHarnesses, unavailableAction });
        if (decision.error !== null) { setRouteError(labelled(route, decision.error)); return; }
        if (route?.kind === "harness" && decision.pinned) {
          let catalog: ModelCatalog | "loading" | "error" | undefined = fetchedCatalogs[route.harness] ?? modelCatalogs[route.harness];
          if (!catalog || catalog === "loading" || catalog === "error") {
            const catalogVersion = catalogGeneration.current;
            catalog = await fetchCatalog(route.harness);
            if (activeSessionIdRef.current !== activeSession.id) return;
            if (catalogVersion !== catalogGeneration.current) { setRouteError("Harness settings changed while loading models. Please send again."); return; }
            fetchedCatalogs[route.harness] = catalog;
          }
          const validation = validateHarnessRoute(route, catalog);
          if (validation) { setRouteError(labelled(route, validation)); return; }
        }
        resolved.push({ route, decision });
      }
      const spawning = Boolean(parsed.routes.length > 0 && task && sendPlan?.approved && (sendPlan.phase === "Approve" || sendPlan.phase === "Build" || sendPlan.phase === "Review"));
      const state = sendState({ text: messageText, harness: resolved[0].decision.harness, plan: sendPlan });
      if (!spawning && !state.enabled) { setRouteError(state.reason); return; }
      const worktree = activeProject?.isGit !== false && activeSession.optInWorktree;
      const subAgentTask = ({ route, decision }: (typeof resolved)[number], index: number) => buildSubAgentTask(messageText, decision.harness, worktree, `${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 8)}`, decision.model, route?.kind === "harness" && decision.pinned ? route.effort : undefined);
      if (spawning && task && orchestrationReady(eventsRef.current, task.id)) {
        // ADR-0012.D9: the main agent gets the message as usual and starts, watches and steers the sub-agents itself.
        await runnerAllowSubagentTargets(activeSession.id, parsed.routes.map(routeTarget), null);
        await runnerSend(activeSession.id, task.id, `${messageText}${routingNote(parsed.routes)}`);
      } else if (spawning && task) {
        // Fallback (ADR-0012.D9): the main agent cannot take the orchestration tools, so the app starts the sub-agents directly.
        // ADR-0049.D2: the backend writes each sub-agent's brief from the session transcript.
        let updated: Plan | null = null;
        for (const [index, entry] of resolved.entries()) updated = await spawnSubAgent(activeSession.id, subAgentTask(entry, index));
        if (updated && activeSessionIdRef.current === activeSession.id && planGeneration.current === generation) setPlan(updated);
      } else if (task && (task.status === "running" || task.status === "review") && task.harness === resolved[0].decision.harness) {
        await runnerSend(activeSession.id, task.id, messageText);
      } else {
        const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        // ADR-0012.D9: with routes, the main run uses the session's own harness and every route is a sub-agent target the main agent starts.
        const routed = parsed.routes.length > 0;
        const mainEntry = routed ? { route: null, decision: resolveSendRoute({ route: null, selectedHarness: activeSession.harness ?? selectedHarness ?? detectedHarnesses.find((item) => item.capabilities.transport.toLowerCase() === "acp" && item.runnable)?.capabilities.harness_id ?? null, sessionTeam: activeSession.team, sessionModel: activeSession.model, teams, runnableHarnesses, unavailableAction }) } : resolved[0];
        if (mainEntry.decision.error !== null) { setRouteError(mainEntry.decision.error); return; }
        const { route, decision } = mainEntry as { route: InlineRoute | null; decision: ResolvedSendRoute };
        if (worktree && activeProject && !(await confirmWorktreeBase(activeProject.id))) return;
        if (task?.status === "review" || task?.status === "running") await cancelPlan(activeSession.id);
        if (routed) await runnerAllowSubagentTargets(activeSession.id, parsed.routes.map(routeTarget), messageText);
        const tasks = buildOneTaskPlan(routed ? `${messageText}${routingNote(parsed.routes)}` : messageText, decision.harness, worktree, suffix, decision.model, { team: decision.team, pinned: decision.pinned, ...(route?.kind === "harness" && decision.pinned ? { effort: route.effort } : {}) });
        await startDirectRun(activeSession.id, tasks);
        const updated = await getPlan(activeSession.id);
        if (activeSessionIdRef.current === activeSession.id && planGeneration.current === generation) setPlan(updated);
        void reloadProjects().catch(() => {});
      }
      clearSentComposer(activeSession.id, prompt, attachments);
      if (activeSessionIdRef.current === activeSession.id && planGeneration.current === generation) { setError(null); setRouteError(null); }
    } catch (reason) {
      if (activeSessionIdRef.current === activeSession.id && planGeneration.current === generation) {
        setError(`Could not send message: ${String(reason)}`);
        void getPlan(activeSession.id).then((updated) => { if (activeSessionIdRef.current === activeSession.id && planGeneration.current === generation) setPlan(updated); }).catch(() => {});
      }
    } finally { setSessionSubmitting(activeSession.id, false); }
  }
  async function handlePlanGoal(goal: string, activeSession = sessions.find((session) => session.id === activeSessionId) ?? null) {
    if (!activeSession || sendingRef.current.has(activeSession.id)) return;
    if (activePlan && ["Plan", "Approve", "Build", "Review"].includes(activePlan.phase) && !settledDirectRun(activePlan)) { setRouteError(`Plan in progress (${activePlan.phase}). Complete or cancel it before starting a new goal.`); return; }
    if (!goal) { setRouteError("Describe a goal for the agent."); return; }
    const parsed = parseInlineRoute(goal, detectedHarnesses.map((h) => h.capabilities.harness_id), teams.map((team) => team.name));
    if (parsed.error) { setRouteError(parsed.error); return; }
    if (parsed.routes.length > 0) { setRouteError("Inline routing is not supported when creating a plan."); return; }
    const sessionId = activeSession.id;
    const sentPrompt = prompt;
    setSessionSubmitting(sessionId, true);
    if (activeSessionIdRef.current === sessionId) {
      setError(null);
      setRouteError(null);
    }
    try {
      const created = await planGoal(sessionId, appendAttachments(parsed.promptText.trim(), attachments));
      clearSentComposer(sessionId, sentPrompt, attachments);
      if (activeSessionIdRef.current === sessionId) {
        planGeneration.current++;
        setPlanLoadingSessionId(null);
        setPlan(created);
        setError(null);
        setRouteError(null);
      }
      void reloadProjects().catch(() => {});
    } catch (reason) {
      if (activeSessionIdRef.current === sessionId) setError(`Could not create plan: ${String(reason)}`);
    } finally {
      setSessionSubmitting(sessionId, false);
    }
  }
  const macShortcuts = isMacPlatform();
  const effectiveShortcuts = { ...defaultShortcuts(macShortcuts), ...shortcuts };
  const hint = (action: keyof ShortcutBindings) => formatShortcut(effectiveShortcuts[action], macShortcuts);
  const shortcutRows = [["Search", hint("search")], ["New session", hint("new-session")], ["Toggle sidebar", hint("left")], ["Toggle agent panel", hint("right")], ["Right panel tab 1–8 (9 = last)", `${(rightPanelTabShortcutLabel(0, isMacPlatform()) ?? "").slice(0, -1)}1–9`], ["Settings", hint("settings")], ["Keyboard shortcuts", hint("shortcuts")]];
  let worktreeRefreshToken: number | undefined;
  if (events) {
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].session_id === activeSessionId && events[i].kind === "task_state") {
        worktreeRefreshToken = events[i].id;
        break;
      }
    }
  }


  return (
    <TooltipProvider>
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
        <SidebarProvider open={!leftCollapsed} onOpenChange={(open) => { setLeftCollapsed(!open); localStorage.setItem(storage.leftCollapsed, String(!open)); }} className="flex min-h-0 w-full flex-1">
          <Sidebar data-region="left" collapsible="none" className="h-full min-h-0 shrink-0 border-r w-(--sidebar-width)" style={{ "--sidebar-width": leftCollapsed ? `${geometry.rail / 16}rem` : regionWidthCss("left", leftFraction) } as React.CSSProperties}>
            <SidebarHeader className="gap-2 p-3">{leftCollapsed ? <img src="/bentobox.svg" alt="" aria-hidden="true" className="size-6 shrink-0" /> : <><div className="flex h-8 items-center gap-2 px-1"><img src="/bentobox.svg" alt="" aria-hidden="true" className="size-6 shrink-0" /><span className="font-medium">bentobox</span><span className="ml-auto text-xs text-muted-foreground">{version}</span></div><Button variant="outline" className="h-8 justify-start text-muted-foreground" aria-label="Search sessions" onClick={() => setPaletteOpen(true)}><Search />Search sessions {hint("search")}</Button></>}</SidebarHeader>
            <SidebarContent className="min-h-0 overflow-auto px-2">{leftCollapsed ? <CollapsedSidebarRail projects={projects.filter((p) => !hiddenProjectIds.includes(p.id) && (!focusMode || focusedProjectIds.length === 0 || focusedProjectIds.includes(p.id)))} sessionsByProject={tree} unassignedSessions={unassigned} activeSessionId={activeSessionId} onOpenProject={(id, keyboard) => { if (draftRef.current && draftRef.current.project.id !== id) discardDraft(); if (keyboard) pendingRailFocusProjectId.current = id; setExpanded((value) => ({ ...value, [id]: true })); setLeftCollapsed(false); localStorage.setItem(storage.leftCollapsed, "false"); }} onSelectSession={(id) => { discardDraft(); setReopenPickerOnReturn(false); setOpenPickerSignal(0); setActiveSessionId(id); setView({ kind: "main" }); dispatchTabs({ type: "open", tab: sessionTab(id) }); }} onSearch={() => setPaletteOpen(true)} /> : (initialLoadError ? <p role="alert" className="px-2 py-3 text-sm text-destructive">{initialLoadError}</p> : <ProjectTree projects={projects} sessionsByProject={tree} unassignedSessions={unassigned} activeSessionId={activeSessionId} filter="" loading={loading} expanded={expanded} hiddenProjectIds={hiddenProjectIds} focusedProjectIds={focusedProjectIds} focusMode={focusMode} onAddProject={() => void addProject()} onToggleProject={(id, open) => { if (open && draftRef.current && draftRef.current.project.id !== id) discardDraft(); setExpanded((value) => ({ ...value, [id]: open })); }} onSelectSession={(id) => { discardDraft(); setReopenPickerOnReturn(false); setOpenPickerSignal(0); setActiveSessionId(id); setView({ kind: "main" }); dispatchTabs({ type: "open", tab: sessionTab(id) }); }} onRenameSession={(id, title) => void renameSession(id, title)} onArchiveSession={(id, archived) => void archiveSession(id, archived)} onToggleStickySession={(id, sticky) => void toggleStickySession(id, sticky)} onDeleteSession={(item) => setRemoveCandidate({ kind: "session", item })} onRemoveProject={(item) => setRemoveCandidate({ kind: "project", item })} onReorderProjects={(projectIds) => void reorderProjects(projectIds)} onToggleHideProject={toggleHideProject} onToggleFocusProject={toggleFocusProject} onToggleFocusMode={toggleFocusMode} />)}</SidebarContent>
            <SidebarFooter className="border-t p-2"><SidebarActions collapsed={leftCollapsed} teams={teams} settingsShortcut={hint("settings")} sidebarShortcut={hint("left")} helpShortcut={hint("shortcuts")} onTeams={openTeamSettings} onSettings={openHarnessSettings} onHelp={() => setShortcutsOpen(true)} onToggleSidebar={() => { const value = !leftCollapsed; setLeftCollapsed(value); localStorage.setItem(storage.leftCollapsed, String(value)); }} updateAvailable={Boolean(updates.available)} updateVersion={updates.available?.version} checkingUpdate={updates.checking} onUpdate={() => { if (updates.available) { updates.openDialog(); return; } void updates.checkNow().then((result) => { if (result.status === "current") toast.success("BentoBox is up to date."); else if (result.status === "error") toast.error(`Update check failed: ${result.message}`); }); }} /></SidebarFooter>
          </Sidebar>
          {!leftCollapsed && <div role="separator" aria-label="Resize project sidebar" aria-orientation="vertical" aria-valuenow={Math.round(widths.left / windowWidth * 100)} aria-valuemin={Math.round(geometry.left.min / windowWidth * 100)} aria-valuemax={Math.round(geometry.left.max / windowWidth * 100)} tabIndex={0} className="relative z-20 w-1 shrink-0 cursor-col-resize touch-none select-none before:absolute before:inset-y-0 before:-inset-x-1.5 before:content-[''] hover:bg-ring focus-visible:bg-ring" onDoubleClick={() => { localStorage.removeItem(storage.left); setLeftFraction(null); }} onKeyDown={(event) => resizeKey(event, "left", leftFraction)} onPointerDown={(event) => beginResize(event, "left")} />}
          <RoutingContext.Provider value={{ teams, catalogs: modelCatalogs, error: routeError, ensureCatalog: (id) => { void fetchCatalog(id); }, onSelectTeam: (id) => void handleSelectTeam(id) }}>
          <main data-region="content" hidden={rightFullWidth} className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
            {view.kind !== "settings" && <CenterTabStrip state={draft ? { ...centerTabs, activeId: null } : centerTabs} info={centerTabInfo} dirty={dirtyFiles} onSelect={selectCenterTab} onClose={closeCenterTab} onCloseOthers={(tab) => closeCenterBatch({ type: "close-others", id: tab.id })} onCloseRight={(tab) => closeCenterBatch({ type: "close-right", id: tab.id })} onCloseAll={() => closeCenterBatch({ type: "close-all" })} onMove={(from, to) => dispatchTabs({ type: "move", from, to })} onDropFromRight={({ tabId, path }, toIndex) => { if (!activeProject) return; const tab = fileTab(activeProject.rootPath, path); const existingIndex = centerTabsRef.current.tabs.findIndex((t) => t.id === tab.id); openFileTab(activeProject.rootPath, path); if (toIndex !== undefined) { const from = existingIndex >= 0 ? existingIndex : centerTabsRef.current.tabs.length; if (from !== toIndex) dispatchTabs({ type: "move", from, to: toIndex }); } window.dispatchEvent(new CustomEvent("bentobox-close-right-tab", { detail: tabId })); }} projects={projects} creatingSession={creatingSession} draft={draft ? { projectName: draft.project.name, onClose: () => { discardDraft(); const last = centerTabsRef.current.tabs[centerTabsRef.current.tabs.length - 1]; if (last) selectCenterTab(last); } } : null} onNewSession={(projectId) => { const project = projects.find((item) => item.id === projectId); if (project) { setView({ kind: "main" }); createNewSession(project); } }} />}
            {view.kind === "settings" ? <SettingsView hasPreviousSession={activeSession !== null} onClose={closeSettings} onHarnessesChanged={() => { catalogGeneration.current++; setHarnessesAttempt((attempt) => attempt + 1); setModelCatalogs({}); }} />
              : initialLoadError ? <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-sm"><p>{initialLoadError}</p><Button variant="outline" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Retry</Button></div>
              : !loading && projects.length === 0 && activeSessionId === null ? <Onboarding harnesses={detectedHarnesses} loading={harnessesLoading} harnessesError={harnessesError} onRetryHarnesses={() => setHarnessesAttempt((attempt) => attempt + 1)} adding={addingProject} error={error} onAddProject={() => void addProject()} onSettings={openHarnessSettings} />
              : view.kind === "worktree-diff" && activeSessionId === view.sessionId ? <WorktreeDiffView repoPath={view.repoPath} sessionId={view.sessionId} taskId={view.taskId} baseBranch={view.baseBranch} onBack={() => { focusWorktreeOnReturn.current = true; setView({ kind: "main" }); }} />
              : view.kind === "agent" && activeSession && activePlan && activeTask ? <div className="relative flex min-h-0 flex-1"><AgentDetailView session={activeSession} plan={activePlan} task={activeTask} events={events} eventsError={eventsError} eventsTruncated={eventsTruncated} onBack={() => setView({ kind: "main" })} /><Button type="button" variant="ghost" size="icon" className="absolute right-4 top-2 size-7" aria-label={agentRightCollapsed ? "Show agent inspector" : "Hide agent inspector"} aria-expanded={!agentRightCollapsed} onClick={() => setAgentRightCollapsed((collapsed) => !collapsed)}><PanelRight className="size-4" /></Button></div>
              : <div className={fileActive ? "hidden" : "contents"}>
                <TopBar session={activeSession} plan={activePlan} project={activeProject} harnesses={detectedHarnesses} teams={teams} collapsed={effectiveRightCollapsed} shortcutHint={hint("right")} onToggle={() => { const next = !rightCollapsed; setRightCollapsed(next); localStorage.setItem(storage.rightCollapsed, String(next)); }} onNotice={setNotice} onUpdateClick={updates.available ? updates.openDialog : undefined} refreshToken={worktreeRefreshToken} onViewDiff={(taskId, baseBranch) => { if (activeSession && baseBranch) setView({ kind: "worktree-diff", sessionId: activeSession.id, repoPath: activeProject?.rootPath ?? activeSession.workspacePath, taskId, baseBranch }); }} />
                {notice && <div role="status" className="flex items-center justify-between border-b bg-muted/60 px-4 py-1.5 text-xs text-foreground"><span>{notice}</span><button type="button" aria-label="Dismiss notice" onClick={() => setNotice(null)} className="ml-2 text-muted-foreground hover:text-foreground">✕</button></div>}
                <Chat projectPath={activeProject?.rootPath} draft={draft !== null} draftSelection={draftSelection} shortcutHint={hint("shortcuts")} projectId={activeProject?.id} attachments={attachments} onBeginAttach={beginAttachment} onDetachAttachment={(path) => setConversation((current) => ({ ...current, attachments: current.attachments.filter((item) => item !== path) }))} openPickerSignal={openPickerSignal} onPickerSignalHandled={() => setOpenPickerSignal(0)} session={activeSession} plan={activePlan} planLoading={activeSessionId !== null && planLoadingSessionId === activeSessionId} events={events} eventsError={eventsError} eventsTruncated={eventsTruncated} scrollRef={chatScrollRef} nonGit={activeProject?.isGit === false} busy={activeSessionId !== null && (submitting.has(activeSessionId) || approvingSessionId === activeSessionId)} stoppingTaskId={stoppingTaskId} onStop={(taskId) => void stopChatTask(taskId)} onStopAgents={(ids) => void stopChatTasks(ids)} onApprove={(revision) => void approveCurrentPlan(revision)} onDismiss={() => void dismissCurrentPlan()} onPlanChange={setPlan} handoffSessions={sessions.filter((item) => item.id !== activeSessionId).map(({ id, title }) => ({ id, title }))} onSubmitHandoff={submitHandoff} onForked={handleForked} onOpenAgent={(taskId) => { setAgentRightCollapsed(false); setView({ kind: "agent", taskId }); }} prompt={prompt} onPromptChange={setPrompt} onToggleWorktree={toggleWorktree} onToggleConcise={toggleConcise} onCreateSession={() => { const project = activeProject ?? projects[0]; if (project) createNewSession(project); }} error={error} loading={loading} harnesses={detectedHarnesses} selectedHarness={selectedHarness} pickerCatalogs={modelCatalogs} onSelectPicker={handlePickerSelection} onProbePicker={(id, refresh) => void fetchCatalog(id, refresh)} onPickerSettings={openPickerSettings} modelCatalog={selectedHarness ? modelCatalogs[selectedHarness] : undefined} onSend={() => void handleSend()} permissionsInFlight={permissionsInFlight} onPermission={(taskId, requestId, decision) => void respondToPermission(taskId, requestId, decision)} onMode={(taskId, modeId) => { if (activeSession) { const sessionId = activeSession.id; void runnerSetMode(sessionId, taskId, modeId).catch((reason) => { if (activeSessionIdRef.current === sessionId) setError(`Could not change mode: ${String(reason)}`); }); } }} onCompact={(taskId) => { if (activeSession) { const sessionId = activeSession.id; void runnerSend(sessionId, taskId, "/compact").catch((reason) => { if (activeSessionIdRef.current === sessionId) setError(`Could not compact the context: ${String(reason)}`); }); } }} />
              </div>}
            {centerTabs.tabs.map((tab) => tab.type === "file" ? <div key={tab.id} hidden={!fileActive || centerTabs.activeId !== tab.id} className={fileActive && centerTabs.activeId === tab.id ? "flex min-h-0 flex-1 flex-col" : undefined}><FileEditorTab root={tab.root} path={tab.path} diffRequest={diffRequests[tab.id]} onDirtyChange={(dirty) => setDirtyFiles((value) => value.has(tab.id) === dirty ? value : (() => { const copy = new Set(value); if (dirty) copy.add(tab.id); else copy.delete(tab.id); return copy; })())} /></div> : null)}
          </main>
          </RoutingContext.Provider>
          {view.kind !== "settings" && view.kind !== "worktree-diff" && !effectiveRightCollapsed && <><div role="separator" hidden={rightFullWidth} aria-label="Resize contextual panel" aria-orientation="vertical" aria-valuenow={Math.round(widths.right / windowWidth * 100)} aria-valuemin={Math.round(geometry.right.min / windowWidth * 100)} aria-valuemax={Math.round(geometry.right.max / windowWidth * 100)} tabIndex={0} className="relative z-20 w-1 shrink-0 cursor-col-resize touch-none select-none before:absolute before:inset-y-0 before:-inset-x-1.5 before:content-[''] hover:bg-ring focus-visible:bg-ring" onDoubleClick={() => { localStorage.removeItem(storage.right); if (rightWidthProject !== null) saveProjectPanelWidth(rightWidthProject, null); setRightFraction(null); }} onKeyDown={(event) => resizeKey(event, "right", rightFraction)} onPointerDown={(event) => beginResize(event, "right")} />
          {view.kind === "agent" && <div data-region="right" className="h-full min-h-0 shrink-0 overflow-hidden w-(--right-width)" style={{ "--right-width": regionWidthCss("right", rightFraction) } as React.CSSProperties}>{loading || events === null && !eventsError ? <div aria-busy="true" aria-label="Loading agent panel" className="space-y-4 p-4"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-20 w-full" /><Skeleton className="h-4 w-4/5" /><Skeleton className="h-4 w-3/5" /></div> : activeSession && activePlan && activeTask ? <AgentRightPanel session={activeSession} plan={activePlan} task={activeTask} events={events} eventsError={eventsError} eventsTruncated={eventsTruncated} /> : null}</div>}</>}
          <div hidden={view.kind !== "main" || rightCollapsed} data-region={view.kind === "main" && !rightCollapsed ? "right" : undefined} className={rightFullWidth ? "h-full min-h-0 min-w-0 flex-1 overflow-hidden" : "h-full min-h-0 shrink-0 overflow-hidden w-(--right-width)"} style={{ "--right-width": regionWidthCss("right", rightFraction) } as React.CSSProperties}><RightPanel visible={view.kind === "main" && !rightCollapsed} expanded={rightFullWidth} onToggleExpanded={() => setRightExpanded((value) => !value)} onOpenFile={(path, root) => { if (activeProject) openFileTab(root ?? activeProject.rootPath, path); }} onMoveCenterFileToRight={(tabId) => { const target = centerTabsRef.current.tabs.find((t) => t.id === tabId); return target ? closeCenterTab(target) : false; }} projectSessionIds={activeProject ? tree[activeProject.id]?.map((session) => session.id) : undefined} events={events} turnRunning={activeSessionId !== null && (submitting.has(activeSessionId) || primaryTasks(activePlan).some((task) => task.status === "running"))} projectPath={activeProject?.rootPath} workspacePath={activeSession?.workspacePath} projectName={activeProject?.name} projectId={activeProject?.id} sessionId={activeSessionId} onReveal={() => { setRightCollapsed(false); localStorage.setItem(storage.rightCollapsed, "false"); setView({ kind: "main" }); }} promptDisabled={promptDisabled} onUseAsPrompt={(text) => { setConversation((current) => ({ ...current, prompt: current.prompt ? `${current.prompt}\n\n${text}` : text })); setView({ kind: "main" }); requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-feature="PROMPT-EDITOR"] .cm-content')?.focus()); }} onStartSession={activeProject ? (title, p) => createSessionWithPrompt(activeProject, title, p) : undefined} onBranchCheckout={() => { window.dispatchEvent(new Event("bentobox-branch-changed")); }} onPrMerged={(pr) => { void (async () => { try { const archivedIds = await handleGitHubPrMerged(pr, activeProject?.rootPath); if (Array.isArray(archivedIds) && archivedIds.length > 0) { for (const id of archivedIds) closeCenterTab(sessionTab(id)); await reloadProjects(); } } catch {} })(); }} /></div>
        </SidebarProvider>
        <StatusBar />
        {worktreeBaseDialog}
        <Toaster />
        <UpdateDialog update={updates.available} open={updates.dialogOpen} installing={updates.installing} progress={updates.progress} error={updates.installError} onInstall={() => void updates.install()} onLater={updates.later} onSkip={updates.skip} />
        <AlertDialog open={stopCandidate !== null} onOpenChange={(open) => { if (!open && !stoppingRef.current) setStopCandidate(null); }}>
          <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{stopCandidate && stopCandidate.taskIds.length > 1 ? `Stop ${stopCandidate.taskIds.length} agents?` : "Stop this agent?"}</AlertDialogTitle><AlertDialogDescription>{stopCandidate && stopCandidate.taskIds.length > 1 ? "The current runs will stop. Completed work remains saved." : "The current run will stop. Completed work remains saved."}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={stoppingTaskId !== null}>Cancel</AlertDialogCancel><Button variant="destructive" disabled={stoppingTaskId !== null} onClick={() => void confirmStopChatTask()}>{stopCandidate && stopCandidate.taskIds.length > 1 ? "Stop agents" : "Stop agent"}</Button></AlertDialogFooter></AlertDialogContent>
        </AlertDialog>
        <AlertDialog open={removeCandidate !== null} onOpenChange={(open) => { if (!open && !removing) setRemoveCandidate(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{removeCandidate?.kind === "session" ? `Delete session '${removeCandidate.item.title}'?` : `Remove project '${removeCandidate?.item.name}'?`}</AlertDialogTitle><AlertDialogDescription>{removeCandidate?.kind === "session" ? "This permanently deletes the session and its events." : "The project will be removed from BentoBox. Files on disk will not be deleted."}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={removing}>Cancel</AlertDialogCancel><Button variant="destructive" disabled={removing} onClick={() => void confirmRemove()}>{removeCandidate?.kind === "session" ? "Delete" : "Remove"}</Button></AlertDialogFooter></AlertDialogContent></AlertDialog>
        <CommandPalette
          open={paletteOpen}
          initialView={paletteInitialView}
          onOpenChange={(open) => { setPaletteOpen(open); if (!open) setPaletteInitialView({ kind: "root" }); }}
          projects={projects}
          activeProjectId={activeProject?.id ?? null}
          sessions={projects.flatMap((project) =>
            (tree[project.id] ?? []).map((summary) => {
              const full = sessions.find((s) => s.id === summary.id);
              return {
                id: summary.id,
                projectId: project.id,
                projectName: project.name,
                title: summary.title,
                state: summary.state,
                phase: summary.phase,
                lastActivityAt: summary.lastActivityAt,
                harness: full?.harness ?? null,
                model: full?.model ?? null,
                workspacePath: full?.workspacePath,
                archived: Boolean((summary as { archived?: boolean }).archived),
              };
            })
          )}
          harnesses={detectedHarnesses.map((h) => ({ id: h.capabilities.harness_id, name: h.capabilities.display_name, runnable: h.runnable }))}
          onAddProject={() => void addProject()}
          onCreateSession={(project, harnessId) => {
            const target = projects.find((p) => p.id === project.id);
            if (!target) return;
            createNewSession(target);
            if (harnessId && draftRef.current?.project.id === target.id) {
              const selection = { harness: harnessId, model: null, effort: null, effortExplicit: false };
              draftRef.current.selection = selection;
              setDraftSelection(selection);
            }
          }}
          onCreateSessionWithPrompt={(project, promptText) => {
            const target = projects.find((p) => p.id === project.id);
            if (target) void createSessionWithPrompt(target, promptText.slice(0, 48) || "New session", promptText);
          }}
          onOpenInNewTab={(sessionId, projectId) => {
            discardDraft();
            setExpanded((value) => ({ ...value, [projectId]: true }));
            setActiveSessionId(sessionId);
            dispatchTabs({ type: "open", tab: sessionTab(sessionId) });
            setView({ kind: "main" });
          }}
          onArchiveSession={(sessionId, archived) => void archiveSession(sessionId, archived)}
          actions={[
            { label: "Add project", group: "Project", description: "Pick a local folder to add as a project.", run: () => void addProject() },
            ...(projects.length ? [{ label: "New session", group: "Session", description: "Start a new session in the active project.", run: () => { const project = activeProject ?? projects[0]; if (project) createNewSession(project); } }] : []),
            ...(activeProject ? [
              { label: "Git: Open Git Tab", group: "Git", description: "Open the Git changes panel.", run: () => window.dispatchEvent(new CustomEvent("bentobox-open-git", { detail: { view: "changes" } })) },
              { label: "Git: Open Git Tree", group: "Git", description: "Open the Git branch tree.", run: () => window.dispatchEvent(new CustomEvent("bentobox-open-git", { detail: { view: "tree" } })) },
              { label: "Git: Stage All", group: "Git", description: "Stage all working tree changes.", run: () => void gitStageAll(activeProject.rootPath).then(() => window.dispatchEvent(new Event("bentobox-branch-changed"))) },
              { label: "Git: Fetch", group: "Git", description: "Fetch updates from remote.", run: () => void gitFetch(activeProject.rootPath).then(() => window.dispatchEvent(new Event("bentobox-branch-changed"))) },
              { label: "Git: Pull", group: "Git", description: "Pull changes from remote.", run: () => void gitPull(activeProject.rootPath, false).then(() => window.dispatchEvent(new Event("bentobox-branch-changed"))) },
              { label: "Git: Push", group: "Git", description: "Push local commits to remote.", run: () => void gitPush(activeProject.rootPath, false).then(() => window.dispatchEvent(new Event("bentobox-branch-changed"))) },
            ] : []),
            { label: "Toggle left sidebar", group: "App", description: "Show or hide the project sidebar.", run: () => { const next = !leftCollapsed; setLeftCollapsed(next); localStorage.setItem(storage.leftCollapsed, String(next)); } },
            { label: "Toggle right panel", group: "App", description: "Show or hide the contextual right panel.", run: () => { const next = !rightCollapsed; setRightCollapsed(next); localStorage.setItem(storage.rightCollapsed, String(next)); } },
            { label: "Open settings", group: "App", description: "Open BentoBox settings.", run: openHarnessSettings },
            { label: "Keyboard shortcuts", group: "App", description: "View all keyboard shortcuts.", run: () => setShortcutsOpen(true) },
          ]}
          onSelect={(result) => {
            discardDraft();
            if (result.projectId !== null) {
              setExpanded((value) => ({ ...value, [result.projectId!]: true }));
              setLeftCollapsed(false);
              localStorage.setItem(storage.leftCollapsed, "false");
            }
            if (result.sessionId !== null) setActiveSessionId(result.sessionId);
            setView({ kind: "main" });
          }}
        />
        <Dialog.Root open={shortcutsOpen} onOpenChange={setShortcutsOpen}><Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" /><Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background p-6 shadow-lg"><Dialog.Title className="text-lg font-semibold">Keyboard shortcuts</Dialog.Title><Dialog.Description className="sr-only">BentoBox keyboard shortcuts</Dialog.Description><ul className="my-4 space-y-2 text-sm">{shortcutRows.map(([label, key]) => <li key={label} className="flex justify-between"><span>{label}</span><kbd>{key}</kbd></li>)}<li className="flex justify-between"><span>Send message</span><kbd>Enter</kbd></li><li className="flex justify-between"><span>New line</span><kbd>Shift+Enter</kbd></li></ul><Dialog.Close asChild><Button variant="outline" aria-label="Close shortcuts">Close</Button></Dialog.Close></Dialog.Content></Dialog.Portal></Dialog.Root>
      </div>
    </TooltipProvider>
  );
}

function persistWidth(region: "left" | "right", fraction: number) {
  const bounds = geometry[region];
  const value = Math.max(bounds.min / window.innerWidth, Math.min(bounds.max / window.innerWidth, fraction));
  localStorage.setItem(storage[region], String(value));
  if (region === "right" && rightWidthProject !== null) saveProjectPanelWidth(rightWidthProject, value);
  window.dispatchEvent(widthChanged);
}
function resizeKey(event: React.KeyboardEvent, region: "left" | "right", fraction: number | null) {
  const next = resizedFraction(region, event.key, event.shiftKey, window.innerWidth, fraction);
  if (next === null) return;
  event.preventDefault();
  persistWidth(region, next);
}
function beginResize(event: React.PointerEvent, region: "left" | "right") {
  event.preventDefault();
  const handle = event.currentTarget as HTMLElement;
  try { handle.setPointerCapture(event.pointerId); } catch { /* Window listeners below still track the drag. */ }
  document.body.style.userSelect = "none";
  const startX = event.clientX;
  const fraction = readFraction(storage[region]);
  const start = regionWidths(window.innerWidth, { leftFraction: fraction, rightFraction: fraction, rightCollapsed: false })[region] / window.innerWidth;
  const factor = region === "left" ? 1 : -1;
  const move = (moveEvent: PointerEvent) => persistWidth(region, start + (moveEvent.clientX - startX) * factor / window.innerWidth);
  const end = () => { document.body.style.userSelect = ""; window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end); window.dispatchEvent(new Event("resize")); };
  window.addEventListener("pointermove", move); window.addEventListener("pointerup", end); window.addEventListener("pointercancel", end);
}

/** @adr ADR-0016.D2 */
/** @adr ADR-0038.D2 */
export function TopBar({
  session,
  plan,
  project,
  collapsed,
  onToggle,
  onNotice,
  harnesses,
  shortcutHint = formatShortcut(defaultShortcuts(isMacPlatform()).right, isMacPlatform()),
  teams,
  refreshToken,
  onViewDiff,
  onUpdateClick,
}: {
  session: Session | null;
  plan: Plan | null;
  project?: Project;
  collapsed: boolean;
  onToggle: () => void;
  onNotice?: (message: string) => void;
  harnesses?: DetectedHarness[];
  shortcutHint?: string;
  teams?: Team[];
  refreshToken?: number;
  onViewDiff?: (taskId: string, baseBranch: string) => void;
  onUpdateClick?: () => void;
}) {
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
        <span className="max-w-[30%] shrink-0 truncate text-muted-foreground">{project?.name ?? "Projects"}</span>
        {session && (
          <>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate" title={session.title}>{session.title}</span>
          </>
        )}
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        {onUpdateClick && <Button variant="outline" size="sm" onClick={onUpdateClick}>Update available</Button>}
        {/* Top-bar worktree popover (WT-2) */}
        <WorktreePopover
          sessionId={session?.id}
          repoPath={project?.rootPath ?? session?.workspacePath}
          worktreeEnabled={session?.optInWorktree}
          tasks={plan?.tasks}
          refreshToken={refreshToken}
          onViewDiff={onViewDiff}
          isOpen={worktreeOpen}
          onToggle={() => {
            const next = !worktreeOpen;
            setWorktreeOpen(next);
            if (next) setSettingsOpen(false);
          }}
          onClose={() => setWorktreeOpen(false)}
          onNotice={onNotice}
        />

        {/* Project default settings popover (WT-7) */}
        {project && (
          <ProjectSettingsPopover
            projectId={project.id}
            harnesses={harnesses}
            availableTeams={teams}
            isOpen={settingsOpen}
            onToggle={() => {
              const next = !settingsOpen;
              setSettingsOpen(next);
              if (next) setWorktreeOpen(false);
            }}
            onClose={() => setSettingsOpen(false)}
          />
        )}


        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Toggle right panel ${shortcutHint}`}
              aria-pressed={!collapsed}
              onClick={onToggle}
            >
              <PanelRight />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Toggle right panel {shortcutHint}</TooltipContent>
        </Tooltip>
      </div>
    </header>
  );
}


