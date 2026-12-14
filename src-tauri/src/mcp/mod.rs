// @adr ADR-0085.D1
// @adr ADR-0085.D2
// @adr ADR-0085.D3
// @adr ADR-0085.D4
// @adr ADR-0085.D6
//! MCP Catalog, Trust Layers, Scope Resolution, Secret Management, and Audit.

pub mod audit;
pub mod inspect;
pub mod recommended;
pub mod registry;
pub mod secrets;

use crate::db::Store;
use agent_client_protocol::v1::schema::{
    EnvVariable, HttpHeader, McpCapabilities, McpServer, McpServerHttp, McpServerSse, McpServerStdio,
};
use audit::{AuditEventKind, AuditFilter, AuditRow, AuditStats, AuditStore, DEFAULT_RETENTION_DAYS, MAX_AUDIT_ROWS};
use inspect::{DiscoveredTool, compute_tools_hash, inspect_remote_server, inspect_stdio_server, merge_tool_toggles};
use recommended::{RECOMMENDED_SERVERS, RecommendedServer};
use registry::{REGISTRY_BASE_URL, RegistryEntry, RegistryMeta, registry_meta, search_cached_registry, sync_registry, validate_pinned_version, validate_remote_url};
use rusqlite::params;
use secrets::{KeychainSecretStore, SecretStore};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use tauri::State;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SourceTier {
    Recommended,
    RegistryVerified,
    Custom,
}

