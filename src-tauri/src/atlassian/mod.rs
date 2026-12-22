// @adr ADR-0095.D1
// @adr ADR-0095.D2
// @adr ADR-0095.D3
// @adr ADR-0095.D4
//! Native Atlassian (Jira) REST API integration with OS keychain token storage.

pub(crate) mod adf;

use crate::db::Store;
use crate::mcp::secrets::{KeychainSecretStore, SecretStore};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::time::{Duration, Instant};
use tauri::State;

const SECRET_SERVER_ID: &str = "atlassian";
const SECRET_KEY_TOKEN: &str = "api_token";
const HTTP_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DeploymentType {
    Cloud,
    DataCenter,
}

impl DeploymentType {
    fn from_setting(raw: Option<&str>) -> Self {
        match raw {
            Some("data_center") | Some("dc") => Self::DataCenter,
            _ => Self::Cloud,
        }
    }

    fn as_setting(&self) -> &'static str {
        match self {
            Self::Cloud => "cloud",
            Self::DataCenter => "data_center",
        }
    }

    fn api_prefix(&self) -> &'static str {
        match self {
            Self::Cloud => "/rest/api/3",
            Self::DataCenter => "/rest/api/2",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AtlassianError {
    pub kind: String,
    pub status: Option<u16>,
    pub message: String,
    pub endpoint: String,
    pub retry_after_secs: Option<u64>,
}

impl AtlassianError {
    fn unconfigured() -> Self {
        Self {
            kind: "unconfigured".into(),
            status: None,
            message: "Atlassian credentials are not configured.".into(),
            endpoint: String::new(),
            retry_after_secs: None,
        }
    }

    fn to_err_string(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| self.message.clone())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AtlassianStatus {
    pub configured: bool,
    pub connected: bool,
    pub deployment_type: DeploymentType,
    pub site_url: String,
    pub email: String,
    pub account_name: Option<String>,
    pub last_verified_at: Option<String>,
    pub latency_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JiraIssueSummary {
    pub key: String,
    pub summary: String,
    pub status: String,
    pub status_category: String,
    pub issue_type: String,
    pub priority: Option<String>,
    pub assignee: Option<String>,
    pub updated: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JiraComment {
    pub id: String,
    pub author: String,
    pub body: String,
    pub created: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JiraIssueDetail {
    pub key: String,
    pub summary: String,
    pub status: String,
    pub status_category: String,
    pub issue_type: String,
    pub priority: Option<String>,
    pub reporter: Option<String>,
    pub assignee: Option<String>,
    pub project_key: String,
    pub labels: Vec<String>,
    pub description_markdown: String,
    pub adf_simplified: bool,
    pub comments: Vec<JiraComment>,
    pub created: String,
    pub updated: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveCredentialsRequest {
    pub deployment_type: DeploymentType,
    pub site_url: String,
    pub email: String,
    pub token: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchIssuesRequest {
    pub project_key: Option<String>,
    pub query: Option<String>,
    pub status_category: Option<String>,
    pub exact_status: Option<String>,
    pub assigned_to_me: Option<bool>,
    pub custom_jql: Option<String>,
    pub max_results: Option<u32>,
}

pub(crate) fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub(crate) fn normalize_site_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("Site URL is required".into());
    }
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Site URL must start with https:// or http://".into());
    }
    Ok(trimmed.to_string())
}

pub(crate) fn auth_header(deployment: &DeploymentType, email: &str, token: &str) -> String {
    match deployment {
        DeploymentType::Cloud => format!("Basic {}", base64_encode(format!("{email}:{token}").as_bytes())),
        DeploymentType::DataCenter => format!("Bearer {token}"),
    }
}

pub(crate) fn escape_jql_value(value: &str) -> String {
    value.replace('\\', "\\\\").replace('"', "\\\"")
}

pub(crate) fn build_jql(req: &SearchIssuesRequest) -> String {
    let mut clauses: Vec<String> = Vec::new();
    if let Some(project) = req.project_key.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push(format!("project = \"{}\"", escape_jql_value(project)));
    }
    if req.assigned_to_me == Some(true) {
        clauses.push("assignee = currentUser()".to_string());
    }
    if let Some(status) = req.exact_status.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push(format!("status = \"{}\"", escape_jql_value(status)));
    } else if let Some(cat) = req.status_category.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        match cat {
            "active" => clauses.push("statusCategory != Done".to_string()),
            "new" | "todo" => clauses.push("statusCategory = \"To Do\"".to_string()),
            "indeterminate" | "in_progress" => clauses.push("statusCategory = \"In Progress\"".to_string()),
            "done" => clauses.push("statusCategory = Done".to_string()),
            _ => {}
        }
    }
    if let Some(query) = req.query.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if query.contains('=') || query.contains('~') || query.to_ascii_uppercase().contains(" AND ") || query.to_ascii_uppercase().contains(" OR ") {
            clauses.push(format!("({query})"));
        } else {
            let escaped = escape_jql_value(query);
            clauses.push(format!("(summary ~ \"{escaped}\" OR key = \"{escaped}\")"));
        }
    }
    if let Some(custom) = req.custom_jql.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push(format!("({custom})"));
    }
    let body = if clauses.is_empty() {
        "updated >= -90d".to_string()
    } else {
        clauses.join(" AND ")
    };
    format!("{body} ORDER BY updated DESC")
}

