import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Dialog } from "radix-ui";
import {
  Archive,
  ArrowLeft,
  ChevronRight,
  Folder,
  FolderPlus,
  MessageSquare,
  Plus,
  Search,
  Sparkles,
  Terminal,
} from "lucide-react";
import { Input } from "../../components/ui/input";
import { formatShortcut, isMacPlatform } from "../../components/layout/keyboard";

export interface SearchResult {
  kind: "project" | "session" | "message";
  sessionId: number | null;
  projectId: number | null;
  text: string;
  projectName: string | null;
}

export interface PaletteAction {
  label: string;
  run: () => void;
  group?: string;
  description?: string;
  shortcut?: string;
}

export interface PaletteProject {
  id: number;
  name: string;
  rootPath: string;
  isGit: boolean;
}

export interface PaletteSessionSummary {
  id: number;
  projectId: number;
  projectName: string;
  title: string;
  state: string;
  phase?: string | null;
  lastActivityAt?: string;
  harness?: string | null;
  model?: string | null;
  workspacePath?: string;
  archived?: boolean;
}

export interface PaletteHarness {
  id: string;
  name: string;
  runnable: boolean;
}

export type PaletteView =
  | { kind: "root" }
  | { kind: "add-project" }
  | { kind: "new-session"; step: "project" | "harness"; project?: PaletteProject }
  | { kind: "find-session" }
  | { kind: "item-actions"; item: PaletteEntry };

type SessionFilter = "all" | "running" | "needs_input" | "archived";

type PaletteEntry =
  | { kind: "search"; id: string; result: SearchResult; session?: PaletteSessionSummary; project?: PaletteProject }
  | { kind: "session"; id: string; session: PaletteSessionSummary }
  | { kind: "project"; id: string; project: PaletteProject; sessionCount: number }
  | { kind: "action"; id: string; action: PaletteAction }
  | { kind: "flow"; id: string; label: string; description: string; shortcut?: string; icon: "add-project" | "new-session" | "find-session"; open: () => void }
  | { kind: "prompt-fallback"; id: string; promptText: string; project: PaletteProject };

const SESSION_FILTERS: { id: SessionFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "running", label: "Running" },
  { id: "needs_input", label: "Needs input" },
  { id: "archived", label: "Archived" },
];

