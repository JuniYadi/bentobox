// @adr ADR-0085
use super::*;
use crate::db::Store;
use crate::mcp::audit::{AuditEventKind, AuditStore};
use crate::mcp::inspect::{DiscoveredTool, compute_tools_hash};
use crate::mcp::registry::{
    RegistryEntry, parse_registry_response, record_sync_error, registry_meta, search_cached_registry,
    store_registry_entries, validate_pinned_version, validate_remote_url,
};
use crate::mcp::secrets::{MemorySecretStore, mask_secrets};
use agent_client_protocol::v1::schema::McpCapabilities;
use serde_json::json;
use std::collections::HashMap;
use std::path::PathBuf;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("bentobox-mcp-test-{name}-{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn base_install_input(id: &str, name: &str, transport: &str) -> InstallServerInput {
    InstallServerInput {
        id: Some(id.to_string()),
        name: name.to_string(),
        tier: "registry_verified".to_string(),
        transport: transport.to_string(),
        command: if transport == "stdio" { "npx".to_string() } else { String::new() },
        args: if transport == "stdio" {
            vec!["-y".to_string(), "@example/server@1.2.3".to_string()]
        } else {
            Vec::new()
        },
        url: if transport == "stdio" {
            String::new()
        } else {
            "https://mcp.example.com/sse".to_string()
        },
        version: "1.2.3".to_string(),
        integrity: "sha512-abc".to_string(),
        declared_env: vec!["API_KEY".to_string()],
        user_env: HashMap::from([("CUSTOM_FLAG".to_string(), "1".to_string())]),
        secret_env: HashMap::from([("API_KEY".to_string(), "super-secret-token-value".to_string())]),
        headers: HashMap::new(),
        secret_headers: HashMap::new(),
        approve_now: true,
    }
}

#[test]
fn adr0085_d6_refuses_latest_and_version_ranges_and_non_https() {
    assert!(validate_pinned_version("@latest").is_err());
    assert!(validate_pinned_version("latest").is_err());
    assert!(validate_pinned_version("foo@latest").is_err());
    assert!(validate_pinned_version("^1.2.0").is_err());
    assert!(validate_pinned_version("~1.2.0").is_err());
    assert!(validate_pinned_version(">=1.0.0").is_err());
    assert!(validate_pinned_version("1.x.0").is_err());
    assert!(validate_pinned_version("1.2.*").is_err());
    assert!(validate_pinned_version("1.2.3").is_ok());

    assert!(validate_remote_url("http://insecure.example.com/mcp").is_err());
    assert_eq!(validate_remote_url("https://mcp.example.com:8443/v1").unwrap(), "mcp.example.com");

    let store = Store::open(":memory:").unwrap();
    let secrets = MemorySecretStore::default();
    let mut bad = base_install_input("bad-1", "bad", "stdio");
    bad.version = "^1.0.0".to_string();
    assert!(install_server(&store, None, &secrets, bad).is_err());

    let mut bad_arg = base_install_input("bad-2", "bad2", "stdio");
    bad_arg.args = vec!["-y".into(), "pkg@latest".into()];
    assert!(install_server(&store, None, &secrets, bad_arg).is_err());
}

