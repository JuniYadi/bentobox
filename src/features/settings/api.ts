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

/** @adr ADR-0079.D4 @adr ADR-0093.D1 */
export interface PermissionRule {
  id: number;
  scope: "user" | "project";
  project_id: number | null;
  project_name: string | null;
  decision: "allow" | "deny";
  command_prefix: string[];
  display_command: string;
  allow_shell_operators?: boolean;
  created_at: string;
}

/** @adr ADR-0079.D4 */
export interface PermissionHistoryEntry {
  id: number;
  session_id: number | null;
  project_id: number | null;
  project_name: string | null;
  task_id: string;
  harness: string;
  command: string | null;
  operation: string;
  decision: "allow" | "deny" | "allow_always" | "cancelled";
  source: "manual" | "rule";
  scope: "user" | "project" | null;
  rule_id: number | null;
  created_at: string;
}

/** @adr ADR-0079.D4 */
export function permissionRulesList(): Promise<PermissionRule[]> {
  return invoke("permission_rules_list");
}

/** @adr ADR-0079.D4 @adr ADR-0088.D4 */
export function permissionRuleAdd(scope: "user" | "project", projectId: number | null, decision: "allow" | "deny", command: string, ruleType?: "command" | "mcp"): Promise<PermissionRule> {
  return invoke("permission_rule_add", ruleType ? { scope, projectId, decision, command, ruleType } : { scope, projectId, decision, command });
}

/** @adr ADR-0079.D4 */
export function permissionRuleDelete(id: number): Promise<void> {
  return invoke("permission_rule_delete", { id });
}

/** @adr ADR-0093.D1 */
export function permissionRuleUpdateShellOperators(id: number, allowShellOperators: boolean): Promise<PermissionRule> {
  return invoke("permission_rule_update_shell_operators", { id, allowShellOperators });
}

/** @adr ADR-0079.D4 */
export function permissionHistoryList(limit = 100): Promise<PermissionHistoryEntry[]> {
  return invoke("permission_history_list", { limit });
}

/** @adr ADR-0079.D4 */
export function permissionHistoryClear(): Promise<void> {
  return invoke("permission_history_clear");
}
