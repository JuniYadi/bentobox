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

export interface SkillCatalogEntry {
  package_ref: string;
  skill_name: string;
  source: string;
  installs: string;
  url: string;
}

export interface SkillHarnessStatus {
  harness: string;
  display_name: string;
  supported: boolean | null;
  reason: string;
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

/** @adr ADR-0085.D5 */
export function skillsCatalogSearch(query: string): Promise<SkillCatalogEntry[]> {
  return invoke("skills_catalog_search", { query });
}

/** @adr ADR-0085.D5 */
export function skillsCatalogInstall(params: {
  scope: "user" | "project";
  packageRef: string;
  projectPath?: string | null;
}): Promise<SkillSummary[]> {
  return invoke("skills_catalog_install", {
    scope: params.scope,
    packageRef: params.packageRef,
    projectPath: params.projectPath ?? null,
  });
}

/** @adr ADR-0085.D5 */
export function skillsHarnessCompatibility(): Promise<SkillHarnessStatus[]> {
  return invoke("skills_harness_compatibility");
}