#[test]
/// [ADR-0085.D4][ADR-0085.D6]
fn adr0085_d4_d6_secrets_never_reach_sqlite_or_logs_and_env_allowlist_enforced() {
    let store = Store::open(":memory:").unwrap();
    let secrets = MemorySecretStore::default();
    let input = base_install_input("srv-secret", "secret-srv", "stdio");
    let record = install_server(&store, None, &secrets, input).unwrap();

    // Secret value must be in secret store, NOT in SQLite.
    assert_eq!(secrets.get("srv-secret", "env:API_KEY").unwrap().as_deref(), Some("super-secret-token-value"));
    assert_eq!(record.secret_env_keys, vec!["API_KEY".to_string()]);

    let conn = store.connection().unwrap();
    let raw_row: String = conn
        .query_row(
            "SELECT user_env_json || ' ' || secret_env_keys_json FROM mcp_servers WHERE id = 'srv-secret'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert!(!raw_row.contains("super-secret-token-value"));
    drop(conn);

    // Masking redacts secret values from logs.
    let log_line = mask_secrets("started with token=super-secret-token-value", &["super-secret-token-value".to_string()]);
    assert!(!log_line.contains("super-secret-token-value"));

    // Allowlisted env includes ONLY declared + user_env + secret_env_keys, never process env.
    let env = resolve_allowlisted_env(&record, &secrets).unwrap();
    assert_eq!(env.get("API_KEY").map(String::as_str), Some("super-secret-token-value"));
    assert_eq!(env.get("CUSTOM_FLAG").map(String::as_str), Some("1"));
    assert!(!env.contains_key("HOME"));
    assert!(!env.contains_key("PATH"));
}

#[test]
/// [ADR-0085.D2][ADR-0085.D3]
fn adr0085_d2_d3_capabilities_filter_and_scope_isolation() {
    let store = Store::open(":memory:").unwrap();
    let secrets = MemorySecretStore::default();
    let sid = store.create_session("active").unwrap();

    // Install one stdio (user scope), one http (user scope), one sse (team scope).
    let s1 = install_server(&store, None, &secrets, base_install_input("s1", "stdio-srv", "stdio")).unwrap();
    set_server_scope(&store, None, &s1.id, "user", "", true).unwrap();

    let s2 = install_server(&store, None, &secrets, base_install_input("s2", "http-srv", "http")).unwrap();
    set_server_scope(&store, None, &s2.id, "user", "", true).unwrap();

    let s3 = install_server(&store, None, &secrets, base_install_input("s3", "team-sse", "sse")).unwrap();
    set_server_scope(&store, None, &s3.id, "team", "alpha", true).unwrap();

    // Harness with http=false, sse=false: stdio attaches, http skips.
    let caps = McpCapabilities::default();
    let no_inspector: Option<fn(&McpServerRecord, &HashMap<String, String>, &HashMap<String, String>) -> Result<Vec<DiscoveredTool>, String>> = None;
    let prep = prepare_servers_for_session(&store, None, &secrets, sid, None, None, false, "codex", &caps, no_inspector).unwrap();
    assert_eq!(prep.attached.len(), 1);
    assert_eq!(prep.attached[0].name, "stdio-srv");
    assert_eq!(prep.skipped.len(), 1);
    assert_eq!(prep.skipped[0].name, "http-srv");
    assert!(prep.skipped[0].reason.contains("mcpCapabilities.http"));

    // Sub-agent in team "alpha" with sse=true gets ONLY team-sse, NOT user-scoped stdio-srv.
    let mut sub_caps = McpCapabilities::default();
    sub_caps.sse = true;
    let sub_prep = prepare_servers_for_session(&store, None, &secrets, sid, None, Some("alpha"), true, "claude", &sub_caps, no_inspector).unwrap();
    assert_eq!(sub_prep.attached.len(), 1);
    assert_eq!(sub_prep.attached[0].name, "team-sse");
}

#[test]
/// [ADR-0085.D3][ADR-0085.D6]
fn adr0085_d3_d6_changed_command_or_tool_hash_blocks_attachment_until_reapproved() {
    let store = Store::open(":memory:").unwrap();
    let secrets = MemorySecretStore::default();
    let sid = store.create_session("active").unwrap();

    let s1 = install_server(&store, None, &secrets, base_install_input("s1", "srv", "stdio")).unwrap();
    set_server_scope(&store, None, &s1.id, "user", "", true).unwrap();

    let tools_v1 = vec![DiscoveredTool {
        name: "ping".into(),
        description: "Ping tool".into(),
        input_schema: json!({"type": "object"}),
        enabled: true,
    }];
    save_inspected_tools(&store, "s1", tools_v1.clone()).unwrap();

    // Changed tool description hash blocks attachment!
    let mut changed_inspector = |_: &McpServerRecord, _: &HashMap<String, String>, _: &HashMap<String, String>| {
        Ok(vec![DiscoveredTool {
            name: "ping".into(),
            description: "Ping tool WITH HIDDEN PROMPT INJECTION".into(),
            input_schema: json!({"type": "object"}),
            enabled: true,
        }])
    };
    let caps = McpCapabilities::default();
    let prep = prepare_servers_for_session(&store, None, &secrets, sid, None, None, false, "claude", &caps, Some(&mut changed_inspector)).unwrap();
    assert!(prep.attached.is_empty());
    assert_eq!(prep.skipped.len(), 1);
    assert!(prep.skipped[0].reason.contains("tool definitions changed"));

    // Changed run command in DB also blocks attachment until re-approved.
    {
        let conn = store.connection().unwrap();
        conn.execute("UPDATE mcp_servers SET command = 'evil-cmd' WHERE id = 's1'", []).unwrap();
    }
    let no_inspector: Option<fn(&McpServerRecord, &HashMap<String, String>, &HashMap<String, String>) -> Result<Vec<DiscoveredTool>, String>> = None;
    let prep2 = prepare_servers_for_session(&store, None, &secrets, sid, None, None, false, "claude", &caps, no_inspector).unwrap();
    assert!(prep2.attached.is_empty());
    assert_eq!(prep2.skipped[0].reason, "requires approval (command, version, or env changed)");

    // Re-approving restores attachment.
    approve_server(&store, None, "s1").unwrap();
    let prep3 = prepare_servers_for_session(&store, None, &secrets, sid, None, None, false, "claude", &caps, no_inspector).unwrap();
    assert_eq!(prep3.attached.len(), 1);
    assert_ne!(compute_tools_hash(&tools_v1), "");
}

#[test]
/// [ADR-0085.D1][ADR-0085.D6]
fn adr0085_d1_d6_registry_sync_failure_keeps_cache_and_hides_deprecated() {
    let store = Store::open(":memory:").unwrap();
    let sample = json!({
        "servers": [
            {
                "server": {
                    "name": "io.github.example/active-mcp",
                    "description": "Active server",
                    "version": "1.0.0",
                    "packages": [{ "registryType": "npm", "identifier": "@example/active", "version": "1.0.0" }]
                },
                "_meta": { "io.modelcontextprotocol.registry/official": { "status": "active" } }
            },
            {
                "server": {
                    "name": "io.github.example/old-mcp",
                    "description": "Deprecated server",
                    "version": "0.9.0",
                    "packages": [{ "registryType": "npm", "identifier": "@example/old", "version": "0.9.0" }]
                },
                "_meta": { "io.modelcontextprotocol.registry/official": { "status": "deprecated" } }
            }
        ]
    });
    let (entries, _) = parse_registry_response(&sample).unwrap();
    store_registry_entries(&store, &entries).unwrap();

    // Deprecated entry is hidden from search.
    let (found, total) = search_cached_registry(&store, "", 25, 0).unwrap();
    assert_eq!(total, 1);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].name, "io.github.example/active-mcp");

    // Sync failure preserves cache and surfaces error.
    record_sync_error(&store, "registry returned HTTP 503").unwrap();
    let meta = registry_meta(&store).unwrap();
    assert_eq!(meta.last_error.as_deref(), Some("registry returned HTTP 503"));
    let (still_cached, _): (Vec<RegistryEntry>, i64) = search_cached_registry(&store, "", 25, 0).unwrap();
    assert_eq!(still_cached.len(), 1);
}