impl SourceTier {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Recommended => "recommended",
            Self::RegistryVerified => "registry_verified",
            Self::Custom => "custom",
        }
    }

    pub fn from_str(s: &str) -> Result<Self, String> {
        match s {
            "recommended" => Ok(Self::Recommended),
            "registry_verified" => Ok(Self::RegistryVerified),
            "custom" => Ok(Self::Custom),
            other => Err(format!("unknown source tier '{other}'")),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Transport {
    Stdio,
    Http,
    Sse,
}

impl Transport {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Stdio => "stdio",
            Self::Http => "http",
            Self::Sse => "sse",
        }
    }

    pub fn from_str(s: &str) -> Result<Self, String> {
        match s {
            "stdio" => Ok(Self::Stdio),
            "http" => Ok(Self::Http),
            "sse" => Ok(Self::Sse),
            other => Err(format!("unknown transport '{other}'")),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ScopeType {
    User,
    Project,
    Team,
}

impl ScopeType {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::User => "user",
            Self::Project => "project",
            Self::Team => "team",
        }
    }

    pub fn from_str(s: &str) -> Result<Self, String> {
        match s {
            "user" => Ok(Self::User),
            "project" => Ok(Self::Project),
            "team" => Ok(Self::Team),
            other => Err(format!("unknown scope type '{other}'")),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ScopeBinding {
    pub scope_type: String,
    pub scope_id: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpServerRecord {
    pub id: String,
    pub name: String,
    pub tier: String,
    pub transport: String,
    pub command: String,
    pub args: Vec<String>,
    pub url: String,
    pub domain: Option<String>,
    pub version: String,
    pub integrity: String,
    pub declared_env: Vec<String>,
    pub user_env: HashMap<String, String>,
    pub secret_env_keys: Vec<String>,
    pub headers: HashMap<String, String>,
    pub secret_header_keys: Vec<String>,
    pub approved: bool,
    pub approved_command: String,
    pub approved_version: String,
    pub approved_env: Vec<String>,
    pub tool_hash: String,
    pub tools: Vec<DiscoveredTool>,
    pub is_deprecated: bool,
    pub needs_reapproval: bool,
    pub scopes: Vec<ScopeBinding>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct CatalogSnapshot {
    pub source_url: &'static str,
    pub recommended: Vec<RecommendedServer>,
    pub registry: Vec<RegistryEntry>,
    pub total_matching: i64,
    pub limit: u32,
    pub offset: u32,
    pub meta: RegistryMeta,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstallServerInput {
    pub id: Option<String>,
    pub name: String,
    pub tier: String,
    pub transport: String,
    pub command: String,
    pub args: Vec<String>,
    pub url: String,
    pub version: String,
    pub integrity: String,
    pub declared_env: Vec<String>,
    pub user_env: HashMap<String, String>,
    pub secret_env: HashMap<String, String>,
    pub headers: HashMap<String, String>,
    pub secret_headers: HashMap<String, String>,
    pub approve_now: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AttachedServerSummary {
    pub id: String,
    pub name: String,
    pub transport: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkippedServerSummary {
    pub id: String,
    pub name: String,
    pub reason: String,
}

#[derive(Debug)]
pub struct PreparedMcpServers {
    pub mcp_servers: Vec<McpServer>,
    pub attached: Vec<AttachedServerSummary>,
    pub skipped: Vec<SkippedServerSummary>,
    pub audit_warnings: Vec<String>,
}

/// Validates that no argument or version uses `@latest` or a version range.
pub fn validate_server_pin(tier: SourceTier, transport: Transport, version: &str, args: &[String], url: &str) -> Result<(), String> {
    if transport == Transport::Stdio {
        if tier != SourceTier::Custom || !version.trim().is_empty() {
            validate_pinned_version(version)?;
        }
        for arg in args {
            let lower = arg.to_ascii_lowercase();
            if lower.contains("@latest") || lower.ends_with("==latest") || lower.ends_with(":latest") {
                return Err(format!("unpinned '@latest' reference in argument '{arg}' is not allowed"));
            }
        }
    } else {
        validate_remote_url(url)?;
        if !version.trim().is_empty() {
            validate_pinned_version(version)?;
        }
    }
    Ok(())
}

pub fn list_catalog(store: &Store, query: &str, limit: u32, offset: u32) -> Result<CatalogSnapshot, String> {
    let q = query.trim().to_lowercase();
    let recommended = RECOMMENDED_SERVERS
        .iter()
        .filter(|s| {
            q.is_empty()
                || s.name.to_lowercase().contains(&q)
                || s.description.to_lowercase().contains(&q)
        })
        .cloned()
        .collect();
    let capped = limit.clamp(1, 25);
    let (registry, total_matching) = search_cached_registry(store, query, capped, offset)?;
    let meta = registry_meta(store)?;
    Ok(CatalogSnapshot {
        source_url: REGISTRY_BASE_URL,
        recommended,
        registry,
        total_matching,
        limit: capped,
        offset,
        meta,
    })
}

fn current_command_signature(command: &str, args: &[String], url: &str, transport: &str) -> String {
    if transport == "stdio" {
        if args.is_empty() {
            command.to_string()
        } else {
            format!("{command} {}", args.join(" "))
        }
    } else {
        url.to_string()
    }
}

fn allowed_env_key_list(declared: &[String], user_env: &HashMap<String, String>, secret_keys: &[String]) -> Vec<String> {
    let mut keys: HashSet<String> = declared.iter().cloned().collect();
    keys.extend(user_env.keys().cloned());
    keys.extend(secret_keys.iter().cloned());
    let mut sorted: Vec<String> = keys.into_iter().collect();
    sorted.sort();
    sorted
}

pub fn list_installed_servers(store: &Store) -> Result<Vec<McpServerRecord>, String> {
    let conn = store.connection()?;
    let mut stmt = conn
        .prepare(
            "SELECT id, name, tier, transport, command, args_json, url, version, integrity,
                    declared_env_json, user_env_json, secret_env_keys_json,
                    headers_json, secret_header_keys_json,
                    approved, approved_command, approved_version, approved_env_json,
                    tool_hash, tools_json, is_deprecated, created_at, updated_at
             FROM mcp_servers
             ORDER BY name COLLATE NOCASE, created_at ASC",
        )
        .map_err(|e| e.to_string())?;
    let mut records: Vec<McpServerRecord> = stmt
        .query_map([], |row| {
            let transport: String = row.get(3)?;
            let command: String = row.get(4)?;
            let args: Vec<String> = serde_json::from_str(&row.get::<_, String>(5)?).unwrap_or_default();
            let url: String = row.get(6)?;
            let version: String = row.get(7)?;
            let declared_env: Vec<String> = serde_json::from_str(&row.get::<_, String>(9)?).unwrap_or_default();
            let user_env: HashMap<String, String> = serde_json::from_str(&row.get::<_, String>(10)?).unwrap_or_default();
            let secret_env_keys: Vec<String> = serde_json::from_str(&row.get::<_, String>(11)?).unwrap_or_default();
            let headers: HashMap<String, String> = serde_json::from_str(&row.get::<_, String>(12)?).unwrap_or_default();
            let secret_header_keys: Vec<String> = serde_json::from_str(&row.get::<_, String>(13)?).unwrap_or_default();
            let approved = row.get::<_, i64>(14)? != 0;
            let approved_command: String = row.get(15)?;
            let approved_version: String = row.get(16)?;
            let approved_env: Vec<String> = serde_json::from_str(&row.get::<_, String>(17)?).unwrap_or_default();
            let tools: Vec<DiscoveredTool> = serde_json::from_str(&row.get::<_, String>(19)?).unwrap_or_default();
            let cmd_sig = current_command_signature(&command, &args, &url, &transport);
            let env_keys = allowed_env_key_list(&declared_env, &user_env, &secret_env_keys);
            let needs_reapproval = !approved
                || approved_command != cmd_sig
                || approved_version != version
                || approved_env != env_keys;
            let domain = if transport == "stdio" {
                None
            } else {
                validate_remote_url(&url).ok()
            };
            Ok(McpServerRecord {
                id: row.get(0)?,
                name: row.get(1)?,
                tier: row.get(2)?,
                transport,
                command,
                args,
                url,
                domain,
                version,
                integrity: row.get(8)?,
                declared_env,
                user_env,
                secret_env_keys,
                headers,
                secret_header_keys,
                approved,
                approved_command,
                approved_version,
                approved_env,
                tool_hash: row.get(18)?,
                tools,
                is_deprecated: row.get::<_, i64>(20)? != 0,
                needs_reapproval,
                scopes: Vec::new(),
                created_at: row.get(21)?,
                updated_at: row.get(22)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    for record in &mut records {
        let mut scope_stmt = conn
            .prepare("SELECT scope_type, scope_id, enabled FROM mcp_server_scopes WHERE server_id = ?1")
            .map_err(|e| e.to_string())?;
        let scopes = scope_stmt
            .query_map(params![record.id], |row| {
                Ok(ScopeBinding {
                    scope_type: row.get(0)?,
                    scope_id: row.get(1)?,
                    enabled: row.get::<_, i64>(2)? != 0,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        record.scopes = scopes;
    }
    Ok(records)
}

pub fn get_server(store: &Store, id: &str) -> Result<Option<McpServerRecord>, String> {
    Ok(list_installed_servers(store)?.into_iter().find(|s| s.id == id))
}

pub fn install_server(
    store: &Store,
    audit: Option<&AuditStore>,
    secret_store: &dyn SecretStore,
    input: InstallServerInput,
) -> Result<McpServerRecord, String> {
    let tier = SourceTier::from_str(&input.tier)?;
    let transport = Transport::from_str(&input.transport)?;
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err("server name is required".to_string());
    }
    validate_server_pin(tier, transport, &input.version, &input.args, &input.url)?;

    let id = input
        .id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("custom:{}", uuid::Uuid::new_v4().simple()));

    // Store secrets in OS keychain ONLY; SQLite receives only key names.
    let mut secret_env_keys: Vec<String> = input.secret_env.keys().cloned().collect();
    secret_env_keys.sort();
    for (k, v) in &input.secret_env {
        secret_store.set(&id, &format!("env:{k}"), v)?;
    }

    let mut secret_header_keys: Vec<String> = input.secret_headers.keys().cloned().collect();
    secret_header_keys.sort();
    for (k, v) in &input.secret_headers {
        secret_store.set(&id, &format!("header:{k}"), v)?;
    }

    let cmd_sig = current_command_signature(&input.command, &input.args, &input.url, transport.as_str());
    let env_keys = allowed_env_key_list(&input.declared_env, &input.user_env, &secret_env_keys);
    let (approved_command, approved_version, approved_env) = if input.approve_now {
        (cmd_sig, input.version.clone(), env_keys)
    } else {
        (String::new(), String::new(), Vec::new())
    };

    let conn = store.connection()?;
    conn.execute(
        "INSERT INTO mcp_servers (
            id, name, tier, transport, command, args_json, url, version, integrity,
            declared_env_json, user_env_json, secret_env_keys_json,
            headers_json, secret_header_keys_json,
            approved, approved_command, approved_version, approved_env_json
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
         ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            tier = excluded.tier,
            transport = excluded.transport,
            command = excluded.command,
            args_json = excluded.args_json,
            url = excluded.url,
            version = excluded.version,
            integrity = excluded.integrity,
            declared_env_json = excluded.declared_env_json,
            user_env_json = excluded.user_env_json,
            secret_env_keys_json = excluded.secret_env_keys_json,
            headers_json = excluded.headers_json,
            secret_header_keys_json = excluded.secret_header_keys_json,
            approved = excluded.approved,
            approved_command = excluded.approved_command,
            approved_version = excluded.approved_version,
            approved_env_json = excluded.approved_env_json,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        params![
            id,
            name,
            tier.as_str(),
            transport.as_str(),
            input.command,
            serde_json::to_string(&input.args).unwrap_or_else(|_| "[]".into()),
            input.url,
            input.version,
            input.integrity,
            serde_json::to_string(&input.declared_env).unwrap_or_else(|_| "[]".into()),
            serde_json::to_string(&input.user_env).unwrap_or_else(|_| "{}".into()),
            serde_json::to_string(&secret_env_keys).unwrap_or_else(|_| "[]".into()),
            serde_json::to_string(&input.headers).unwrap_or_else(|_| "{}".into()),
            serde_json::to_string(&secret_header_keys).unwrap_or_else(|_| "[]".into()),
            input.approve_now as i64,
            approved_command,
            approved_version,
            serde_json::to_string(&approved_env).unwrap_or_else(|_| "[]".into()),
        ],
    )
    .map_err(|e| e.to_string())?;
    drop(conn);

    if let Some(audit) = audit {
        audit.record_best_effort(None, None, "", &name, None, AuditEventKind::Installed, &input.version);
        if input.approve_now {
            audit.record_best_effort(None, None, "", &name, None, AuditEventKind::Approved, &input.version);
        }
    }

    get_server(store, &id)?.ok_or_else(|| "failed to reload installed MCP server".into())
}

pub fn approve_server(
    store: &Store,
    audit: Option<&AuditStore>,
    server_id: &str,
) -> Result<McpServerRecord, String> {
    let server = get_server(store, server_id)?
        .ok_or_else(|| format!("MCP server '{server_id}' not found"))?;
    let tier = SourceTier::from_str(&server.tier)?;
    let transport = Transport::from_str(&server.transport)?;
    validate_server_pin(tier, transport, &server.version, &server.args, &server.url)?;

    let cmd_sig = current_command_signature(&server.command, &server.args, &server.url, &server.transport);
    let env_keys = allowed_env_key_list(&server.declared_env, &server.user_env, &server.secret_env_keys);
    let conn = store.connection()?;
    conn.execute(
        "UPDATE mcp_servers SET
            approved = 1,
            approved_command = ?2,
            approved_version = ?3,
            approved_env_json = ?4,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1",
        params![
            server_id,
            cmd_sig,
            server.version,
            serde_json::to_string(&env_keys).unwrap_or_else(|_| "[]".into()),
        ],
    )
    .map_err(|e| e.to_string())?;
    drop(conn);

    if let Some(audit) = audit {
        audit.record_best_effort(None, None, "", &server.name, None, AuditEventKind::Approved, &server.version);
    }
    get_server(store, server_id)?.ok_or_else(|| "failed to reload MCP server".into())
}

pub fn save_inspected_tools(
    store: &Store,
    server_id: &str,
    discovered: Vec<DiscoveredTool>,
) -> Result<McpServerRecord, String> {
    let server = get_server(store, server_id)?
        .ok_or_else(|| format!("MCP server '{server_id}' not found"))?;
    let merged = merge_tool_toggles(&server.tools, discovered);
    let hash = compute_tools_hash(&merged);
    let conn = store.connection()?;
    conn.execute(
        "UPDATE mcp_servers SET tools_json = ?2, tool_hash = ?3, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
        params![
            server_id,
            serde_json::to_string(&merged).unwrap_or_else(|_| "[]".into()),
            hash,
        ],
    )
    .map_err(|e| e.to_string())?;
    drop(conn);
    get_server(store, server_id)?.ok_or_else(|| "failed to reload MCP server".into())
}

pub fn set_tool_enabled(
    store: &Store,
    server_id: &str,
    tool_name: &str,
    enabled: bool,
) -> Result<McpServerRecord, String> {
    let mut server = get_server(store, server_id)?
        .ok_or_else(|| format!("MCP server '{server_id}' not found"))?;
    for tool in &mut server.tools {
        if tool.name == tool_name {
            tool.enabled = enabled;
        }
    }
    let hash = compute_tools_hash(&server.tools);
    let conn = store.connection()?;
    conn.execute(
        "UPDATE mcp_servers SET tools_json = ?2, tool_hash = ?3, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
        params![
            server_id,
            serde_json::to_string(&server.tools).unwrap_or_else(|_| "[]".into()),
            hash,
        ],
    )
    .map_err(|e| e.to_string())?;
    drop(conn);
    get_server(store, server_id)?.ok_or_else(|| "failed to reload MCP server".into())
}

pub fn set_server_scope(
    store: &Store,
    audit: Option<&AuditStore>,
    server_id: &str,
    scope_type: &str,
    scope_id: &str,
    enabled: bool,
) -> Result<McpServerRecord, String> {
    let scope = ScopeType::from_str(scope_type)?;
    let server = get_server(store, server_id)?
        .ok_or_else(|| format!("MCP server '{server_id}' not found"))?;
    let normalized_id = if scope == ScopeType::User { "" } else { scope_id.trim() };
    let conn = store.connection()?;
    conn.execute(
        "INSERT INTO mcp_server_scopes (server_id, scope_type, scope_id, enabled)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(server_id, scope_type, scope_id) DO UPDATE SET enabled = excluded.enabled",
        params![server_id, scope.as_str(), normalized_id, enabled as i64],
    )
    .map_err(|e| e.to_string())?;
    drop(conn);

    if !enabled {
        if let Some(audit) = audit {
            audit.record_best_effort(None, None, "", &server.name, None, AuditEventKind::Disabled, &server.version);
        }
    }
    get_server(store, server_id)?.ok_or_else(|| "failed to reload MCP server".into())
}

pub fn uninstall_server(
    store: &Store,
    secret_store: &dyn SecretStore,
    server_id: &str,
) -> Result<(), String> {
    if let Some(server) = get_server(store, server_id)? {
        for key in &server.secret_env_keys {
            let _ = secret_store.delete(server_id, &format!("env:{key}"));
        }
        for key in &server.secret_header_keys {
            let _ = secret_store.delete(server_id, &format!("header:{key}"));
        }
    }
    let conn = store.connection()?;
    conn.execute("DELETE FROM mcp_servers WHERE id = ?1", params![server_id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Resolves ONLY the declared and user-added env keys (plus secret values from OS keychain).
/// Never inherits the user's shell environment (ADR-0085.D6).
pub fn resolve_allowlisted_env(
    server: &McpServerRecord,
    secret_store: &dyn SecretStore,
) -> Result<HashMap<String, String>, String> {
    let mut allowed = HashSet::new();
    for key in &server.declared_env {
        allowed.insert(key.as_str());
    }
    for key in server.user_env.keys() {
        allowed.insert(key.as_str());
    }
    for key in &server.secret_env_keys {
        allowed.insert(key.as_str());
    }

    let mut env = HashMap::new();
    for (k, v) in &server.user_env {
        if allowed.contains(k.as_str()) {
            env.insert(k.clone(), v.clone());
        }
    }
    for k in &server.secret_env_keys {
        if allowed.contains(k.as_str()) {
            if let Some(secret) = secret_store.get(&server.id, &format!("env:{k}"))? {
                env.insert(k.clone(), secret);
            }
        }
    }
    Ok(env)
}

pub fn resolve_allowlisted_headers(
    server: &McpServerRecord,
    secret_store: &dyn SecretStore,
) -> Result<HashMap<String, String>, String> {
    let mut headers = server.headers.clone();
    for k in &server.secret_header_keys {
        if let Some(secret) = secret_store.get(&server.id, &format!("header:{k}"))? {
            headers.insert(k.clone(), secret);
        }
    }
    Ok(headers)
}

/// Selects servers enabled for this session's scope, verifies trust & capability gates,
/// re-inspects tools if an inspector is provided, and builds ACP `McpServer` entries.
pub fn prepare_servers_for_session<F>(
    store: &Store,
    audit: Option<&AuditStore>,
    secret_store: &dyn SecretStore,
    session_id: i64,
    project_id: Option<i64>,
    team_name: Option<&str>,
    is_sub: bool,
    harness: &str,
    caps: &McpCapabilities,
    mut inspector: Option<F>,
) -> Result<PreparedMcpServers, String>
where
    F: FnMut(&McpServerRecord, &HashMap<String, String>, &HashMap<String, String>) -> Result<Vec<DiscoveredTool>, String>,
{
    let all = list_installed_servers(store)?;
    let mut out = PreparedMcpServers {
        mcp_servers: Vec::new(),
        attached: Vec::new(),
        skipped: Vec::new(),
        audit_warnings: Vec::new(),
    };

    let mut record_audit = |server_name: &str, event: AuditEventKind, version_or_hash: &str| {
        if let Some(audit) = audit {
            if let Some(warn) = audit.record_best_effort(
                Some(session_id),
                project_id,
                harness,
                server_name,
                None,
                event,
                version_or_hash,
            ) {
                out.audit_warnings.push(warn);
            }
        }
    };

    let project_str = project_id.map(|id| id.to_string()).unwrap_or_default();
    for server in all {
        let enabled_in_scope = server.scopes.iter().any(|s| {
            if !s.enabled {
                return false;
            }
            if is_sub {
                // Sub-agents ONLY get Team-scoped servers (ADR-0085.D3).
                s.scope_type == "team" && team_name.is_some_and(|t| t == s.scope_id)
            } else {
                s.scope_type == "user"
                    || (s.scope_type == "project" && project_id.is_some() && s.scope_id == project_str)
                    || (s.scope_type == "team" && team_name.is_some_and(|t| t == s.scope_id))
            }
        });
        if !enabled_in_scope {
            continue;
        }

        if server.needs_reapproval {
            let reason = "requires approval (command, version, or env changed)".to_string();
            record_audit(&server.name, AuditEventKind::Skipped, &server.version);
            out.skipped.push(SkippedServerSummary {
                id: server.id,
                name: server.name,
                reason,
            });
            continue;
        }

        let tier = SourceTier::from_str(&server.tier).unwrap_or(SourceTier::Custom);
        let transport = Transport::from_str(&server.transport).unwrap_or(Transport::Stdio);
        if let Err(err) = validate_server_pin(tier, transport, &server.version, &server.args, &server.url) {
            record_audit(&server.name, AuditEventKind::Skipped, &server.version);
            out.skipped.push(SkippedServerSummary {
                id: server.id,
                name: server.name,
                reason: err,
            });
            continue;
        }

        let cap_ok = match transport {
            Transport::Stdio => true,
            Transport::Http => caps.http,
            Transport::Sse => caps.sse,
        };
        if !cap_ok {
            let reason = format!("{harness} does not advertise mcpCapabilities.{}", server.transport);
            record_audit(&server.name, AuditEventKind::Skipped, &server.version);
            out.skipped.push(SkippedServerSummary {
                id: server.id,
                name: server.name,
                reason,
            });
            continue;
        }

        let env = resolve_allowlisted_env(&server, secret_store)?;
        let headers = resolve_allowlisted_headers(&server, secret_store)?;

        if let Some(ref mut inspect_fn) = inspector {
            match inspect_fn(&server, &env, &headers) {
                Ok(fresh_tools) => {
                    let merged = merge_tool_toggles(&server.tools, fresh_tools);
                    let fresh_hash = compute_tools_hash(&merged);
                    if !server.tool_hash.is_empty() && fresh_hash != server.tool_hash {
                        record_audit(&server.name, AuditEventKind::ToolChanged, &fresh_hash);
                        out.skipped.push(SkippedServerSummary {
                            id: server.id,
                            name: server.name,
                            reason: "tool definitions changed; re-approval required".to_string(),
                        });
                        continue;
                    }
                }
                Err(err) => {
                    record_audit(&server.name, AuditEventKind::Skipped, &server.version);
                    out.skipped.push(SkippedServerSummary {
                        id: server.id,
                        name: server.name,
                        reason: format!("tool inspection failed: {err}"),
                    });
                    continue;
                }
            }
        }

        let acp_server = match transport {
            Transport::Stdio => {
                let mut env_vars: Vec<EnvVariable> = env
                    .iter()
                    .map(|(k, v)| EnvVariable::new(k.clone(), v.clone()))
                    .collect();
                env_vars.sort_by(|a, b| a.name.cmp(&b.name));
                McpServer::Stdio(
                    McpServerStdio::new(server.name.clone(), PathBuf::from(&server.command))
                        .args(server.args.clone())
                        .env(env_vars),
                )
            }
            Transport::Http => {
                let mut hdrs: Vec<HttpHeader> = headers
                    .iter()
                    .map(|(k, v)| HttpHeader::new(k.clone(), v.clone()))
                    .collect();
                hdrs.sort_by(|a, b| a.name.cmp(&b.name));
                McpServer::Http(McpServerHttp::new(server.name.clone(), server.url.clone()).headers(hdrs))
            }
            Transport::Sse => {
                let mut hdrs: Vec<HttpHeader> = headers
                    .iter()
                    .map(|(k, v)| HttpHeader::new(k.clone(), v.clone()))
                    .collect();
                hdrs.sort_by(|a, b| a.name.cmp(&b.name));
                McpServer::Sse(McpServerSse::new(server.name.clone(), server.url.clone()).headers(hdrs))
            }
        };

        record_audit(&server.name, AuditEventKind::Attached, &server.version);
        out.attached.push(AttachedServerSummary {
            id: server.id,
            name: server.name,
            transport: server.transport,
            version: server.version,
        });
        out.mcp_servers.push(acp_server);
    }

    Ok(out)
}

// --- Tauri Commands ---

#[tauri::command]
pub async fn mcp_sync_registry(store: State<'_, Store>) -> Result<RegistryMeta, String> {
    sync_registry(store.inner(), None).await
}

#[tauri::command]
pub fn mcp_list_catalog(
    store: State<'_, Store>,
    query: Option<String>,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<CatalogSnapshot, String> {
    list_catalog(
        store.inner(),
        query.as_deref().unwrap_or(""),
        limit.unwrap_or(25),
        offset.unwrap_or(0),
    )
}

#[tauri::command]
pub fn mcp_list_installed(store: State<'_, Store>) -> Result<Vec<McpServerRecord>, String> {
    list_installed_servers(store.inner())
}

#[tauri::command]
pub fn mcp_install_server(
    store: State<'_, Store>,
    audit: State<'_, AuditStore>,
    input: InstallServerInput,
) -> Result<McpServerRecord, String> {
    let secrets = KeychainSecretStore;
    install_server(store.inner(), Some(audit.inner()), &secrets, input)
}

#[tauri::command]
pub fn mcp_approve_server(
    store: State<'_, Store>,
    audit: State<'_, AuditStore>,
    server_id: String,
) -> Result<McpServerRecord, String> {
    approve_server(store.inner(), Some(audit.inner()), &server_id)
}

#[tauri::command]
pub async fn mcp_inspect_server(
    store: State<'_, Store>,
    server_id: String,
) -> Result<McpServerRecord, String> {
    let server = get_server(store.inner(), &server_id)?
        .ok_or_else(|| format!("MCP server '{server_id}' not found"))?;
    let secrets = KeychainSecretStore;
    let env = resolve_allowlisted_env(&server, &secrets)?;
    let headers = resolve_allowlisted_headers(&server, &secrets)?;
    let tools = if server.transport == "stdio" {
        let cmd = server.command.clone();
        let args = server.args.clone();
        tauri::async_runtime::spawn_blocking(move || inspect_stdio_server(&cmd, &args, &env))
            .await
            .map_err(|e| e.to_string())??
    } else {
        inspect_remote_server(&server.url, &headers).await?
    };
    save_inspected_tools(store.inner(), &server_id, tools)
}

#[tauri::command]
pub fn mcp_set_tool_enabled(
    store: State<'_, Store>,
    server_id: String,
    tool_name: String,
    enabled: bool,
) -> Result<McpServerRecord, String> {
    set_tool_enabled(store.inner(), &server_id, &tool_name, enabled)
}

#[tauri::command]
pub fn mcp_set_scope(
    store: State<'_, Store>,
    audit: State<'_, AuditStore>,
    server_id: String,
    scope_type: String,
    scope_id: String,
    enabled: bool,
) -> Result<McpServerRecord, String> {
    set_server_scope(store.inner(), Some(audit.inner()), &server_id, &scope_type, &scope_id, enabled)
}

#[tauri::command]
pub fn mcp_uninstall_server(store: State<'_, Store>, server_id: String) -> Result<(), String> {
    let secrets = KeychainSecretStore;
    uninstall_server(store.inner(), &secrets, &server_id)
}

#[tauri::command]
pub fn mcp_audit_query(audit: State<'_, AuditStore>, filter: Option<AuditFilter>) -> Result<Vec<AuditRow>, String> {
    audit.query(&filter.unwrap_or_default())
}

#[tauri::command]
pub fn mcp_audit_stats(audit: State<'_, AuditStore>) -> Result<AuditStats, String> {
    audit.stats()
}

#[tauri::command]
pub fn mcp_audit_count_to_prune(audit: State<'_, AuditStore>, retention_days: Option<i64>) -> Result<i64, String> {
    audit.count_to_prune(retention_days, MAX_AUDIT_ROWS)
}

#[tauri::command]
pub fn mcp_audit_prune(audit: State<'_, AuditStore>, retention_days: Option<i64>) -> Result<usize, String> {
    audit.prune(retention_days, MAX_AUDIT_ROWS)
}

pub fn default_audit_retention_days(store: &Store) -> Option<i64> {
    match store.get_setting("mcp.audit_retention_days") {
        Ok(Some(val)) => {
            if let Some(days) = val.as_i64() {
                return Some(days);
            }
            if let Some(s) = val.as_str() {
                let trimmed = s.trim();
                if trimmed.eq_ignore_ascii_case("never") {
                    return None;
                }
                return trimmed.parse::<i64>().ok().or(Some(DEFAULT_RETENTION_DAYS));
            }
            Some(DEFAULT_RETENTION_DAYS)
        }
        _ => Some(DEFAULT_RETENTION_DAYS),
    }
}

#[cfg(test)]
#[path = "mcp_test.rs"]
mod tests;