pub(crate) fn extract_unique_statuses(payload: &Value) -> Vec<String> {
    let mut set = BTreeSet::new();
    if let Some(groups) = payload.as_array() {
        for group in groups {
            if let Some(statuses) = group.get("statuses").and_then(Value::as_array) {
                for status in statuses {
                    if let Some(name) = status.get("name").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
                        set.insert(name.to_string());
                    }
                }
            }
        }
    }
    set.into_iter().collect()
}

pub(crate) fn classify_http_error(status: u16, endpoint: &str, body: &str, retry_after_secs: Option<u64>) -> AtlassianError {
    let message = match status {
        401 => "Authentication failed. Your API token or email may be invalid or expired.".to_string(),
        403 => "Access denied by Jira permissions.".to_string(),
        404 => "Requested Jira resource was not found.".to_string(),
        429 => "Rate limited by Jira. Please retry shortly.".to_string(),
        _ => {
            let trimmed = crate::db::sanitize_log_text(body.trim());
            if trimmed.is_empty() {
                format!("Jira returned HTTP {status}.")
            } else {
                trimmed.chars().take(240).collect()
            }
        }
    };
    let kind = match status {
        401 => "auth",
        429 => "rate_limited",
        _ => "http",
    };
    AtlassianError {
        kind: kind.into(),
        status: Some(status),
        message,
        endpoint: endpoint.into(),
        retry_after_secs,
    }
}

fn read_str_setting(store: &Store, key: &str) -> String {
    store
        .setting_value(key)
        .ok()
        .flatten()
        .and_then(|v| v.as_str().map(ToString::to_string))
        .unwrap_or_default()
}

fn load_config(store: &Store) -> (DeploymentType, String, String, Option<String>, Option<String>) {
    let dep = DeploymentType::from_setting(Some(&read_str_setting(store, "atlassian.deployment_type")));
    let site_url = read_str_setting(store, "atlassian.site_url");
    let email = read_str_setting(store, "atlassian.email");
    let account_name = {
        let s = read_str_setting(store, "atlassian.account_name");
        if s.is_empty() { None } else { Some(s) }
    };
    let last_verified_at = {
        let s = read_str_setting(store, "atlassian.last_verified_at");
        if s.is_empty() { None } else { Some(s) }
    };
    (dep, site_url, email, account_name, last_verified_at)
}

fn build_client() -> Result<reqwest::Client, String> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder()
        .user_agent("BentoBox")
        .timeout(HTTP_TIMEOUT)
        .build()
        .map_err(|e| format!("failed to build HTTP client: {e}"))
}

async fn send_request(
    client: &reqwest::Client,
    method: reqwest::Method,
    url: &str,
    endpoint_label: &str,
    auth: &str,
    body: Option<Value>,
) -> Result<(Value, u64), AtlassianError> {
    let started = Instant::now();
    let mut req = client
        .request(method, url)
        .header("Authorization", auth)
        .header("Accept", "application/json");
    if let Some(payload) = body {
        req = req.header("Content-Type", "application/json").body(payload.to_string());
    }
    let resp = req.send().await.map_err(|e| AtlassianError {
        kind: "network".into(),
        status: None,
        message: if e.is_timeout() {
            "Request to Jira timed out.".into()
        } else {
            format!("Couldn’t reach Jira: {}", crate::db::sanitize_log_text(&e.to_string()))
        },
        endpoint: endpoint_label.into(),
        retry_after_secs: None,
    })?;
    let latency = started.elapsed().as_millis() as u64;
    let status = resp.status().as_u16();
    let retry_after_secs = resp
        .headers()
        .get("retry-after")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<u64>().ok());
    let text = resp.text().await.unwrap_or_default();
    if !(200..300).contains(&status) {
        return Err(classify_http_error(status, endpoint_label, &text, retry_after_secs));
    }
    let json: Value = serde_json::from_str(&text).map_err(|e| AtlassianError {
        kind: "http".into(),
        status: Some(status),
        message: format!("Invalid JSON response from Jira: {e}"),
        endpoint: endpoint_label.into(),
        retry_after_secs: None,
    })?;
    Ok((json, latency))
}

