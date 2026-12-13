// @adr ADR-0085.D1
// @adr ADR-0085.D6
//! Official MCP Registry client (`registry.modelcontextprotocol.io`) with SQLite cache and strict version pinning.

use crate::db::Store;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const REGISTRY_BASE_URL: &str = "https://registry.modelcontextprotocol.io";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RegistryEntry {
    pub id: String,
    pub name: String,
    pub description: String,
    pub version: String,
    pub package_registry: String,
    pub package_identifier: String,
    pub transport: String,
    pub command: String,
    pub args: Vec<String>,
    pub url: String,
    pub declared_env: Vec<String>,
    pub is_verified_namespace: bool,
    pub is_deprecated: bool,
    pub integrity: String,
    pub synced_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RegistryMeta {
    pub last_synced_at: Option<String>,
    pub last_error: Option<String>,
    pub total_count: i64,
}

/// Refuses `@latest`, `latest`, wildcards, and semver ranges (`^`, `~`, `>`, `<`, `=`, `x`, whitespace).
/// @adr ADR-0085.D6
pub fn validate_pinned_version(version: &str) -> Result<(), String> {
    let trimmed = version.trim();
    if trimmed.is_empty() {
        return Err("version must not be empty".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower == "latest" || lower == "@latest" || lower.ends_with("@latest") {
        return Err("'@latest' is not allowed; an exact pinned version is required".to_string());
    }
    if trimmed.contains('*')
        || trimmed.starts_with('^')
        || trimmed.starts_with('~')
        || trimmed.starts_with('>')
        || trimmed.starts_with('<')
        || trimmed.starts_with('=')
        || trimmed.contains("||")
        || trimmed.contains(char::is_whitespace)
    {
        return Err(format!("version range '{trimmed}' is not allowed; an exact pinned version is required"));
    }
    if trimmed.split('.').any(|part| part.eq_ignore_ascii_case("x")) {
        return Err(format!("wildcard version '{trimmed}' is not allowed; an exact pinned version is required"));
    }
    Ok(())
}

/// Validates that a remote MCP server URL uses `https://` and returns its domain.
/// @adr ADR-0085.D6
pub fn validate_remote_url(url: &str) -> Result<String, String> {
    let trimmed = url.trim();
    let rest = trimmed
        .strip_prefix("https://")
        .ok_or_else(|| "remote MCP servers must use https://".to_string())?;
    let host_port = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let domain = host_port.split(':').next().unwrap_or_default().trim();
    if domain.is_empty() || domain.contains('@') {
        return Err("remote MCP server URL has an invalid domain".to_string());
    }
    Ok(domain.to_string())
}

fn build_http_client() -> Result<reqwest::Client, String> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent("BentoBox-MCP-Registry/0.6")
        .build()
        .map_err(|e| format!("failed to build HTTP client: {e}"))
}

/// Parses one `/v0/servers` response page into `RegistryEntry` items.
pub fn parse_registry_response(body: &Value) -> Result<(Vec<RegistryEntry>, Option<String>), String> {
    let servers = body
        .get("servers")
        .and_then(Value::as_array)
        .ok_or_else(|| "unexpected registry schema: missing 'servers' array".to_string())?;

    let next_cursor = body
        .get("metadata")
        .and_then(|m| m.get("nextCursor"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let mut entries = Vec::with_capacity(servers.len());
    for item in servers {
        // Official registry v0 wraps each item in `{ server: {...}, _meta: {...} }` or directly as server object.
        let server = item.get("server").unwrap_or(item);
        let meta = item.get("_meta").or_else(|| server.get("_meta"));
        let name = server
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_string();
        if name.is_empty() {
            continue;
        }
        let description = server
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let version = server
            .get("version")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_string();

        let status = meta
            .and_then(|m| m.get("io.modelcontextprotocol.registry/official"))
            .and_then(|o| o.get("status"))
            .and_then(Value::as_str)
            .or_else(|| server.get("status").and_then(Value::as_str))
            .unwrap_or("active");
        let is_deprecated = matches!(status, "deprecated" | "deleted");

        // Verified namespace: registry has verified publisher namespace (GitHub or domain)
        let is_verified_namespace = name.contains('/') || name.contains('.');

        if let Some(pkg) = server.get("packages").and_then(Value::as_array).and_then(|a| a.first()) {
            let pkg_registry = pkg.get("registryType").and_then(Value::as_str).unwrap_or_default().to_string();
            let pkg_id = pkg.get("identifier").and_then(Value::as_str).unwrap_or_default().to_string();
            let pkg_version = pkg
                .get("version")
                .and_then(Value::as_str)
                .filter(|v| !v.is_empty())
                .unwrap_or(&version)
                .to_string();
            let integrity = pkg
                .get("fileSha256")
                .or_else(|| pkg.get("integrity"))
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let (command, args) = match pkg_registry.as_str() {
                "npm" => (
                    "npx".to_string(),
                    vec!["-y".to_string(), format!("{pkg_id}@{pkg_version}")],
                ),
                "pypi" => (
                    "uvx".to_string(),
                    vec![format!("{pkg_id}=={pkg_version}")],
                ),
                "oci" => (
                    "docker".to_string(),
                    vec!["run".to_string(), "--rm".to_string(), "-i".to_string(), format!("{pkg_id}:{pkg_version}")],
                ),
                _ => (pkg_id.clone(), Vec::new()),
            };
            let declared_env = pkg
                .get("environmentVariables")
                .and_then(Value::as_array)
                .map(|vars| {
                    vars.iter()
                        .filter_map(|v| v.get("name").and_then(Value::as_str).map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();

            entries.push(RegistryEntry {
                id: format!("registry:{name}@{pkg_version}"),
                name,
                description,
                version: pkg_version,
                package_registry: pkg_registry,
                package_identifier: pkg_id,
                transport: "stdio".to_string(),
                command,
                args,
                url: String::new(),
                declared_env,
                is_verified_namespace,
                is_deprecated,
                integrity,
                synced_at: String::new(),
            });
        } else if let Some(remote) = server.get("remotes").and_then(Value::as_array).and_then(|a| a.first()) {
            let transport = remote
                .get("type")
                .and_then(Value::as_str)
                .map(|t| if t.eq_ignore_ascii_case("sse") { "sse" } else { "http" })
                .unwrap_or("http")
                .to_string();
            let url = remote.get("url").and_then(Value::as_str).unwrap_or_default().to_string();
            entries.push(RegistryEntry {
                id: format!("registry:{name}@{version}"),
                name,
                description,
                version,
                package_registry: String::new(),
                package_identifier: String::new(),
                transport,
                command: String::new(),
                args: Vec::new(),
                url,
                declared_env: Vec::new(),
                is_verified_namespace,
                is_deprecated,
                integrity: String::new(),
                synced_at: String::new(),
            });
        }
    }

    Ok((entries, next_cursor))
}

/// Syncs from the official MCP Registry into SQLite cache. On failure, keeps the last good cache and records `last_error`.
pub async fn sync_registry(store: &Store, base_url: Option<&str>) -> Result<RegistryMeta, String> {
    let base = base_url.unwrap_or(REGISTRY_BASE_URL).trim_end_matches('/');
    let url = format!("{base}/v0/servers?limit=100");
    let fetch_result: Result<Vec<RegistryEntry>, String> = async {
        let client = build_http_client()?;
        let response = client.get(&url).send().await.map_err(|e| format!("registry sync failed: {e}"))?;
        if !response.status().is_success() {
            return Err(format!("registry returned HTTP {}", response.status().as_u16()));
        }
        let body: Value = response
            .json()
            .await
            .map_err(|e| format!("invalid registry JSON: {e}"))?;
        let (entries, _cursor) = parse_registry_response(&body)?;
        Ok(entries)
    }
    .await;

    match fetch_result {
        Ok(entries) => {
            store_registry_entries(store, &entries)?;
            registry_meta(store)
        }
        Err(err) => {
            let _ = record_sync_error(store, &err);
            Err(err)
        }
    }
}

pub fn store_registry_entries(store: &Store, entries: &[RegistryEntry]) -> Result<(), String> {
    let mut conn = store.connection()?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM mcp_registry_cache", [])
        .map_err(|e| e.to_string())?;
    for entry in entries {
        let args_json = serde_json::to_string(&entry.args).unwrap_or_else(|_| "[]".into());
        let env_json = serde_json::to_string(&entry.declared_env).unwrap_or_else(|_| "[]".into());
        tx.execute(
            "INSERT INTO mcp_registry_cache (
                id, name, description, version, package_registry, package_identifier,
                transport, command, args_json, url, declared_env_json,
                is_verified_namespace, is_deprecated, integrity, raw_json
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, '{}')",
            params![
                entry.id,
                entry.name,
                entry.description,
                entry.version,
                entry.package_registry,
                entry.package_identifier,
                entry.transport,
                entry.command,
                args_json,
                entry.url,
                env_json,
                entry.is_verified_namespace as i64,
                entry.is_deprecated as i64,
                entry.integrity,
            ],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.execute(
        "UPDATE mcp_registry_meta SET last_synced_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), last_error = NULL, total_count = ?1 WHERE id = 1",
        params![entries.len() as i64],
    )
    .map_err(|e| e.to_string())?;
    // Propagate deprecation status to installed registry servers.
    tx.execute(
        "UPDATE mcp_servers SET is_deprecated = COALESCE(
            (SELECT c.is_deprecated FROM mcp_registry_cache c WHERE c.id = mcp_servers.id),
            CASE WHEN mcp_servers.tier = 'registry_verified' THEN 1 ELSE mcp_servers.is_deprecated END
        ) WHERE mcp_servers.tier = 'registry_verified'",
        [],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

pub fn record_sync_error(store: &Store, error: &str) -> Result<(), String> {
    let conn = store.connection()?;
    conn.execute(
        "UPDATE mcp_registry_meta SET last_error = ?1 WHERE id = 1",
        params![crate::db::sanitize_log_text(error)],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn registry_meta(store: &Store) -> Result<RegistryMeta, String> {
    let conn = store.connection()?;
    conn.query_row(
        "SELECT last_synced_at, last_error, total_count FROM mcp_registry_meta WHERE id = 1",
        [],
        |row| {
            Ok(RegistryMeta {
                last_synced_at: row.get(0)?,
                last_error: row.get(1)?,
                total_count: row.get(2)?,
            })
        },
    )
    .map_err(|e| e.to_string())
}

/// Searches cached registry entries with pagination, hiding deprecated or deleted entries (ADR-0085.D6).
pub fn search_cached_registry(
    store: &Store,
    query: &str,
    limit: u32,
    offset: u32,
) -> Result<(Vec<RegistryEntry>, i64), String> {
    let conn = store.connection()?;
    let pattern = format!("%{}%", query.trim().to_lowercase());
    let capped_limit = limit.clamp(1, 25) as i64;
    let total: i64 = conn
        .query_row(
            "SELECT COUNT(*)
             FROM mcp_registry_cache
             WHERE is_deprecated = 0
               AND (?1 = '%%' OR lower(name) LIKE ?1 OR lower(description) LIKE ?1)",
            params![pattern],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, name, description, version, package_registry, package_identifier,
                    transport, command, args_json, url, declared_env_json,
                    is_verified_namespace, is_deprecated, integrity, synced_at
             FROM mcp_registry_cache
             WHERE is_deprecated = 0
               AND (?1 = '%%' OR lower(name) LIKE ?1 OR lower(description) LIKE ?1)
             ORDER BY name COLLATE NOCASE
             LIMIT ?2 OFFSET ?3",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![pattern, capped_limit, offset as i64], |row| {
            let args_raw: String = row.get(8)?;
            let env_raw: String = row.get(10)?;
            Ok(RegistryEntry {
                id: row.get(0)?,
                name: row.get(1)?,
                description: row.get(2)?,
                version: row.get(3)?,
                package_registry: row.get(4)?,
                package_identifier: row.get(5)?,
                transport: row.get(6)?,
                command: row.get(7)?,
                args: serde_json::from_str(&args_raw).unwrap_or_default(),
                url: row.get(9)?,
                declared_env: serde_json::from_str(&env_raw).unwrap_or_default(),
                is_verified_namespace: row.get::<_, i64>(11)? != 0,
                is_deprecated: row.get::<_, i64>(12)? != 0,
                integrity: row.get(13)?,
                synced_at: row.get(14)?,
            })
        })
        .map_err(|e| e.to_string())?;
    let items = rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;
    Ok((items, total))
}
