import { Search, Settings2, Users } from "lucide-react";
import { sessionGlyph, type Project, type ProjectSession } from "../../features/project/api";
import { Button } from "../ui/button";

/** @adr ADR-0027.D2 */
export function CollapsedSidebarRail({ projects, sessionsByProject, unassignedSessions, activeSessionId, onOpenProject, onSelectSession, onSearch, onTeams, onSettings }: {
  projects: Project[];
  sessionsByProject: Record<number, ProjectSession[]>;
  unassignedSessions: ProjectSession[];
  activeSessionId: number | null;
  onOpenProject: (id: number, keyboard: boolean) => void;
  onSelectSession: (id: number) => void;
  onSearch: () => void;
  onTeams: () => void;
  onSettings: () => void;
}) {
  return <>
    <div className="flex flex-col items-center gap-1">
      <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0" aria-label="Search sessions" title="Search sessions" onClick={onSearch}><Search /></Button>
      {projects.map((project) => {
        const sessions = (sessionsByProject[project.id] ?? []).filter((session) => !session.archived);
        const statuses = [...new Set(sessions.map(sessionGlyph).filter((status) => status !== "idle" && status !== "done"))];
        const active = (sessionsByProject[project.id] ?? []).some((session) => session.id === activeSessionId);
        return <Button key={project.id} type="button" variant="ghost" size="icon" className={`relative size-9 shrink-0 ${active ? "bg-accent text-accent-foreground" : ""}`} aria-label={`Open project ${project.name}${statuses.length ? `, ${statuses.join(", ")}` : ""}`} aria-current={active ? "true" : undefined} title={project.name} onClick={(event) => onOpenProject(project.id, event.detail === 0)}>
          <span aria-hidden="true" className="grid size-5 place-items-center rounded-sm bg-muted text-xs font-semibold">{project.name.charAt(0).toUpperCase()}</span>
          {statuses.length > 0 && <span aria-hidden="true" className={`absolute right-1 top-1 size-2 rounded-full ${statuses.includes("failed") ? "bg-danger" : statuses.includes("needs-approval") ? "bg-warning" : "bg-foreground"}`} />}
        </Button>;
      })}
      {unassignedSessions.filter((session) => !session.archived).map((session) => {
        const status = sessionGlyph(session);
        const active = session.id === activeSessionId;
        return <Button key={session.id} type="button" variant="ghost" size="icon" className={`relative size-9 shrink-0 ${active ? "bg-accent text-accent-foreground" : ""}`} aria-label={`Open unassigned session ${session.title}, ${status}`} aria-current={active ? "true" : undefined} title={session.title} onClick={() => onSelectSession(session.id)}>
          <span aria-hidden="true" className="grid size-5 place-items-center rounded-sm bg-muted text-xs font-semibold">{session.title.charAt(0).toUpperCase()}</span>
          <span aria-hidden="true" className={`absolute right-1 top-1 size-2 rounded-full ${status === "idle" ? "border border-current" : status === "failed" ? "bg-danger" : status === "needs-approval" ? "bg-warning" : status === "done" ? "bg-success" : "bg-foreground"}`} />
        </Button>;
      })}
    </div>
    <div className="mt-auto flex flex-col items-center gap-1 border-t pt-2">
      <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0" aria-label="Manage teams" title="Manage teams" onClick={onTeams}><Users /></Button>
      <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0" aria-label="Settings" title="Settings" onClick={onSettings}><Settings2 /></Button>
    </div>
  </>;
}
