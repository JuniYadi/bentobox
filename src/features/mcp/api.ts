import { invoke } from "@tauri-apps/api/core";

/** @adr ADR-0085.D1 */
export interface RecommendedServer {
  id: string;
  name: string;
  description: string;
  version: string;
  integrity: string;
  package_registry: string;
  package_identifier: string;
  transport: string;
  command: string;
  args: string[];
  declared_env: string[];
}

export interface RegistryEntry {
  id: string;
  name: string;
  description: string;
  version: string;
  package_registry: string;
  package_identifier: string;
  transport: string;
  command: string;
  args: string[];
  url: string;
  declared_env: string[];
  is_verified_namespace: boolean;
  is_deprecated: boolean;
  integrity: string;
  synced_at: string;
}

export interface RegistryMeta {
  last_synced_at: string | null;
  last_error: string | null;
  total_count: number;
}

export interface CatalogSnapshot {
  source_url: string;
  recommended: RecommendedServer[];
  registry: RegistryEntry[];
  total_matching: number;
  limit: number;
  offset: number;
  meta: RegistryMeta;
}

export interface DiscoveredTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  enabled: boolean;
}

export interface ScopeBinding {
  scope_type: "user" | "project" | "team";
  scope_id: string;
  enabled: boolean;
}

export interface McpServerRecord {
  id: string;
  name: string;
  tier: "recommended" | "registry_verified" | "custom";
  transport: "stdio" | "http" | "sse";
  command: string;
  args: string[];
  url: string;
  domain: string | null;
  version: string;
  integrity: string;
  declared_env: string[];
  user_env: Record<string, string>;
  secret_env_keys: string[];
  headers: Record<string, string>;
  secret_header_keys: string[];
  approved: boolean;
  approved_command: string;
  approved_version: string;
  approved_env: string[];
  tool_hash: string;
  tools: DiscoveredTool[];
  is_deprecated: boolean;
  needs_reapproval: boolean;
  scopes: ScopeBinding[];
  created_at: string;
  updated_at: string;
}

export interface InstallServerInput {
  id?: string | null;
  name: string;
  tier: "recommended" | "registry_verified" | "custom";
  transport: "stdio" | "http" | "sse";
  command: string;
  args: string[];
  url: string;
  version: string;
  integrity: string;
  declared_env: string[];
  user_env: Record<string, string>;
  secret_env: Record<string, string>;
  headers: Record<string, string>;
  secret_headers: Record<string, string>;
  approve_now: boolean;
}

export interface AuditRow {
  id: number;
  created_at: string;
  session_id: number | null;
  project_id: number | null;
  harness: string;
  server_name: string;
  tool_name: string | null;
  event: string;
  version_or_hash: string;
}

export interface AuditFilter {
  project_id?: number | null;
  session_id?: number | null;
  event?: string | null;
  since?: string | null;
  until?: string | null;
  limit?: number | null;
}

export interface AuditStats {
  row_count: number;
  db_size_bytes: number;
  db_path: string;
  was_reset_from_corruption: boolean;
}

/** @adr ADR-0085.D1 */
export function mcpSyncRegistry(): Promise<RegistryMeta> {
  return invoke("mcp_sync_registry");
}

/** @adr ADR-0085.D1 */
export function mcpListCatalog(query?: string, limit = 25, offset = 0): Promise<CatalogSnapshot> {
  return invoke("mcp_list_catalog", { query: query ?? null, limit, offset });
}

/** @adr ADR-0085.D3 */
export function mcpListInstalled(): Promise<McpServerRecord[]> {
  return invoke("mcp_list_installed");
}

/** @adr ADR-0085.D3 */
export function mcpInstallServer(input: InstallServerInput): Promise<McpServerRecord> {
  return invoke("mcp_install_server", { input });
}

/** @adr ADR-0085.D3 */
export function mcpApproveServer(serverId: string): Promise<McpServerRecord> {
  return invoke("mcp_approve_server", { serverId });
}

/** @adr ADR-0085.D6 */
export function mcpInspectServer(serverId: string): Promise<McpServerRecord> {
  return invoke("mcp_inspect_server", { serverId });
}

/** @adr ADR-0085.D6 */
export function mcpSetToolEnabled(serverId: string, toolName: string, enabled: boolean): Promise<McpServerRecord> {
  return invoke("mcp_set_tool_enabled", { serverId, toolName, enabled });
}

/** @adr ADR-0085.D3 */
export function mcpSetScope(serverId: string, scopeType: "user" | "project" | "team", scopeId: string, enabled: boolean): Promise<McpServerRecord> {
  return invoke("mcp_set_scope", { serverId, scopeType, scopeId, enabled });
}

/** @adr ADR-0085.D3 */
export function mcpUninstallServer(serverId: string): Promise<void> {
  return invoke("mcp_uninstall_server", { serverId });
}

/** @adr ADR-0085.D7 */
export function mcpAuditQuery(filter?: AuditFilter): Promise<AuditRow[]> {
  return invoke("mcp_audit_query", { filter: filter ?? null });
}

/** @adr ADR-0085.D7 */
export function mcpAuditStats(): Promise<AuditStats> {
  return invoke("mcp_audit_stats");
}

/** @adr ADR-0085.D7 */
export function mcpAuditCountToPrune(retentionDays: number | null): Promise<number> {
  return invoke("mcp_audit_count_to_prune", { retentionDays });
}

/** @adr ADR-0085.D7 */
export function mcpAuditPrune(retentionDays: number | null): Promise<number> {
  return invoke("mcp_audit_prune", { retentionDays });
}