fn read_token() -> Result<Option<String>, String> {
    KeychainSecretStore.get(SECRET_SERVER_ID, SECRET_KEY_TOKEN)
}

fn now_iso_utc() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{secs}")
}

#[tauri::command]
pub async fn atlassian_get_status(store: State<'_, Store>) -> Result<AtlassianStatus, String> {
    let (deployment_type, site_url, email, account_name, last_verified_at) = load_config(store.inner());
    let has_token = read_token()?.is_some();
    let configured = !site_url.is_empty() && has_token && (matches!(deployment_type, DeploymentType::DataCenter) || !email.is_empty());
    Ok(AtlassianStatus {
        configured,
        connected: configured && account_name.is_some(),
        deployment_type,
        site_url,
        email,
        account_name,
        last_verified_at,
        latency_ms: None,
    })
}

#[tauri::command]
pub async fn atlassian_test_connection(store: State<'_, Store>) -> Result<AtlassianStatus, String> {
    let (deployment_type, site_url, email, _, _) = load_config(store.inner());
    let token = read_token()?.ok_or_else(|| AtlassianError::unconfigured().to_err_string())?;
    if site_url.is_empty() || (matches!(deployment_type, DeploymentType::Cloud) && email.is_empty()) {
        return Err(AtlassianError::unconfigured().to_err_string());
    }
    let endpoint = format!("{}/myself", deployment_type.api_prefix());
    let url = format!("{site_url}{endpoint}");
    let auth = auth_header(&deployment_type, &email, &token);
    let client = build_client()?;
    let (json, latency_ms) = send_request(&client, reqwest::Method::GET, &url, &format!("GET {endpoint}"), &auth, None)
        .await
        .map_err(|e| e.to_err_string())?;
    let account_name = json
        .get("emailAddress")
        .or_else(|| json.get("displayName"))
        .and_then(Value::as_str)
        .map(ToString::to_string)
        .or_else(|| if !email.is_empty() { Some(email.clone()) } else { None });
    let verified_at = now_iso_utc();
    if let Some(ref name) = account_name {
        let _ = store.inner().setting_set("atlassian.account_name", &Value::String(name.clone()));
    }
    let _ = store.inner().setting_set("atlassian.last_verified_at", &Value::String(verified_at.clone()));
    Ok(AtlassianStatus {
        configured: true,
        connected: true,
        deployment_type,
        site_url,
        email,
        account_name,
        last_verified_at: Some(verified_at),
        latency_ms: Some(latency_ms),
    })
}

#[tauri::command]
pub async fn atlassian_save_credentials(store: State<'_, Store>, req: SaveCredentialsRequest) -> Result<AtlassianStatus, String> {
    let site_url = normalize_site_url(&req.site_url)?;
    let email = req.email.trim().to_string();
    if matches!(req.deployment_type, DeploymentType::Cloud) && email.is_empty() {
        return Err("Account email is required for Jira Cloud.".into());
    }
    let token = match req.token.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(t) => t.to_string(),
        None => read_token()?.ok_or_else(|| "API token is required.".to_string())?,
    };
    let endpoint = format!("{}/myself", req.deployment_type.api_prefix());
    let url = format!("{site_url}{endpoint}");
    let auth = auth_header(&req.deployment_type, &email, &token);
    let client = build_client()?;
    let (json, latency_ms) = send_request(&client, reqwest::Method::GET, &url, &format!("GET {endpoint}"), &auth, None)
        .await
        .map_err(|e| e.to_err_string())?;
    KeychainSecretStore.set(SECRET_SERVER_ID, SECRET_KEY_TOKEN, &token)?;
    let account_name = json
        .get("emailAddress")
        .or_else(|| json.get("displayName"))
        .and_then(Value::as_str)
        .map(ToString::to_string)
        .or_else(|| if !email.is_empty() { Some(email.clone()) } else { None });
    let verified_at = now_iso_utc();
    store.inner().setting_set("atlassian.deployment_type", &Value::String(req.deployment_type.as_setting().into()))?;
    store.inner().setting_set("atlassian.site_url", &Value::String(site_url.clone()))?;
    store.inner().setting_set("atlassian.email", &Value::String(email.clone()))?;
    store.inner().setting_set("atlassian.account_name", &Value::String(account_name.clone().unwrap_or_default()))?;
    store.inner().setting_set("atlassian.last_verified_at", &Value::String(verified_at.clone()))?;
    Ok(AtlassianStatus {
        configured: true,
        connected: true,
        deployment_type: req.deployment_type,
        site_url,
        email,
        account_name,
        last_verified_at: Some(verified_at),
        latency_ms: Some(latency_ms),
    })
}