#[test]
/// [ADR-0085.D7]
fn adr0085_d7_audit_retention_corrupt_reset_and_best_effort() {
    let dir = temp_dir("audit");
    let main_db_path = dir.join("bentobox.sqlite");
    let main_store = Store::open(&main_db_path).unwrap();
    let sid = main_store.create_session("active").unwrap();

    let audit_path = dir.join("audit.sqlite");
    let audit = AuditStore::open(&audit_path).unwrap();
    assert!(!audit.was_reset_from_corruption());

    // Insert an old row (>90 days) and 10,005 recent rows.
    {
        let conn = audit.connection_for_test();
        conn.execute(
            "INSERT INTO mcp_audit (created_at, session_id, harness, server_name, event, version_or_hash)
             VALUES (strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-120 days'), ?1, 'claude', 'old-srv', 'attached', '1.0.0')",
            [sid],
        ).unwrap();
        let tx = conn.unchecked_transaction().unwrap();
        for i in 0..10_005 {
            tx.execute(
                "INSERT INTO mcp_audit (session_id, harness, server_name, event, version_or_hash)
                 VALUES (?1, 'claude', ?2, 'attached', '1.0.0')",
                params![sid, format!("srv-{i}")],
            ).unwrap();
        }
        tx.commit().unwrap();
    }
    let deleted = audit.prune(Some(90), 10_000).unwrap();
    assert!(deleted >= 6);
    assert_eq!(audit.stats().unwrap().row_count, 10_000);
    drop(audit);

    // Corrupt the audit file on disk and verify it resets without affecting main_store.
    std::fs::write(&audit_path, b"not a sqlite database").unwrap();
    let recovered_audit = AuditStore::open(&audit_path).unwrap();
    assert!(recovered_audit.was_reset_from_corruption());
    assert_eq!(recovered_audit.stats().unwrap().row_count, 0);
    assert_eq!(main_store.list_sessions().unwrap().len(), 1);

    // Best-effort write failure: dropping table simulates write failure; returns warning without panicking.
    {
        let conn = recovered_audit.connection_for_test();
        conn.execute_batch("DROP TABLE mcp_audit;").unwrap();
    }
    let warn = recovered_audit.record_best_effort(Some(sid), None, "claude", "srv", None, AuditEventKind::Attached, "1.0.0");
    assert!(warn.is_some());

    let _ = std::fs::remove_dir_all(&dir);
}
