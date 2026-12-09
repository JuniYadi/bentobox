import { Check, ChevronDown, ChevronRight, Plus, TriangleAlert } from "lucide-react";
import { SidebarGroup, SidebarGroupAction, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { sessionGlyph, type Project, type ProjectSession } from "../../features/project/api";
import { Skeleton } from "../ui/skeleton";
import { useRef, useState, type ReactNode } from "react";
import { ContextMenu } from "radix-ui";
import { Input } from "../ui/input";
import { Button } from "../ui/button";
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
  onDeleteSession?: (item: ProjectSession) => void;
  onRemoveProject?: (project: Project) => void;
  onReorderProjects?: (projectIds: number[]) => void;
}

/** @adr ADR-0052.D5 */
function Glyph({ item }: { item: ProjectSession }) {
  const glyph = sessionGlyph(item);
  if (glyph === "done") return <SidebarStatusMark label={glyph} className="grid size-3.5 shrink-0 place-items-center"><Check aria-hidden="true" className="size-3.5 text-success" /></SidebarStatusMark>;
  const color = glyph === "needs-approval" ? "text-warning" : glyph === "failed" ? "text-danger" : glyph === "running" ? "text-success" : glyph === "planning" ? "text-primary" : "text-muted-foreground";
  return <SidebarStatusMark label={glyph} className="grid size-4 shrink-0 place-items-center"><span aria-hidden="true" className={glyph === "idle" ? `size-2 rounded-full border border-current ${color}` : `size-2 rounded-full bg-current ${color}${glyph === "running" ? " animate-pulse shadow-[0_0_0_3px_color-mix(in_srgb,currentColor_30%,transparent)]" : ""}`} /></SidebarStatusMark>;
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

function SessionRow({ item, active, onSelect, onRename, onArchive, onDelete }: { item: ProjectSession; active: boolean; onSelect: (id: number) => void; onRename?: (id: number, title: string) => void; onArchive?: (id: number, archived: boolean) => void; onDelete?: (item: ProjectSession) => void }) {
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(item.title);
  if (renaming) return <Input autoFocus aria-label={`Rename ${item.title}`} value={title} onChange={(event) => setTitle(event.target.value)} onBlur={() => setRenaming(false)} onKeyDown={(event) => { if (event.key === "Escape") setRenaming(false); if (event.key === "Enter" && title.trim()) { onRename?.(item.id, title.trim()); setRenaming(false); } }} />;
  return <ContextMenu.Root><ContextMenu.Trigger asChild><div className={`flex h-7 items-center rounded-md pl-2 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground ${active ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground" : ""}`} onClick={() => onSelect(item.id)}><Glyph item={item} /><SidebarMenuButton className="h-7 min-w-0 flex-1" isActive={active} title={item.title}><span className="min-w-0 flex-1 truncate">{item.title}</span>{item.archived && <span className="shrink-0">Archived</span>}<span className="ml-auto shrink-0 !overflow-visible text-xs text-muted-foreground">{sessionMeta(item.lastActivityAt)}</span></SidebarMenuButton></div></ContextMenu.Trigger><ContextMenu.Portal><ContextMenu.Content className="z-50 min-w-40 rounded border bg-popover p-1 text-popover-foreground shadow-md"><ContextMenu.Item className="cursor-pointer rounded px-2 py-1 text-sm outline-none focus:bg-accent" onSelect={() => { setTitle(item.title); setRenaming(true); }}>Rename</ContextMenu.Item><ContextMenu.Item className="cursor-pointer rounded px-2 py-1 text-sm outline-none focus:bg-accent" onSelect={() => onArchive?.(item.id, !item.archived)}>{item.archived ? "Unarchive" : "Archive"}</ContextMenu.Item><ContextMenu.Item disabled={item.taskStatuses.some((status) => status === "running" || status === "review")} className="cursor-pointer rounded px-2 py-1 text-sm text-destructive outline-none focus:bg-accent data-[disabled]:opacity-50" onSelect={() => onDelete?.(item)}>Delete…</ContextMenu.Item></ContextMenu.Content></ContextMenu.Portal></ContextMenu.Root>;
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

function reorderProjectIds(ids: number[], fromId: number, toId: number): number[] | null {
  const fromIndex = ids.indexOf(fromId);
  const toIndex = ids.indexOf(toId);
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return null;
  const next = [...ids];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

function ProjectTreeContent({ projects, sessionsByProject, unassignedSessions = [], activeSessionId, filter, loading, expanded, onToggleProject, onSelectSession, onRenameSession, onArchiveSession, onDeleteSession, onRemoveProject, onReorderProjects }: ProjectTreeProps) {
  const [showArchived, setShowArchived] = useState(false);
  const [dropTargetId, setDropTargetId] = useState<number | null>(null);
  const draggedId = useRef<number | null>(null);
  const search = filter.toLowerCase();
  const canReorder = !search && Boolean(onReorderProjects);
  const matches = projects.filter((project) => (project.name + " " + (sessionsByProject[project.id] ?? []).map((session) => session.title).join(" ")).toLowerCase().includes(search));
  return <SidebarGroupContent>
      {loading && <div aria-busy="true" aria-label="Loading project tree" className="space-y-3 px-2 py-3"><Skeleton className="h-4 w-2/3" /><Skeleton className="ml-4 h-4 w-4/5" /><Skeleton className="ml-4 h-4 w-3/5" /></div>}
      <Button type="button" variant="ghost" role="switch" aria-checked={showArchived} className="h-7 justify-start px-2 text-xs text-muted-foreground" onClick={() => setShowArchived((value) => !value)}>Show archived {showArchived ? "on" : "off"}</Button>
      {matches.map((project) => {
        const sessions = (sessionsByProject[project.id] ?? []).filter((item) => (showArchived || !item.archived) && (project.name.toLowerCase().includes(search) || item.title.toLowerCase().includes(search)));
        const isOpen = expanded[project.id] ?? true;
        return <SidebarMenu key={project.id}>
          <SidebarMenuItem>
            <ContextMenu.Root><ContextMenu.Trigger asChild><div draggable={canReorder} onDragStart={(event) => { if (!canReorder) return; draggedId.current = project.id; event.dataTransfer?.setData?.("text/plain", String(project.id)); if (event.dataTransfer) event.dataTransfer.effectAllowed = "move"; }} onDragOver={(event) => { if (!canReorder || draggedId.current === null || draggedId.current === project.id) return; event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = "move"; setDropTargetId(project.id); }} onDragLeave={() => { if (dropTargetId === project.id) setDropTargetId(null); }} onDrop={(event) => { event.preventDefault(); event.stopPropagation(); const fromId = draggedId.current; draggedId.current = null; setDropTargetId(null); if (!canReorder || fromId === null || fromId === project.id) return; const next = reorderProjectIds(projects.map((item) => item.id), fromId, project.id); if (next) onReorderProjects?.(next); }} onDragEnd={() => { draggedId.current = null; setDropTargetId(null); }} className={`flex items-center rounded-md border hover:bg-sidebar-accent hover:text-sidebar-accent-foreground ${dropTargetId === project.id ? "border-primary bg-sidebar-accent/50" : "border-transparent"}`} onClick={() => onToggleProject(project.id, !isOpen)}><SidebarMenuButton data-project-id={project.id} className="min-w-0 flex-1" aria-expanded={isOpen}><span>{isOpen ? <ChevronDown /> : <ChevronRight />}</span><span>{project.name}</span>{project.branch && <span className="ml-auto truncate text-xs text-muted-foreground">{project.branch}</span>}{!isOpen && sessions.length > 0 && <span className="text-xs text-muted-foreground" aria-label={`${sessions.length} sessions`}>{sessions.length}</span>}</SidebarMenuButton>{!project.isGit && <SidebarStatusMark label={nonGitWarning} className="grid size-7 shrink-0 place-items-center"><TriangleAlert aria-hidden="true" className="size-4 text-warning" /></SidebarStatusMark>}</div></ContextMenu.Trigger><ContextMenu.Portal><ContextMenu.Content className="z-50 min-w-44 rounded border bg-popover p-1 text-popover-foreground shadow-md"><ContextMenu.Item className="cursor-pointer rounded px-2 py-1 text-sm outline-none focus:bg-accent" onSelect={() => onRemoveProject?.(project)}>Remove from BentoBox…</ContextMenu.Item></ContextMenu.Content></ContextMenu.Portal></ContextMenu.Root>
            {isOpen && <ul className="my-0.5 mb-1.5 ml-[17px] border-l border-border pl-2">
              {sessions.map((item) => <SidebarMenuItem key={item.id}><SessionRow item={item} active={item.id === activeSessionId} onSelect={onSelectSession} onRename={onRenameSession} onArchive={onArchiveSession} onDelete={onDeleteSession} /></SidebarMenuItem>)}
            </ul>}
          </SidebarMenuItem>
        </SidebarMenu>;
      })}
      {unassignedSessions.length > 0 && <SidebarMenu><SidebarMenuItem><div className="px-2 py-1 text-sm text-muted-foreground">Unassigned</div>{unassignedSessions.filter((item) => (showArchived || !item.archived) && (item.title.toLowerCase().includes(search) || "unassigned".includes(search))).map((item) => <SessionRow key={item.id} item={item} active={item.id === activeSessionId} onSelect={onSelectSession} onRename={onRenameSession} onArchive={onArchiveSession} onDelete={onDeleteSession} />)}</SidebarMenuItem></SidebarMenu>}
      {!loading && !projects.length && <p className="px-2 py-3 text-sm text-muted-foreground">No projects registered.</p>}
    </SidebarGroupContent>;
}