#[tauri::command]
pub async fn atlassian_disconnect(store: State<'_, Store>) -> Result<(), String> {
    KeychainSecretStore.delete(SECRET_SERVER_ID, SECRET_KEY_TOKEN)?;
    let _ = store.inner().setting_set("atlassian.account_name", &Value::String(String::new()));
    let _ = store.inner().setting_set("atlassian.last_verified_at", &Value::String(String::new()));
    Ok(())
}

#[tauri::command]
pub async fn atlassian_fetch_project_statuses(store: State<'_, Store>, project_key: String) -> Result<Vec<String>, String> {
    let key = project_key.trim().to_ascii_uppercase();
    if key.is_empty() {
        return Err("Project key is required.".into());
    }
    let (deployment_type, site_url, email, _, _) = load_config(store.inner());
    let token = read_token()?.ok_or_else(|| AtlassianError::unconfigured().to_err_string())?;
    let endpoint = format!("{}/project/{key}/statuses", deployment_type.api_prefix());
    let url = format!("{site_url}{endpoint}");
    let auth = auth_header(&deployment_type, &email, &token);
    let client = build_client()?;
    let (json, _) = send_request(&client, reqwest::Method::GET, &url, &format!("GET {endpoint}"), &auth, None)
        .await
        .map_err(|e| e.to_err_string())?;
    let statuses = extract_unique_statuses(&json);
    let _ = store.inner().setting_set("atlassian.default_project", &Value::String(key));
    let _ = store.inner().setting_set("atlassian.cached_statuses", &Value::String(serde_json::to_string(&statuses).unwrap_or_default()));
    Ok(statuses)
}

