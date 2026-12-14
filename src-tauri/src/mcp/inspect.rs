// @adr ADR-0085.D6
//! Tool inspection: starts an approved MCP server once, calls `tools/list`, and hashes tool definitions.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::Stdio;
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DiscoveredTool {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
    pub enabled: bool,
}

/// Computes a deterministic SHA-256 hex digest of enabled tools' names, descriptions, and input schemas.
/// @adr ADR-0085.D6
pub fn compute_tools_hash(tools: &[DiscoveredTool]) -> String {
    let mut enabled: Vec<&DiscoveredTool> = tools.iter().filter(|t| t.enabled).collect();
    enabled.sort_by(|a, b| a.name.cmp(&b.name));
    let mut hasher = Sha256::new();
    for tool in enabled {
        hasher.update(tool.name.as_bytes());
        hasher.update(b"\0");
        hasher.update(tool.description.as_bytes());
        hasher.update(b"\0");
        let canonical = canonical_json(&tool.input_schema);
        hasher.update(canonical.as_bytes());
        hasher.update(b"\n");
    }
    hex_encode(&hasher.finalize())
}

fn canonical_json(value: &Value) -> String {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let parts: Vec<String> = keys
                .into_iter()
                .map(|k| format!("{}:{}", serde_json::to_string(k).unwrap_or_default(), canonical_json(&map[k])))
                .collect();
            format!("{{{}}}", parts.join(","))
        }
        Value::Array(arr) => {
            let parts: Vec<String> = arr.iter().map(canonical_json).collect();
            format!("[{}]", parts.join(","))
        }
        other => other.to_string(),
    }
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

/// Resolves a program name against `PATH` so the child can run with `.env_clear()` without inheriting `PATH`.
fn resolve_program(command: &str) -> String {
    let path = std::path::Path::new(command);
    if path.components().count() > 1 {
        return command.to_string();
    }
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            let candidate = dir.join(command);
            if candidate.is_file() {
                return candidate.to_string_lossy().into_owned();
            }
        }
    }
    command.to_string()
}

/// Inspects a stdio MCP server by spawning it with ONLY the allowlisted environment variables.
pub fn inspect_stdio_server(
    command: &str,
    args: &[String],
    env: &HashMap<String, String>,
) -> Result<Vec<DiscoveredTool>, String> {
    let resolved = resolve_program(command);
    let mut cmd = crate::background_command(&resolved);
    cmd.args(args)
        .env_clear()
        .envs(env)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("failed to start MCP server '{command}': {e}"))?;

    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "failed to open stdin for MCP inspection".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "failed to open stdout for MCP inspection".to_string())?;

    let init_req = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": { "name": "bentobox-inspector", "version": "0.6.0" }
        }
    });
    let initialized_notif = json!({
        "jsonrpc": "2.0",
        "method": "notifications/initialized"
    });
    let list_req = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "tools/list",
        "params": {}
    });

    let write_res = (|| -> Result<(), String> {
        writeln!(stdin, "{init_req}").map_err(|e| e.to_string())?;
        writeln!(stdin, "{initialized_notif}").map_err(|e| e.to_string())?;
        writeln!(stdin, "{list_req}").map_err(|e| e.to_string())?;
        stdin.flush().map_err(|e| e.to_string())?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = child.kill();
        let _ = child.wait();
        return Err(format!("MCP inspection write failed: {err}"));
    }
    drop(stdin);

    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        let mut tools_result: Option<Result<Vec<DiscoveredTool>, String>> = None;
        for line in reader.lines() {
            let Ok(line) = line else { break };
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let Ok(msg) = serde_json::from_str::<Value>(trimmed) else {
                continue;
            };
            if msg.get("id").and_then(Value::as_i64) == Some(2) {
                if let Some(err) = msg.get("error") {
                    tools_result = Some(Err(format!("tools/list error: {err}")));
                } else {
                    tools_result = Some(parse_tools_list(&msg["result"]));
                }
                break;
            }
        }
        let _ = tx.send(tools_result.unwrap_or_else(|| Err("server exited before responding to tools/list".into())));
    });

    let outcome = rx
        .recv_timeout(Duration::from_secs(15))
        .map_err(|_| "MCP tool inspection timed out".to_string())
        .and_then(|res| res);

    let _ = child.kill();
    let _ = child.wait();
    outcome
}

/// Inspects an HTTP/SSE MCP server (`https://` required) via JSON-RPC POST.
pub async fn inspect_remote_server(
    url: &str,
    headers: &HashMap<String, String>,
) -> Result<Vec<DiscoveredTool>, String> {
    super::registry::validate_remote_url(url)?;
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let mut init_req = client.post(url).json(&json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": { "name": "bentobox-inspector", "version": "0.6.0" }
        }
    }));
    for (k, v) in headers {
        init_req = init_req.header(k.as_str(), v.as_str());
    }
    let init_resp = init_req
        .send()
        .await
        .map_err(|e| format!("remote MCP initialize failed: {e}"))?;
    if !init_resp.status().is_success() {
        return Err(format!("remote MCP initialize returned HTTP {}", init_resp.status().as_u16()));
    }

    let mut list_req = client.post(url).json(&json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "tools/list",
        "params": {}
    }));
    for (k, v) in headers {
        list_req = list_req.header(k.as_str(), v.as_str());
    }
    let list_resp = list_req
        .send()
        .await
        .map_err(|e| format!("remote MCP tools/list failed: {e}"))?;
    if !list_resp.status().is_success() {
        return Err(format!("remote MCP tools/list returned HTTP {}", list_resp.status().as_u16()));
    }
    let body: Value = list_resp
        .json()
        .await
        .map_err(|e| format!("invalid tools/list JSON: {e}"))?;
    if let Some(err) = body.get("error") {
        return Err(format!("tools/list error: {err}"));
    }
    parse_tools_list(&body["result"])
}

pub fn parse_tools_list(result: &Value) -> Result<Vec<DiscoveredTool>, String> {
    let tools = result
        .get("tools")
        .and_then(Value::as_array)
        .ok_or_else(|| "tools/list response missing 'tools' array".to_string())?;
    let mut out = Vec::with_capacity(tools.len());
    for item in tools {
        let Some(name) = item.get("name").and_then(Value::as_str) else {
            continue;
        };
        let description = item
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let input_schema = item
            .get("inputSchema")
            .cloned()
            .unwrap_or_else(|| json!({"type": "object"}));
        out.push(DiscoveredTool {
            name: name.to_string(),
            description,
            input_schema,
            enabled: true,
        });
    }
    Ok(out)
}

/// Preserves prior per-tool enabled toggles when re-inspecting a server.
pub fn merge_tool_toggles(previous: &[DiscoveredTool], fresh: Vec<DiscoveredTool>) -> Vec<DiscoveredTool> {
    let prev_map: HashMap<&str, bool> = previous.iter().map(|t| (t.name.as_str(), t.enabled)).collect();
    fresh
        .into_iter()
        .map(|mut tool| {
            if let Some(&enabled) = prev_map.get(tool.name.as_str()) {
                tool.enabled = enabled;
            }
            tool
        })
        .collect()
}