function Highlight({ text, query }: { text: string; query: string }) {
  const clean = query.replace(/^[>@#]\s*/, "").trim();
  const terms = clean.split(/\s+/).filter(Boolean).map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!terms.length) return <>{text}</>;
  const pattern = new RegExp(`(${terms.join("|")})`, "giu");
  return <>{text.split(pattern).map((part, index) => (index % 2 ? <mark key={index} className="rounded bg-amber-300/30 px-0.5 text-foreground">{part}</mark> : part))}</>;
}

function modEvent(event: Pick<KeyboardEvent, "metaKey" | "ctrlKey">, mac: boolean): boolean {
  return mac ? event.metaKey : event.ctrlKey;
}

function sessionStatusLabel(state: string, archived?: boolean): string {
  if (archived) return "Archived";
  if (state === "running" || state === "active") return "Running";
  if (state === "waiting" || state === "needs_input" || state === "permission") return "Needs input";
  return state || "Idle";
}

function matchesSessionFilter(session: PaletteSessionSummary, filter: SessionFilter): boolean {
  if (filter === "all") return !session.archived;
  if (filter === "archived") return Boolean(session.archived);
  if (filter === "running") return !session.archived && (session.state === "running" || session.state === "active");
  if (filter === "needs_input") return !session.archived && (session.state === "waiting" || session.state === "needs_input" || session.state === "permission");
  return true;
}

/** @adr ADR-0037.D5 ADR-0082.D1 ADR-0082.D2 ADR-0082.D3 */
export function CommandPalette({
  open,
  onOpenChange,
  onSelect,
  actions = [],
  projects = [],
  sessions = [],
  harnesses = [],
  activeProjectId = null,
  onAddProject,
  onCreateSession,
  onCreateSessionWithPrompt,
  onOpenInNewTab,
  onArchiveSession,
  initialView,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (result: SearchResult) => void;
  actions?: PaletteAction[];
  projects?: PaletteProject[];
  sessions?: PaletteSessionSummary[];
  harnesses?: PaletteHarness[];
  activeProjectId?: number | null;
  onAddProject?: () => void;
  onCreateSession?: (project: PaletteProject, harnessId?: string) => void;
  onCreateSessionWithPrompt?: (project: PaletteProject, promptText: string) => void;
  onOpenInNewTab?: (sessionId: number, projectId: number) => void;
  onArchiveSession?: (sessionId: number, archived: boolean) => void;
  initialView?: PaletteView;
}) {
  const mac = isMacPlatform();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stack, setStack] = useState<PaletteView[]>([initialView ?? { kind: "root" }]);
  const [sessionFilter, setSessionFilter] = useState<SessionFilter>("all");
  const prevOpenRef = useRef(false);

  const currentView = stack[stack.length - 1] ?? { kind: "root" };
  const sessionById = useMemo(() => new Map(sessions.map((item) => [item.id, item])), [sessions]);
  const projectById = useMemo(() => new Map(projects.map((item) => [item.id, item])), [projects]);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!open) {
      setQuery("");
      setStack([{ kind: "root" }]);
      setSessionFilter("all");
      setActive(0);
      return;
    }
    if (justOpened && initialView) {
      setQuery("");
      setStack([initialView]);
      setSessionFilter("all");
      setActive(0);
      if (initialView.kind !== "root" && initialView.kind !== "find-session") return;
    }
    if (currentView.kind !== "root" && currentView.kind !== "find-session") return;
    let cancelled = false;
    const rawQuery = query.trim();
    const searchQuery = rawQuery.replace(/^[>@#]\s*/, "");
    if (rawQuery.startsWith(">")) {
      setResults([]);
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    setResults([]);
    const timer = setTimeout(() => {
      void invoke<SearchResult[]>("session_search", { query: searchQuery })
        .then((items) => {
          if (!cancelled) {
            setResults(items);
            setActive(0);
            setError(null);
          }
        })
        .catch((reason) => {
          if (!cancelled) setError(String(reason));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 100);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, currentView.kind]);

  function pushView(view: PaletteView) {
    setStack((prev) => [...prev, view]);
    setQuery("");
    setActive(0);
  }

  function popView() {
    setStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
    setQuery("");
    setActive(0);
  }

  const trimmed = query.trim();
  const scopePrefix = trimmed.startsWith(">") ? ">" : trimmed.startsWith("@") ? "@" : trimmed.startsWith("#") ? "#" : null;
  const normalized = trimmed.replace(/^[>@#]\s*/, "").toLocaleLowerCase();

  const items: PaletteEntry[] = useMemo(() => {
    if (currentView.kind === "add-project") {
      const list: PaletteEntry[] = [
        {
          kind: "action",
          id: "flow-pick-folder",
          action: {
            label: "Choose local folder…",
            group: "Add project",
            description: "Open native folder picker and add repository or directory to BentoBox.",
            run: () => onAddProject?.(),
          },
        },
      ];
      return list.filter((entry) => entry.kind === "action" && entry.action.label.toLocaleLowerCase().includes(normalized));
    }

    if (currentView.kind === "new-session") {
      if (currentView.step === "project") {
        const sorted = [...projects].sort((a, b) => (a.id === activeProjectId ? -1 : b.id === activeProjectId ? 1 : 0));
        return sorted
          .filter((p) => !normalized || p.name.toLocaleLowerCase().includes(normalized) || p.rootPath.toLocaleLowerCase().includes(normalized))
          .map((project) => ({
            kind: "project" as const,
            id: `new-sess-proj-${project.id}`,
            project,
            sessionCount: sessions.filter((s) => s.projectId === project.id && !s.archived).length,
          }));
      }
      const project = currentView.project;
      const runnableHarnesses = harnesses.filter((h) => h.runnable);
      const list: PaletteEntry[] = [
        {
          kind: "action",
          id: "harness-default",
          action: {
            label: "Start with project default",
            group: "Agent",
            description: `Create a new session in ${project?.name ?? "project"} using project defaults.`,
            run: () => { if (project) onCreateSession?.(project); },
          },
        },
        ...runnableHarnesses.map((h) => ({
          kind: "action" as const,
          id: `harness-${h.id}`,
          action: {
            label: `Start with ${h.name}`,
            group: "Agent",
            description: `Create a new session in ${project?.name ?? "project"} using ${h.name}.`,
            run: () => { if (project) onCreateSession?.(project, h.id); },
          },
        })),
      ];
      return list.filter((entry) => entry.kind === "action" && entry.action.label.toLocaleLowerCase().includes(normalized));
    }

    if (currentView.kind === "find-session") {
      return sessions
        .filter((s) => matchesSessionFilter(s, sessionFilter))
        .filter((s) => !normalized || s.title.toLocaleLowerCase().includes(normalized) || s.projectName.toLocaleLowerCase().includes(normalized))
        .map((session) => ({ kind: "session" as const, id: `find-sess-${session.id}`, session }));
    }

    if (currentView.kind === "item-actions") {
      const target = currentView.item;
      const sessionId = target.kind === "session" ? target.session.id : target.kind === "search" ? target.result.sessionId : null;
      const projectId = target.kind === "session" ? target.session.projectId : target.kind === "search" ? target.result.projectId : target.kind === "project" ? target.project.id : null;
      const sessionObj = sessionId !== null ? sessionById.get(sessionId) : undefined;
      const itemActions: PaletteEntry[] = [];
      if (sessionId !== null && projectId !== null) {
        itemActions.push({
          kind: "action",
          id: "item-open",
          action: {
            label: "Open session",
            shortcut: "↵",
            description: "Switch to this session in the main workspace.",
            run: () => onSelect({ kind: "session", sessionId, projectId, text: sessionObj?.title ?? "", projectName: sessionObj?.projectName ?? null }),
          },
        });
        if (onOpenInNewTab) {
          itemActions.push({
            kind: "action",
            id: "item-new-tab",
            action: {
              label: "Open in new tab",
              shortcut: formatShortcut(`${mac ? "Meta" : "Ctrl"}+Enter`, mac),
              description: "Open session in a new center tab.",
              run: () => onOpenInNewTab(sessionId, projectId),
            },
          });
        }
        if (onArchiveSession) {
          const archived = Boolean(sessionObj?.archived);
          itemActions.push({
            kind: "action",
            id: "item-archive",
            action: {
              label: archived ? "Unarchive session" : "Archive session",
              description: archived ? "Restore session to the active project tree." : "Move session out of the active project tree.",
              run: () => onArchiveSession(sessionId, !archived),
            },
          });
        }
      }
      return itemActions.filter((entry) => entry.kind === "action" && entry.action.label.toLocaleLowerCase().includes(normalized));
    }

    // Root view
    const entries: PaletteEntry[] = [];

    if (scopePrefix !== ">") {
      const filteredResults = results.filter((r) => {
        if (scopePrefix === "@") return r.kind === "project";
        if (scopePrefix === "#") return r.kind === "message";
        return true;
      });
      for (let i = 0; i < filteredResults.length; i += 1) {
        const result = filteredResults[i]!;
        entries.push({
          kind: "search",
          id: `search-${result.kind}-${result.sessionId}-${result.projectId}-${i}`,
          result,
          session: result.sessionId !== null ? sessionById.get(result.sessionId) : undefined,
          project: result.projectId !== null ? projectById.get(result.projectId) : undefined,
        });
      }

      if (scopePrefix === "@") {
        for (const project of projects) {
          if (!normalized || project.name.toLocaleLowerCase().includes(normalized)) {
            if (!entries.some((e) => e.kind === "search" && e.result.kind === "project" && e.result.projectId === project.id)) {
              entries.push({
                kind: "project",
                id: `proj-${project.id}`,
                project,
                sessionCount: sessions.filter((s) => s.projectId === project.id && !s.archived).length,
              });
            }
          }
        }
      }
    }

    if (scopePrefix !== "@" && scopePrefix !== "#") {
      const flows: PaletteEntry[] = [];
      if (onAddProject) {
        flows.push({
          kind: "flow",
          id: "flow-add-project",
          label: "Add project…",
          description: "Browse a local folder to add as a BentoBox project.",
          icon: "add-project",
          open: () => pushView({ kind: "add-project" }),
        });
      }
      if (projects.length && onCreateSession) {
        flows.push({
          kind: "flow",
          id: "flow-new-session",
          label: "New session…",
          description: "Pick a project and agent to launch a new session.",
          shortcut: formatShortcut(`${mac ? "Meta" : "Ctrl"}+KeyN`, mac),
          icon: "new-session",
          open: () => pushView({ kind: "new-session", step: "project" }),
        });
      }
      if (sessions.length) {
        flows.push({
          kind: "flow",
          id: "flow-find-session",
          label: "Find session…",
          description: "Filter sessions by All, Running, Needs input, or Archived.",
          icon: "find-session",
          open: () => pushView({ kind: "find-session" }),
        });
      }

      for (const flow of flows) {
        if (flow.kind === "flow" && (!normalized || flow.label.toLocaleLowerCase().includes(normalized))) {
          entries.push(flow);
        }
      }

      const matchingActions = actions.filter((action) => action.label.toLocaleLowerCase().includes(normalized));
      for (const action of matchingActions) {
        entries.push({ kind: "action", id: `action-${action.label}`, action });
      }
    }

    if (!entries.length && normalized && onCreateSessionWithPrompt) {
      const targetProject = (activeProjectId !== null ? projectById.get(activeProjectId) : undefined) ?? projects[0];
      if (targetProject) {
        entries.push({
          kind: "prompt-fallback",
          id: "prompt-fallback",
          promptText: trimmed.replace(/^[>@#]\s*/, ""),
          project: targetProject,
        });
      }
    }

    return entries;
  }, [
    currentView,
    normalized,
    scopePrefix,
    results,
    actions,
    projects,
    sessions,
    harnesses,
    activeProjectId,
    sessionFilter,
    sessionById,
    projectById,
    mac,
    trimmed,
    onAddProject,
    onCreateSession,
    onCreateSessionWithPrompt,
    onOpenInNewTab,
    onArchiveSession,
    onSelect,
  ]);

  const activeItem = items[active] ?? items[0];

  function executeEntry(entry: PaletteEntry) {
    if (entry.kind === "flow") {
      entry.open();
      return;
    }
    if (entry.kind === "project") {
      if (currentView.kind === "new-session") {
        onOpenChange(false);
        onCreateSession?.(entry.project);
        return;
      }
      onOpenChange(false);
      onSelect({ kind: "project", projectId: entry.project.id, sessionId: null, text: entry.project.name, projectName: entry.project.name });
      return;
    }
    if (entry.kind === "session") {
      onOpenChange(false);
      onSelect({ kind: "session", sessionId: entry.session.id, projectId: entry.session.projectId, text: entry.session.title, projectName: entry.session.projectName });
      return;
    }
    if (entry.kind === "search") {
      onOpenChange(false);
      onSelect(entry.result);
      return;
    }
    if (entry.kind === "prompt-fallback") {
      onOpenChange(false);
      onCreateSessionWithPrompt?.(entry.project, entry.promptText);
      return;
    }
    onOpenChange(false);
    entry.action.run();
  }

  function openItemActions(entry: PaletteEntry | undefined) {
    if (!entry) return;
    const hasSessionOrProject = entry.kind === "session" || (entry.kind === "search" && entry.result.sessionId !== null);
    if (!hasSessionOrProject) return;
    pushView({ kind: "item-actions", item: entry });
  }

  const placeholder =
    currentView.kind === "new-session"
      ? currentView.step === "project"
        ? "Select project for new session…"
        : `Select agent for ${currentView.project?.name ?? "project"}…`
      : currentView.kind === "find-session"
        ? "Filter sessions by title or project…"
        : currentView.kind === "add-project"
          ? "Add project…"
          : currentView.kind === "item-actions"
            ? "Choose an action…"
            : "Search projects, sessions and messages (>, @, #)";

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px]" />
        <Dialog.Content
          className="fixed left-1/2 top-[15%] z-50 w-[calc(100%-2rem)] max-w-3xl -translate-x-1/2 overflow-hidden rounded-xl border bg-background shadow-2xl"
          onKeyDown={(event) => {
            if (modEvent(event.nativeEvent, mac) && event.key.toLowerCase() === "n" && projects.length && onCreateSession) {
              event.preventDefault();
              pushView({ kind: "new-session", step: "project" });
              return;
            }
            if (modEvent(event.nativeEvent, mac) && event.key.toLowerCase() === "k" && activeItem && currentView.kind !== "item-actions") {
              const canAct = activeItem.kind === "session" || (activeItem.kind === "search" && activeItem.result.sessionId !== null);
              if (canAct) {
                event.preventDefault();
                openItemActions(activeItem);
                return;
              }
            }
            if (modEvent(event.nativeEvent, mac) && event.key === "Enter" && activeItem && onOpenInNewTab) {
              const sessionId = activeItem.kind === "session" ? activeItem.session.id : activeItem.kind === "search" ? activeItem.result.sessionId : null;
              const projectId = activeItem.kind === "session" ? activeItem.session.projectId : activeItem.kind === "search" ? activeItem.result.projectId : null;
              if (sessionId !== null && projectId !== null) {
                event.preventDefault();
                onOpenChange(false);
                onOpenInNewTab(sessionId, projectId);
                return;
              }
            }
            if (event.key === "Tab" && currentView.kind === "find-session") {
              event.preventDefault();
              const idx = SESSION_FILTERS.findIndex((f) => f.id === sessionFilter);
              const next = SESSION_FILTERS[(idx + 1) % SESSION_FILTERS.length]!;
              setSessionFilter(next.id);
              setActive(0);
              return;
            }
            if (event.key === "Backspace" && !query && stack.length > 1) {
              event.preventDefault();
              popView();
              return;
            }
            if (event.key === "ArrowDown" && items.length) {
              event.preventDefault();
              setActive((index) => (index + 1) % items.length);
            } else if (event.key === "ArrowUp" && items.length) {
              event.preventDefault();
              setActive((index) => (index + items.length - 1) % items.length);
            } else if (
              event.key === "Enter" &&
              event.shiftKey &&
              !modEvent(event.nativeEvent, mac) &&
              currentView.kind === "new-session" &&
              currentView.step === "project" &&
              activeItem?.kind === "project" &&
              harnesses.some((h) => h.runnable)
            ) {
              event.preventDefault();
              pushView({ kind: "new-session", step: "harness", project: activeItem.project });
            } else if (
              currentView.kind === "new-session" &&
              currentView.step === "project" &&
              !query &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.altKey &&
              !event.shiftKey &&
              /^[1-9]$/.test(event.key)
            ) {
              const target = items[Number(event.key) - 1];
              if (target?.kind === "project") {
                event.preventDefault();
                onOpenChange(false);
                onCreateSession?.(target.project);
              }
            } else if (event.key === "Enter" && activeItem) {
              event.preventDefault();
              executeEntry(activeItem);
            }
          }}
        >
          <Dialog.Title className="sr-only">Search BentoBox</Dialog.Title>
          <Dialog.Description className="sr-only">Search projects, sessions, messages and actions</Dialog.Description>

          <div className="flex items-center gap-2 border-b px-3 py-2.5">
            {stack.length > 1 ? (
              <button
                type="button"
                aria-label="Back"
                onClick={popView}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
              </button>
            ) : (
              <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
            )}
            <Input
              autoFocus
              aria-label="Search BentoBox"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              placeholder={placeholder}
              className="h-8 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
            />
            {scopePrefix && (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                {scopePrefix === ">" ? "Commands" : scopePrefix === "@" ? "Projects" : "Messages"}
              </span>
            )}
          </div>

          {currentView.kind === "find-session" && (
            <div className="flex items-center gap-1 border-b bg-muted/30 px-3 py-1.5 text-xs">
              {SESSION_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setSessionFilter(f.id);
                    setActive(0);
                  }}
                  className={`rounded-md px-2 py-0.5 transition-colors ${sessionFilter === f.id ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {f.label}
                </button>
              ))}
              <span className="ml-auto text-[11px] text-muted-foreground">Tab to switch</span>
            </div>
          )}

          <div className="grid min-h-[260px] max-h-[380px] grid-cols-1 md:grid-cols-[1.15fr_0.85fr]">
            <div className="overflow-auto border-r p-2" aria-busy={loading}>
              {error && <p role="alert" className="p-2 text-xs text-destructive">{error}</p>}
              {!loading && !items.length && !error && (
                <p className="p-3 text-sm text-muted-foreground">No results found. Clear the search to see recent sessions.</p>
              )}
              {items.map((item, index) => {
                const isSelected = active === index;
                const label =
                  item.kind === "search"
                    ? item.result.text
                    : item.kind === "session"
                      ? item.session.title
                      : item.kind === "project"
                        ? item.project.name
                        : item.kind === "flow"
                          ? item.label
                          : item.kind === "prompt-fallback"
                            ? `Start session: "${item.promptText}"`
                            : item.action.label;
                const meta =
                  item.kind === "search"
                    ? `${item.result.kind}${item.result.projectName ? ` · ${item.result.projectName}` : ""}`
                    : item.kind === "session"
                      ? `${sessionStatusLabel(item.session.state, item.session.archived)} · ${item.session.projectName}`
                      : item.kind === "project"
                        ? `${item.sessionCount} sessions`
                        : item.kind === "flow"
                          ? item.shortcut ?? "flow"
                          : item.kind === "prompt-fallback"
                            ? item.project.name
                            : item.action.shortcut ?? "action";

                const projectShortcutIndex =
                  currentView.kind === "new-session" &&
                  currentView.step === "project" &&
                  !query &&
                  item.kind === "project" &&
                  index < 9
                    ? index + 1
                    : null;

                return (
                  <button
                    type="button"
                    key={item.id}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => executeEntry(item)}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors ${isSelected ? "bg-accent text-accent-foreground" : "hover:bg-accent/50"}`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {item.kind === "flow" && item.icon === "add-project" && <FolderPlus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                      {item.kind === "flow" && item.icon === "new-session" && <Plus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                      {item.kind === "flow" && item.icon === "find-session" && <MessageSquare className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                      {item.kind === "project" && <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                      {item.kind === "session" && (item.session.archived ? <Archive className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <Terminal className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />)}
                      {item.kind === "prompt-fallback" && <Sparkles className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                      <span className="truncate">
                        <Highlight text={label} query={query} />
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <span>{meta}</span>
                      {projectShortcutIndex !== null && (
                        <kbd className="rounded border bg-background px-1 font-mono text-[10px] leading-4 text-muted-foreground">
                          {projectShortcutIndex}
                        </kbd>
                      )}
                      {item.kind === "flow" && <ChevronRight className="h-3 w-3" />}
                    </span>
                  </button>
                );
              })}
            </div>

            <div role="region" aria-label="Preview" className="hidden flex-col justify-between bg-muted/20 p-4 text-sm md:flex">
              {activeItem ? (
                <PreviewPane item={activeItem} mac={mac} />
              ) : (
                <div className="text-xs text-muted-foreground">Select an item to preview details and available shortcuts.</div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/30 px-3 py-1.5 text-[11px] text-muted-foreground">
            <div className="flex items-center gap-3">
              <span><kbd className="rounded border bg-background px-1">↑↓</kbd> Navigate</span>
              <span><kbd className="rounded border bg-background px-1">↵</kbd> Open</span>
              {currentView.kind === "new-session" && currentView.step === "project" ? (
                <>
                  {!query && items.length > 0 && (
                    <span><kbd className="rounded border bg-background px-1">1–{Math.min(items.length, 9)}</kbd> Quick select</span>
                  )}
                  {harnesses.some((h) => h.runnable) && (
                    <span><kbd className="rounded border bg-background px-1">⇧↵</kbd> Pick agent</span>
                  )}
                </>
              ) : (
                <>
                  <span><kbd className="rounded border bg-background px-1">{formatShortcut(`${mac ? "Meta" : "Ctrl"}+KeyK`, mac)}</kbd> Actions</span>
                  {projects.length > 0 && onCreateSession && (
                    <span><kbd className="rounded border bg-background px-1">{formatShortcut(`${mac ? "Meta" : "Ctrl"}+KeyN`, mac)}</kbd> New session</span>
                  )}
                </>
              )}
            </div>
            <span><kbd className="rounded border bg-background px-1">Esc</kbd> Close</span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PreviewPane({ item, mac }: { item: PaletteEntry; mac: boolean }) {
  if (item.kind === "session" || (item.kind === "search" && item.session)) {
    const s = item.kind === "session" ? item.session : item.session!;
    return (
      <div className="space-y-3">
        <div>
          <div className="text-xs font-medium text-muted-foreground">{s.projectName}</div>
          <div className="mt-0.5 text-base font-semibold text-foreground">{s.title}</div>
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs">
          <span className="rounded-full border bg-background px-2 py-0.5">{sessionStatusLabel(s.state, s.archived)}</span>
          {s.harness && <span className="rounded-full border bg-background px-2 py-0.5">{s.harness}</span>}
          {s.model && <span className="rounded-full border bg-background px-2 py-0.5">{s.model}</span>}
        </div>
        {s.workspacePath && (
          <div className="truncate rounded-md border bg-background/60 px-2.5 py-1.5 font-mono text-xs text-muted-foreground">
            {s.workspacePath}
          </div>
        )}
        <div className="text-xs text-muted-foreground">
          Press <kbd className="rounded border bg-background px-1">{formatShortcut(`${mac ? "Meta" : "Ctrl"}+KeyK`, mac)}</kbd> for session actions.
        </div>
      </div>
    );
  }
  if (item.kind === "search") {
    return (
      <div className="space-y-2">
        <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{item.result.kind}</div>
        <div className="text-sm font-medium text-foreground">{item.result.text}</div>
        {item.result.projectName && <div className="text-xs text-muted-foreground">Project: {item.result.projectName}</div>}
      </div>
    );
  }
  if (item.kind === "project") {
    return (
      <div className="space-y-2">
        <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Project</div>
        <div className="text-base font-semibold text-foreground">{item.project.name}</div>
        <div className="truncate rounded-md border bg-background/60 px-2.5 py-1.5 font-mono text-xs text-muted-foreground">
          {item.project.rootPath}
        </div>
        <div className="text-xs text-muted-foreground">
          {item.sessionCount} active session{item.sessionCount === 1 ? "" : "s"} · {item.project.isGit ? "Git repository" : "Plain folder"}
        </div>
      </div>
    );
  }
  if (item.kind === "flow") {
    return (
      <div className="space-y-2">
        <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Workflow</div>
        <div className="text-base font-semibold text-foreground">{item.label}</div>
        <p className="text-xs text-muted-foreground">{item.description}</p>
      </div>
    );
  }
  if (item.kind === "prompt-fallback") {
    return (
      <div className="space-y-2">
        <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Quick launch</div>
        <div className="text-base font-semibold text-foreground">New session in {item.project.name}</div>
        <p className="rounded-md border bg-background/60 p-2 text-xs text-muted-foreground">{item.promptText}</p>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{item.action.group ?? "Command"}</div>
      <div className="text-base font-semibold text-foreground">{item.action.label}</div>
      {item.action.description && <p className="text-xs text-muted-foreground">{item.action.description}</p>}
    </div>
  );
}