#[tauri::command]
pub async fn atlassian_search_issues(store: State<'_, Store>, req: SearchIssuesRequest) -> Result<Vec<JiraIssueSummary>, String> {
    let (deployment_type, site_url, email, _, _) = load_config(store.inner());
    let token = read_token()?.ok_or_else(|| AtlassianError::unconfigured().to_err_string())?;
    let jql = build_jql(&req);
    let max_results = req.max_results.unwrap_or(50).clamp(1, 100);
    let (endpoint, payload) = match deployment_type {
        DeploymentType::Cloud => (
            format!("{}/search/jql", deployment_type.api_prefix()),
            json!({
                "jql": jql,
                "maxResults": max_results,
                "fields": ["summary", "status", "issuetype", "priority", "assignee", "updated"]
            }),
        ),
        DeploymentType::DataCenter => (
            format!("{}/search", deployment_type.api_prefix()),
            json!({
                "jql": jql,
                "maxResults": max_results,
                "fields": ["summary", "status", "issuetype", "priority", "assignee", "updated"]
            }),
        ),
    };
    let url = format!("{site_url}{endpoint}");
    let auth = auth_header(&deployment_type, &email, &token);
    let client = build_client()?;
    let (json, _) = send_request(&client, reqwest::Method::POST, &url, &format!("POST {endpoint}"), &auth, Some(payload))
        .await
        .map_err(|e| e.to_err_string())?;
    let issues = json
        .get("issues")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let key = item.get("key").and_then(Value::as_str)?.to_string();
                    let fields = item.get("fields")?;
                    let status_obj = fields.get("status");
                    let status = status_obj.and_then(|s| s.get("name")).and_then(Value::as_str).unwrap_or("Unknown").to_string();
                    let status_category = status_obj
                        .and_then(|s| s.get("statusCategory"))
                        .and_then(|c| c.get("key"))
                        .and_then(Value::as_str)
                        .unwrap_or("undefined")
                        .to_string();
                    Some(JiraIssueSummary {
                        url: format!("{site_url}/browse/{key}"),
                        key,
                        summary: fields.get("summary").and_then(Value::as_str).unwrap_or("").to_string(),
                        status,
                        status_category,
                        issue_type: fields.get("issuetype").and_then(|t| t.get("name")).and_then(Value::as_str).unwrap_or("Issue").to_string(),
                        priority: fields.get("priority").and_then(|p| p.get("name")).and_then(Value::as_str).map(ToString::to_string),
                        assignee: fields.get("assignee").and_then(|a| a.get("displayName")).and_then(Value::as_str).map(ToString::to_string),
                        updated: fields.get("updated").and_then(Value::as_str).unwrap_or("").to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(issues)
}

#[tauri::command]
pub async fn atlassian_get_issue_detail(store: State<'_, Store>, issue_key: String) -> Result<JiraIssueDetail, String> {
    let key = issue_key.trim().to_ascii_uppercase();
    if key.is_empty() {
        return Err("Issue key is required.".into());
    }
    let (deployment_type, site_url, email, _, _) = load_config(store.inner());
    let token = read_token()?.ok_or_else(|| AtlassianError::unconfigured().to_err_string())?;
    let endpoint = format!("{}/issue/{key}", deployment_type.api_prefix());
    let url = format!("{site_url}{endpoint}");
    let auth = auth_header(&deployment_type, &email, &token);
    let client = build_client()?;
    let (json, _) = send_request(&client, reqwest::Method::GET, &url, &format!("GET {endpoint}"), &auth, None)
        .await
        .map_err(|e| e.to_err_string())?;
    let fields = json.get("fields").cloned().unwrap_or(Value::Null);
    let status_obj = fields.get("status");
    let status = status_obj.and_then(|s| s.get("name")).and_then(Value::as_str).unwrap_or("Unknown").to_string();
    let status_category = status_obj
        .and_then(|s| s.get("statusCategory"))
        .and_then(|c| c.get("key"))
        .and_then(Value::as_str)
        .unwrap_or("undefined")
        .to_string();
    let desc = adf::render_description(fields.get("description"));
    let comments = fields
        .get("comment")
        .and_then(|c| c.get("comments"))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .map(|c| {
                    let body = adf::render_description(c.get("body")).markdown;
                    JiraComment {
                        id: c.get("id").and_then(Value::as_str).unwrap_or("").to_string(),
                        author: c.get("author").and_then(|a| a.get("displayName")).and_then(Value::as_str).unwrap_or("Unknown").to_string(),
                        body,
                        created: c.get("created").and_then(Value::as_str).unwrap_or("").to_string(),
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    let labels = fields
        .get("labels")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(Value::as_str).map(ToString::to_string).collect())
        .unwrap_or_default();
    let project_key = fields
        .get("project")
        .and_then(|p| p.get("key"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    Ok(JiraIssueDetail {
        url: format!("{site_url}/browse/{key}"),
        key,
        summary: fields.get("summary").and_then(Value::as_str).unwrap_or("").to_string(),
        status,
        status_category,
        issue_type: fields.get("issuetype").and_then(|t| t.get("name")).and_then(Value::as_str).unwrap_or("Issue").to_string(),
        priority: fields.get("priority").and_then(|p| p.get("name")).and_then(Value::as_str).map(ToString::to_string),
        reporter: fields.get("reporter").and_then(|r| r.get("displayName")).and_then(Value::as_str).map(ToString::to_string),
        assignee: fields.get("assignee").and_then(|a| a.get("displayName")).and_then(Value::as_str).map(ToString::to_string),
        project_key,
        labels,
        description_markdown: desc.markdown,
        adf_simplified: desc.simplified,
        comments,
        created: fields.get("created").and_then(Value::as_str).unwrap_or("").to_string(),
        updated: fields.get("updated").and_then(Value::as_str).unwrap_or("").to_string(),
    })
}

#[tauri::command]
pub async fn atlassian_open_url(store: State<'_, Store>, url: String) -> Result<(), String> {
    let (_, site_url, _, _, _) = load_config(store.inner());
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Only http(s) URLs can be opened.".into());
    }
    if !site_url.is_empty() && !trimmed.starts_with(&site_url) {
        return Err("URL does not match the configured Atlassian site.".into());
    }
    #[cfg(target_os = "macos")]
    {
        crate::background_command("open").arg(trimmed).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        crate::background_command("xdg-open").arg(trimmed).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "windows")]
    {
        crate::background_command("cmd").args(["/C", "start", "", trimmed]).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod atlassian_test;
