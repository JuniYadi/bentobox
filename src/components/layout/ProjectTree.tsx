import { Check, ChevronDown, ChevronRight, Eye, Folder, FolderOpen, GitMerge, GitPullRequest, History, Pin, Plus, SlidersHorizontal, Star, TriangleAlert } from "lucide-react";
import { SidebarGroup, SidebarGroupAction, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { sessionGlyph, type Project, type ProjectSession } from "../../features/project/api";
import { Skeleton } from "../ui/skeleton";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ContextMenu } from "radix-ui";
import { Input } from "../ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

/** @adr ADR-0052.D2 */
export const nonGitWarning = "Not a git repository. Worktree isolation is unavailable for this project.";

/** @adr ADR-0052.D2 */
export function SidebarStatusMark({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <Tooltip><TooltipTrigger asChild><span role="img" tabIndex={0} aria-label={label} className={className}>{children}</span></TooltipTrigger><TooltipContent>{label}</TooltipContent></Tooltip>;
}

/** @adr ADR-0016.D2 */
/** @adr ADR-0019.D1 */
/** @adr ADR-0019.D2 */
export interface ProjectTreeProps {
  projects: Project[];
  sessionsByProject: Record<number, ProjectSession[]>;
  unassignedSessions?: ProjectSession[];
  activeSessionId: number | null;
  filter: string;
  loading: boolean;
  expanded: Record<number, boolean>;
  onAddProject: () => void;
  onToggleProject: (id: number, expanded: boolean) => void;
  onSelectSession: (id: number) => void;
  onRenameSession?: (id: number, title: string) => void;
  onArchiveSession?: (id: number, archived: boolean) => void;
  onToggleStickySession?: (id: number, sticky: boolean) => void;
  onDeleteSession?: (item: ProjectSession) => void;
  onRemoveProject?: (project: Project) => void;
  onReorderProjects?: (projectIds: number[]) => void;
  hiddenProjectIds?: number[];
  focusedProjectIds?: number[];
  focusMode?: boolean;
  onToggleHideProject?: (id: number, hidden: boolean) => void;
  onToggleFocusProject?: (id: number, focused: boolean) => void;
  onToggleFocusMode?: (enabled: boolean) => void;
}

const sessionLimit = 5;

/** @adr ADR-0052.D5 */
/** @adr ADR-0052.D7 */
function Glyph({ item }: { item: ProjectSession }) {
  const glyph = sessionGlyph(item);
  if (glyph === "done") return <SidebarStatusMark label={glyph} className="grid size-3.5 shrink-0 place-items-center"><Check aria-hidden="true" className="size-3.5 text-success" /></SidebarStatusMark>;
  if (glyph === "idle") return null;
  const color = glyph === "needs-approval" ? "text-warning" : glyph === "failed" ? "text-danger" : glyph === "running" ? "text-success" : "text-primary";
  return <SidebarStatusMark label={glyph} className="grid size-4 shrink-0 place-items-center"><span aria-hidden="true" className={`size-2 rounded-full bg-current ${color}${glyph === "running" ? " animate-pulse shadow-[0_0_0_3px_color-mix(in_srgb,currentColor_30%,transparent)]" : ""}`} /></SidebarStatusMark>;
}

/** @adr ADR-0052.D9 */
function PullRequestBadges({ item }: { item: ProjectSession }) {
  return <>{([["OPEN", "open", GitPullRequest, "text-success"], ["MERGED", "merged", GitMerge, "text-merged"]] as const).map(([state, word, Icon, color]) => {
    const numbers = (item.pullRequests ?? []).filter((pr) => pr.state === state).map((pr) => `#${pr.number}`);
    if (!numbers.length) return null;
    return <SidebarStatusMark key={state} label={`${numbers.length} ${word} pull request${numbers.length === 1 ? "" : "s"}: ${numbers.join(", ")}`} className={`flex shrink-0 items-center gap-0.5 text-xs ${color}`}><Icon aria-hidden="true" className="size-3.5" />{numbers.length}</SidebarStatusMark>;
  })}</>;
}

function sessionMeta(activity: string) {
  const elapsed = Date.now() - new Date(activity).getTime();
  if (!Number.isFinite(elapsed) || elapsed < 0) return "";
  const minutes = Math.floor(elapsed / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function SessionRow({ item, active, onSelect, onRename, onArchive, onToggleSticky, onDelete }: { item: ProjectSession; active: boolean; onSelect: (id: number) => void; onRename?: (id: number, title: string) => void; onArchive?: (id: number, archived: boolean) => void; onToggleSticky?: (id: number, sticky: boolean) => void; onDelete?: (item: ProjectSession) => void }) {
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(item.title);
  if (renaming) return <Input autoFocus aria-label={`Rename ${item.title}`} value={title} onChange={(event) => setTitle(event.target.value)} onBlur={() => setRenaming(false)} onKeyDown={(event) => { if (event.key === "Escape") setRenaming(false); if (event.key === "Enter" && title.trim()) { onRename?.(item.id, title.trim()); setRenaming(false); } }} />;
  return <ContextMenu.Root><ContextMenu.Trigger asChild><div className={`group/row flex h-8 items-center gap-1.5 rounded-lg pr-2 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground ${active ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground" : ""}`} onClick={() => onSelect(item.id)}><SidebarMenuButton className="h-8 min-w-0 flex-1 rounded-lg pr-0 pl-[33px]" isActive={active} title={item.title}><span className="min-w-0 flex-1 truncate">{item.title}</span>{item.sticky && <span title="Sticky (skip auto-archive on PR merge)" aria-label="Sticky session" className="shrink-0 text-muted-foreground"><Pin aria-hidden="true" className="size-3" /></span>}{item.archived && <span className="shrink-0 text-xs text-muted-foreground">Archived</span>}<span className="hidden shrink-0 !overflow-visible text-xs text-muted-foreground group-focus-within/row:inline group-hover/row:inline">{sessionMeta(item.lastActivityAt)}</span></SidebarMenuButton><PullRequestBadges item={item} /><Glyph item={item} /></div></ContextMenu.Trigger><ContextMenu.Portal><ContextMenu.Content className="z-50 min-w-40 rounded border bg-popover p-1 text-popover-foreground shadow-md"><ContextMenu.Item className="cursor-pointer rounded px-2 py-1 text-sm outline-none focus:bg-accent" onSelect={() => { setTitle(item.title); setRenaming(true); }}>Rename</ContextMenu.Item><ContextMenu.Item className="cursor-pointer rounded px-2 py-1 text-sm outline-none focus:bg-accent" onSelect={() => onToggleSticky?.(item.id, !item.sticky)}>{item.sticky ? "Allow auto-archive" : "Keep open (Sticky)"}</ContextMenu.Item><ContextMenu.Item className="cursor-pointer rounded px-2 py-1 text-sm outline-none focus:bg-accent" onSelect={() => onArchive?.(item.id, !item.archived)}>{item.archived ? "Unarchive" : "Archive"}</ContextMenu.Item><ContextMenu.Item disabled={item.taskStatuses.some((status) => status === "running" || status === "review")} className="cursor-pointer rounded px-2 py-1 text-sm text-destructive outline-none focus:bg-accent data-[disabled]:opacity-50" onSelect={() => onDelete?.(item)}>Delete…</ContextMenu.Item></ContextMenu.Content></ContextMenu.Portal></ContextMenu.Root>;
}

const urgency = ["failed", "needs-approval", "running", "planning"] as const;

type RowActions = Omit<Parameters<typeof SessionRow>[0], "item" | "active" | "onSelect"> & { onSelect: (id: number) => void };

/** @adr ADR-0052.D8 */
function SessionList({ sessions, activeSessionId, showAll, actions }: { sessions: ProjectSession[]; activeSessionId: number | null; showAll: boolean; actions: RowActions }) {
  const [more, setMore] = useState(false);
  const short = sessions.filter((item, index) => index < sessionLimit || item.id === activeSessionId);
  const expandable = !showAll && short.length < sessions.length;
  const shown = showAll || more ? sessions : short;
  const hidden = new Set(sessions.filter((item) => !shown.includes(item)).map(sessionGlyph));
  const status = urgency.find((glyph) => hidden.has(glyph));
  const statusColor = status === "failed" ? "bg-danger" : status === "needs-approval" ? "bg-warning" : status === "running" ? "bg-success" : "bg-primary";
  return <ul className="mb-1.5 flex flex-col gap-0.5">
    {shown.map((item) => <SidebarMenuItem key={item.id}><SessionRow item={item} active={item.id === activeSessionId} {...actions} /></SidebarMenuItem>)}
    {expandable && <li className="flex h-8 items-center gap-1.5 pr-2">
      <button type="button" aria-expanded={more} className="h-8 min-w-0 flex-1 rounded-lg pl-[33px] text-left text-sm text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground" onClick={() => setMore((value) => !value)}>{more ? "Show less" : "Show more"}</button>
      {status && <SidebarStatusMark label={`Hidden sessions: ${status}`} className="grid size-4 shrink-0 place-items-center"><span aria-hidden="true" className={`size-2 rounded-full ${statusColor}`} /></SidebarStatusMark>}
    </li>}
  </ul>;
}

/** @adr ADR-0016.D2 */
/** @adr ADR-0019.D1 */
/** @adr ADR-0019.D2 */
/** @adr ADR-0027.D1 */
/** @adr ADR-0052.D2 */
export function ProjectTree(props: ProjectTreeProps) {
  return <SidebarGroup>
    <SidebarGroupLabel>Projects</SidebarGroupLabel>
    <SidebarGroupAction aria-label="Add project" title="Add project" onClick={props.onAddProject}><Plus /></SidebarGroupAction>
    <ProjectTreeContent {...props} />
  </SidebarGroup>;
}

function ProjectTreeHeaderControls({ focusedVisibleCount, focusMode, showArchived, onToggleFocusMode, onToggleArchived }: {
  focusedVisibleCount: number;
  focusMode: boolean;
  showArchived: boolean;
  onToggleFocusMode?: (enabled: boolean) => void;
  onToggleArchived: () => void;
}) {
  const [filterOpen, setFilterOpen] = useState(false);
  const filterRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!filterOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (filterRef.current && !filterRef.current.contains(event.target as Node)) setFilterOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFilterOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [filterOpen]);

  return (
    <div className="absolute top-3.5 right-9 flex items-center gap-0.5">
      {focusedVisibleCount > 0 && (
        <button
          type="button"
          aria-pressed={focusMode}
          aria-label={focusMode ? "Exit focus mode" : "Focus mode"}
          title={focusMode ? "Show all projects" : `Show ${focusedVisibleCount} focused project${focusedVisibleCount === 1 ? "" : "s"}`}
          onClick={() => onToggleFocusMode?.(!focusMode)}
          className={`inline-flex h-5 items-center gap-1 rounded-md px-1.5 text-xs transition-colors ${focusMode ? "bg-primary/15 font-medium text-primary" : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"}`}
        >
          <Star className={`size-3 ${focusMode ? "fill-current" : ""}`} aria-hidden="true" />
          <span>{focusedVisibleCount}</span>
        </button>
      )}
      <div className="relative" ref={filterRef}>
        <button
          type="button"
          aria-label="Filter projects"
          aria-expanded={filterOpen}
          title="Filter projects"
          onClick={() => setFilterOpen((open) => !open)}
          className={`flex size-5 items-center justify-center rounded-md transition-colors ${showArchived || focusMode ? "bg-primary/10 text-primary" : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"}`}
        >
          <SlidersHorizontal className="size-3.5" aria-hidden="true" />
        </button>
        {filterOpen && (
          <div role="menu" aria-label="Project visibility" className="absolute right-0 top-6 z-50 min-w-44 rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
            <button
              type="button"
              role="switch"
              aria-label="Focused only"
              aria-checked={focusMode}
              disabled={focusedVisibleCount === 0 && !focusMode}
              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-xs outline-none hover:bg-accent disabled:opacity-50"
              onClick={() => onToggleFocusMode?.(!focusMode)}
            >
              <span>Focused only</span>
              <span className="text-muted-foreground">{focusMode ? "on" : "off"}</span>
            </button>
            <button
              type="button"
              role="switch"
              aria-label="Show archived"
              aria-checked={showArchived}
              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-xs outline-none hover:bg-accent"
              onClick={onToggleArchived}
            >
              <span>Show archived</span>
              <span className="text-muted-foreground">{showArchived ? "on" : "off"}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function reorderProjectIds(ids: number[], fromId: number, toId: number): number[] | null {
  const fromIndex = ids.indexOf(fromId);
  const toIndex = ids.indexOf(toId);
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return null;
  const next = [...ids];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

function ProjectTreeContent({ projects, sessionsByProject, unassignedSessions = [], activeSessionId, filter, loading, expanded, hiddenProjectIds = [], focusedProjectIds = [], focusMode = false, onToggleProject, onSelectSession, onRenameSession, onArchiveSession, onToggleStickySession, onDeleteSession, onRemoveProject, onReorderProjects, onToggleHideProject, onToggleFocusProject, onToggleFocusMode }: ProjectTreeProps) {
  const [showArchived, setShowArchived] = useState(false);
  const [showHiddenDrawer, setShowHiddenDrawer] = useState(false);
  const [showRecents, setShowRecents] = useState(false);
  const [dropTargetId, setDropTargetId] = useState<number | null>(null);
  const draggedId = useRef<number | null>(null);
  const search = filter.toLowerCase();
  const canReorder = !search && !focusMode && Boolean(onReorderProjects);
  const hiddenSet = new Set(hiddenProjectIds);
  const focusedSet = new Set(focusedProjectIds);
  const visibleProjects = projects.filter((project) => !hiddenSet.has(project.id));
  const hiddenProjects = projects.filter((project) => hiddenSet.has(project.id));
  const focusedVisibleCount = visibleProjects.filter((project) => focusedSet.has(project.id)).length;
  const pool = focusMode && !search ? visibleProjects.filter((project) => focusedSet.has(project.id)) : visibleProjects;
  const matches = pool.filter((project) => (project.name + " " + (sessionsByProject[project.id] ?? []).map((session) => session.title).join(" ")).toLowerCase().includes(search));
  const actions: RowActions = { onSelect: onSelectSession, onRename: onRenameSession, onArchive: onArchiveSession, onToggleSticky: onToggleStickySession, onDelete: onDeleteSession };
  const unassigned = unassignedSessions.filter((item) => (showArchived || !item.archived) && (item.title.toLowerCase().includes(search) || "unassigned".includes(search)));
  const recents = [...pool.flatMap((project) => sessionsByProject[project.id] ?? []), ...unassignedSessions]
    .filter((item) => !item.archived)
    .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
    .slice(0, sessionLimit);
  return <SidebarGroupContent>
      <ProjectTreeHeaderControls
        focusedVisibleCount={focusedVisibleCount}
        focusMode={focusMode}
        showArchived={showArchived}
        onToggleFocusMode={onToggleFocusMode}
        onToggleArchived={() => setShowArchived((value) => !value)}
      />
      {loading && <div aria-busy="true" aria-label="Loading project tree" className="space-y-3 px-2 py-3"><Skeleton className="h-4 w-2/3" /><Skeleton className="ml-4 h-4 w-4/5" /><Skeleton className="ml-4 h-4 w-3/5" /></div>}
      {matches.map((project) => {
        const sessions = (sessionsByProject[project.id] ?? []).filter((item) => (showArchived || !item.archived) && (project.name.toLowerCase().includes(search) || item.title.toLowerCase().includes(search)));
        const isOpen = expanded[project.id] ?? true;
        const isFocused = focusedSet.has(project.id);
        return <SidebarMenu key={project.id}>
          <SidebarMenuItem>
            <ContextMenu.Root><ContextMenu.Trigger asChild><div draggable={canReorder} onDragStart={(event) => { if (!canReorder) return; draggedId.current = project.id; event.dataTransfer?.setData?.("text/plain", String(project.id)); if (event.dataTransfer) event.dataTransfer.effectAllowed = "move"; }} onDragOver={(event) => { if (!canReorder || draggedId.current === null || draggedId.current === project.id) return; event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = "move"; setDropTargetId(project.id); }} onDragLeave={() => { if (dropTargetId === project.id) setDropTargetId(null); }} onDrop={(event) => { event.preventDefault(); event.stopPropagation(); const fromId = draggedId.current; draggedId.current = null; setDropTargetId(null); if (!canReorder || fromId === null || fromId === project.id) return; const next = reorderProjectIds(projects.map((item) => item.id), fromId, project.id); if (next) onReorderProjects?.(next); }} onDragEnd={() => { draggedId.current = null; setDropTargetId(null); }} className={`flex items-center rounded-lg border hover:bg-sidebar-accent hover:text-sidebar-accent-foreground ${dropTargetId === project.id ? "border-primary bg-sidebar-accent/50" : "border-transparent"}`} onClick={() => onToggleProject(project.id, !isOpen)}><SidebarMenuButton data-project-id={project.id} className="min-w-0 flex-1" aria-expanded={isOpen}>{isOpen ? <FolderOpen aria-hidden="true" /> : <Folder aria-hidden="true" />}<span className="truncate">{project.name}</span>{isFocused && <Star aria-label="Focused" className="size-3 shrink-0 fill-primary text-primary" />}{project.branch && <span className="ml-auto truncate text-xs text-muted-foreground">{project.branch}</span>}{!isOpen && sessions.length > 0 && <span className="text-xs text-muted-foreground" aria-label={`${sessions.length} sessions`}>{sessions.length}</span>}</SidebarMenuButton>{!project.isGit && <SidebarStatusMark label={nonGitWarning} className="grid size-7 shrink-0 place-items-center"><TriangleAlert aria-hidden="true" className="size-4 text-warning" /></SidebarStatusMark>}</div></ContextMenu.Trigger><ContextMenu.Portal><ContextMenu.Content className="z-50 min-w-44 rounded border bg-popover p-1 text-popover-foreground shadow-md"><ContextMenu.Item className="cursor-pointer rounded px-2 py-1 text-sm outline-none focus:bg-accent" onSelect={() => onToggleFocusProject?.(project.id, !isFocused)}>{isFocused ? "Unfocus project" : "Focus project"}</ContextMenu.Item><ContextMenu.Item className="cursor-pointer rounded px-2 py-1 text-sm outline-none focus:bg-accent" onSelect={() => onToggleHideProject?.(project.id, true)}>Hide project</ContextMenu.Item><ContextMenu.Item className="cursor-pointer rounded px-2 py-1 text-sm outline-none focus:bg-accent" onSelect={() => onRemoveProject?.(project)}>Remove from BentoBox…</ContextMenu.Item></ContextMenu.Content></ContextMenu.Portal></ContextMenu.Root>
            {isOpen && <SessionList sessions={sessions} activeSessionId={activeSessionId} showAll={Boolean(search)} actions={actions} />}
          </SidebarMenuItem>
        </SidebarMenu>;
      })}
      {unassignedSessions.length > 0 && <SidebarMenu><SidebarMenuItem>
        <div className="flex h-8 items-center gap-2 px-[9px] text-sm"><Folder aria-hidden="true" className="size-4 shrink-0" /><span>Unassigned</span></div>
        <SessionList sessions={unassigned} activeSessionId={activeSessionId} showAll={Boolean(search)} actions={actions} />
      </SidebarMenuItem></SidebarMenu>}
      {!search && recents.length > 0 && <SidebarMenu><SidebarMenuItem>
        <button type="button" aria-expanded={showRecents} className="flex h-8 w-full items-center gap-2 rounded-lg px-[9px] text-sm hover:bg-sidebar-accent hover:text-sidebar-accent-foreground" onClick={() => setShowRecents((value) => !value)}><History aria-hidden="true" className="size-4 shrink-0" /><span>Recents</span></button>
        {showRecents && <ul aria-label="Recent sessions" className="flex flex-col gap-0.5">{recents.map((item) => <SidebarMenuItem key={item.id}><SessionRow item={item} active={item.id === activeSessionId} {...actions} /></SidebarMenuItem>)}</ul>}
      </SidebarMenuItem></SidebarMenu>}
      {!loading && !projects.length && <p className="px-2 py-3 text-sm text-muted-foreground">No projects registered.</p>}
      {!loading && projects.length > 0 && focusMode && !search && matches.length === 0 && (
        <div className="flex items-center justify-between px-2 py-3 text-xs text-muted-foreground">
          <span>No focused projects.</span>
          <button type="button" className="text-foreground underline hover:no-underline" onClick={() => onToggleFocusMode?.(false)}>Show all</button>
        </div>
      )}
      {!loading && projects.length > 0 && visibleProjects.length === 0 && !focusMode && <p className="px-2 py-3 text-xs text-muted-foreground">All projects hidden.</p>}
      {hiddenProjects.length > 0 && (
        <div className="mt-2 border-t border-border/60 pt-1">
          <button
            type="button"
            aria-expanded={showHiddenDrawer}
            onClick={() => setShowHiddenDrawer((value) => !value)}
            className="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            {showHiddenDrawer ? <ChevronDown className="size-3.5" aria-hidden="true" /> : <ChevronRight className="size-3.5" aria-hidden="true" />}
            <span>Hidden ({hiddenProjects.length})</span>
          </button>
          {showHiddenDrawer && (
            <ul className="mt-0.5 space-y-0.5 pl-2">
              {hiddenProjects.map((project) => (
                <li key={project.id} className="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-sidebar-accent/50">
                  <span className="min-w-0 flex-1 truncate">{project.name}</span>
                  <button
                    type="button"
                    aria-label={`Unhide ${project.name}`}
                    onClick={() => onToggleHideProject?.(project.id, false)}
                    className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[11px] text-foreground hover:bg-accent"
                  >
                    <Eye className="size-3" aria-hidden="true" />
                    <span>Unhide</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </SidebarGroupContent>;
}
