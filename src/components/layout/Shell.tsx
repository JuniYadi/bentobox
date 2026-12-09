import { ArrowDownToLine, CircleHelp, PanelLeft, RefreshCw, Search, Settings2, TriangleAlert, Users } from "lucide-react";
import { sessionGlyph, type Project, type ProjectSession } from "../../features/project/api";
import { Button } from "../ui/button";
import type { Team } from "../../features/teams/api";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { nonGitWarning, SidebarStatusMark } from "./ProjectTree";

/** @adr ADR-0027.D2 */
/** @adr ADR-0052.D2 */
export function CollapsedSidebarRail({ projects, sessionsByProject, unassignedSessions, activeSessionId, onOpenProject, onSelectSession, onSearch }: {
  projects: Project[];
  sessionsByProject: Record<number, ProjectSession[]>;
  unassignedSessions: ProjectSession[];
  activeSessionId: number | null;
  onOpenProject: (id: number, keyboard: boolean) => void;
  onSelectSession: (id: number) => void;
  onSearch: () => void;
}) {
  return <>
    <div className="flex flex-col items-center gap-1">
      <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0" aria-label="Search sessions" title="Search sessions" onClick={onSearch}><Search /></Button>
      {projects.map((project) => {
        const sessions = (sessionsByProject[project.id] ?? []).filter((session) => !session.archived);
        const statuses = [...new Set(sessions.map(sessionGlyph).filter((status) => status !== "idle" && status !== "done"))];
        const active = (sessionsByProject[project.id] ?? []).some((session) => session.id === activeSessionId);
        return <div key={project.id} className="relative shrink-0" onClick={(event) => onOpenProject(project.id, event.detail === 0)}><Button type="button" variant="ghost" size="icon" className={`size-9 ${active ? "bg-accent text-accent-foreground" : ""}`} aria-label={`Open project ${project.name}${statuses.length ? `, ${statuses.join(", ")}` : ""}`} aria-current={active ? "true" : undefined} title={project.name}>
          <span aria-hidden="true" className="grid size-5 place-items-center rounded-sm bg-muted text-xs font-semibold">{project.name.charAt(0).toUpperCase()}</span>
        </Button>{statuses.length > 0 && <SidebarStatusMark label={statuses.join(", ")} className="absolute right-0 top-0 grid size-3 place-items-center"><span aria-hidden="true" className={`size-2 rounded-full ${statuses.includes("failed") ? "bg-danger" : statuses.includes("needs-approval") ? "bg-warning" : "bg-foreground"}`} /></SidebarStatusMark>}{!project.isGit && <SidebarStatusMark label={nonGitWarning} className="absolute bottom-0 right-0 grid size-4 place-items-center"><TriangleAlert aria-hidden="true" className="size-3 text-warning" /></SidebarStatusMark>}</div>;
      })}
      {unassignedSessions.filter((session) => !session.archived).map((session) => {
        const status = sessionGlyph(session);
        const active = session.id === activeSessionId;
        return <div key={session.id} className="relative shrink-0" onClick={() => onSelectSession(session.id)}><Button type="button" variant="ghost" size="icon" className={`size-9 ${active ? "bg-accent text-accent-foreground" : ""}`} aria-label={`Open unassigned session ${session.title}, ${status}`} aria-current={active ? "true" : undefined} title={session.title}>
          <span aria-hidden="true" className="grid size-5 place-items-center rounded-sm bg-muted text-xs font-semibold">{session.title.charAt(0).toUpperCase()}</span>
        </Button><SidebarStatusMark label={status} className="absolute right-0 top-0 grid size-3 place-items-center"><span aria-hidden="true" className={`size-2 rounded-full ${status === "idle" ? "border border-current" : status === "failed" ? "bg-danger" : status === "needs-approval" ? "bg-warning" : status === "done" ? "bg-success" : "bg-foreground"}`} /></SidebarStatusMark></div>;
      })}
    </div>
  </>;
}

