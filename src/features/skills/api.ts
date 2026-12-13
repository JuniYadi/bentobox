import { invoke } from "@tauri-apps/api/core";

/** @adr ADR-0085.D5 */
export interface SkillSummary {
  name: string;
  description: string;
  scope: "user" | "project";
  folder_name: string;
  overrides_user: boolean;
  files: string[];
}

export interface SkillDetail {
  name: string;
  description: string;
  scope: "user" | "project";
  folder_name: string;
  body: string;
  raw_markdown: string;
  files: string[];
}

/** @adr ADR-0085.D5 */
export function skillsList(projectPath?: string | null): Promise<SkillSummary[]> {
  return invoke("skills_list", { projectPath: projectPath ?? null });
}

/** @adr ADR-0085.D5 */
export function skillsGet(name: string, projectPath?: string | null): Promise<SkillDetail> {
  return invoke("skills_get", { name, projectPath: projectPath ?? null });
}

/** @adr ADR-0085.D5 */
export function skillsSave(params: {
  scope: "user" | "project";
  name: string;
  description: string;
  body: string;
  projectPath?: string | null;
}): Promise<SkillSummary> {
  return invoke("skills_save", {
    scope: params.scope,
    name: params.name,
    description: params.description,
    body: params.body,
    projectPath: params.projectPath ?? null,
  });
}

/** @adr ADR-0085.D5 */
export function skillsDelete(params: {
  scope: "user" | "project";
  folderName: string;
  projectPath?: string | null;
}): Promise<void> {
  return invoke("skills_delete", {
    scope: params.scope,
    folderName: params.folderName,
    projectPath: params.projectPath ?? null,
  });
}
