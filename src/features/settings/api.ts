import { invoke } from "@tauri-apps/api/core";

/** @adr ADR-0016.D5 */
export type SettingValue = boolean | string;

/** @adr ADR-0016.D5 */
export function settingsGetAll(): Promise<Record<string, SettingValue>> {
  return invoke("settings_get_all");
}

/** @adr ADR-0016.D5 */
export function settingsGet(key: string): Promise<SettingValue | null> {
  return invoke("settings_get", { key });
}

/** @adr ADR-0016.D5 */
export function settingsSet(key: string, value: SettingValue): Promise<void> {
  return invoke("settings_set", { key, value });
}

/** @adr ADR-0038.D3 */
export interface ProjectSettings {
  harness: string | null;
  model: string | null;
  effort: string | null;
  team: string | null;
  worktree: boolean;
  /** Branch new task worktrees start from; null means origin/main. @adr ADR-0065.D1 */
  source_branch?: string | null;
  /** Logged-in gh account this project runs as; null uses the BentoBox default. @adr ADR-0075.D1 */
  github_account?: string | null;
}

/** @adr ADR-0038.D3 */
export function projectSettingsGet(projectId: number): Promise<ProjectSettings | null> {
  return invoke<ProjectSettings | null>("project_settings_get", { projectId });
}

/** @adr ADR-0038.D3 */
export function projectSettingsSet(projectId: number, settings: ProjectSettings): Promise<void> {
  return invoke("project_settings_set", { projectId, settings });
}