/** @adr ADR-0052.D4 */
export function SidebarActions({ collapsed, teams, settingsShortcut, sidebarShortcut, helpShortcut, onTeams, onSettings, onHelp, onToggleSidebar, onUpdate, updateAvailable = false, updateVersion, checkingUpdate = false }: {
  collapsed: boolean;
  teams: Team[];
  settingsShortcut: string;
  sidebarShortcut: string;
  helpShortcut: string;
  onTeams: () => void;
  onSettings: () => void;
  onHelp: () => void;
  onToggleSidebar: () => void;
  onUpdate?: () => void;
  updateAvailable?: boolean;
  updateVersion?: string;
  checkingUpdate?: boolean;
}) {
  const toggleLabel = `${collapsed ? "Expand" : "Collapse"} sidebar ${sidebarShortcut}`;
  const updateLabel = updateAvailable
    ? `Update available${updateVersion ? ` (v${updateVersion})` : ""}`
    : checkingUpdate ? "Checking for updates…" : "Check for updates";
  return <>
    {!collapsed && <div>
      <div className="flex h-7 items-center justify-between px-2 text-xs text-muted-foreground"><span>Teams</span><Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Manage teams" onClick={onTeams}><Users /></Button></TooltipTrigger><TooltipContent>Manage teams</TooltipContent></Tooltip></div>
      <div aria-label="Teams" className="max-h-28 overflow-y-auto">{teams.map((team) => <div key={team.id} className="flex h-7 items-center rounded-md hover:bg-sidebar-accent hover:text-sidebar-accent-foreground" onClick={onTeams}><Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" className="h-7 min-w-0 flex-1 justify-start px-2 font-normal focus-visible:ring-inset"><span className="truncate">{team.name}</span></Button></TooltipTrigger><TooltipContent>{team.name}</TooltipContent></Tooltip>{team.role === "orchestrator" && team.isDefault && <SidebarStatusMark label="default" className="grid size-7 shrink-0 place-items-center focus-visible:outline-offset-[-2px]"><span aria-hidden="true" className="size-1.5 rounded-full bg-current" /></SidebarStatusMark>}</div>)}</div>
    </div>}
    <div className={collapsed ? "flex flex-col items-center gap-1" : "flex items-center gap-1"}>
      <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size={collapsed ? "icon" : "default"} className={collapsed ? "size-9" : "h-8 min-w-0 flex-1 justify-start px-2 font-normal"} aria-label="Settings" onClick={onSettings}><Settings2 />{!collapsed && <span>Settings</span>}</Button></TooltipTrigger><TooltipContent>Settings {settingsShortcut}</TooltipContent></Tooltip>
      {onUpdate && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" variant="ghost" size="icon" className="relative size-9 shrink-0" aria-label={updateAvailable ? "Update available" : "Check for updates"} disabled={checkingUpdate} onClick={onUpdate}>
              {updateAvailable ? <ArrowDownToLine /> : <RefreshCw className={checkingUpdate ? "animate-spin" : undefined} />}
              {updateAvailable && <span aria-hidden="true" className="absolute right-1.5 top-1.5 size-2 rounded-full bg-primary" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{updateLabel}</TooltipContent>
        </Tooltip>
      )}
      <DropdownMenu><Tooltip><TooltipTrigger asChild><DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="size-9" aria-label="Help"><CircleHelp /></Button></DropdownMenuTrigger></TooltipTrigger><TooltipContent>Help {helpShortcut}</TooltipContent></Tooltip><DropdownMenuContent side="top"><DropdownMenuItem onSelect={onHelp}>Keyboard shortcuts</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
      <Tooltip><TooltipTrigger asChild><Button type="button" variant="ghost" size="icon" className="size-9" aria-label={toggleLabel} onClick={onToggleSidebar}><PanelLeft /></Button></TooltipTrigger><TooltipContent>{toggleLabel}</TooltipContent></Tooltip>
    </div>
  </>;
}
