import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { settingsGet } from "../settings/api";

/** @adr ADR-0016.D2 */
/** @adr ADR-0019.D2 */
export interface Project {
  id: number;
  name: string;
  rootPath: string;
  isGit: boolean;
  branch?: string | null;
  createdAt: string;
}

/** @adr ADR-0016.D2 */
export type ProjectSessionState = "active" | "closed";

/** @adr ADR-0016.D2 */
export interface ProjectSession {
  id: number;
  title: string;
  phase: string | null;
  lastActivityAt: string;
  state: ProjectSessionState;
  taskStatuses: string[];
  archived?: boolean;
  sticky?: boolean;
  pullRequests?: SessionPullRequest[];
}

/** @adr ADR-0052.D9 */
export interface SessionPullRequest {
  number: number;
  state: string;
}

/** @adr ADR-0016.D2 */
export interface ProjectTreeEntry {
  project: Project;
  sessions: ProjectSession[];
}

/** @adr ADR-0016.D2 */
export type SessionGlyph = "needs-approval" | "running" | "planning" | "failed" | "done" | "idle";

/** @adr ADR-0016.D2 */
export function sessionGlyph(summary: ProjectSession): SessionGlyph {
  if (summary.state === "closed" || summary.phase === "Closed") return "done";
  if (summary.phase === "Rejected" || summary.phase === "Cancelled") return "idle";
  if (summary.taskStatuses.includes("failed")) return "failed";
  if (summary.taskStatuses.includes("running")) return "running";
  if (summary.phase === "Approve" || summary.phase === "Review") return "needs-approval";
  if (summary.phase === "Plan" || summary.phase === "Build") return "planning";
  return "idle";
}

/** @adr ADR-0016.D2 */
/** @adr ADR-0019.D1 */
export function projectAdd(path: string): Promise<Project> {
  return invoke("project_add", { path });
}

/** @adr ADR-0019.D1 */
export async function pickProjectDirectory(): Promise<string | null> {
  const folder = await settingsGet("general.project_folder");
  return open({ directory: true, multiple: false, ...(typeof folder === "string" && folder ? { defaultPath: folder } : {}) });
}

/** @adr ADR-0019.D1 */
export async function addProjectFromPicker(): Promise<Project | null> {
  const path = await pickProjectDirectory();
  return path === null ? null : projectAdd(path);
}

/** @adr ADR-0016.D2 */
export function projectList(): Promise<Project[]> {
  return invoke("project_list");
}

/** @adr ADR-0016.D2 */
export function projectRemove(id: number, force = false): Promise<void> {
  return invoke("project_remove", { id, force });
}

/** @adr ADR-0016.D2 */
export function projectSessions(projectId: number): Promise<ProjectSession[]> {
  return invoke("project_sessions", { projectId });
}

/** @adr ADR-0016.D2 */
export function projectUnassignedSessions(): Promise<ProjectSession[]> {
  return invoke("project_unassigned_sessions");
}

/** @adr ADR-0016.D2 */
export function projectTree(): Promise<ProjectTreeEntry[]> {
  return invoke("project_tree");
}

/** @adr ADR-0016.D2 */
export function projectReorder(projectIds: number[]): Promise<void> {
  return invoke("project_reorder", { projectIds });
}
