// @adr ADR-0001.D1
// @adr ADR-0021.D1
// @adr ADR-0022.D1
// @adr ADR-0030.D3
// @adr ADR-0045.D1
use agent_client_protocol::{AcpAgent, AcpAgentConfig, Agent, Client, schema::ProtocolVersion};
use agent_client_protocol::v1::schema::{
    ClientCapabilities, Implementation, InitializeRequest, NewSessionRequest,
    SessionConfigKind, SessionConfigOption, SessionConfigOptionCategory, SessionConfigSelectOptions,
};
use crate::db::Store;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::ffi::{OsStr, OsString};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::State;
use tokio::sync::broadcast;

/// The actual protocol used by an integration, not a synthetic ACP facade.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransportKind {
    Acp,
    NativeProcess,
}

/// Unknown capabilities are represented by `None`, not by an assertion of support.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Features {
    pub session_lifecycle: Option<bool>,
    pub events: Option<bool>,
    pub tool_permissions: Option<bool>,
    pub cancellation: Option<bool>,
    pub resume_history: Option<bool>,
    pub usage_context: Option<bool>,
}

impl Features {
    pub(crate) const UNKNOWN: Self = Self {
        session_lifecycle: None,
        events: None,
        tool_permissions: None,
        cancellation: None,
        resume_history: None,
        usage_context: None,
    };
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CapabilityDescriptor {
    pub harness_id: String,
    pub display_name: String,
    pub executable: String,
    pub transport: TransportKind,
    /// Arguments used to start the transport, before any session-specific arguments.
    pub transport_args: Vec<String>,
    /// None means the installed binary's version or capability has not been established.
    pub binary_version: Option<String>,
    pub models: Option<Vec<String>>,
    pub effort_levels: Option<Vec<String>>,
    pub features: Features,
    pub known_limitations: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DetectedHarness {
    pub capabilities: CapabilityDescriptor,
    pub executable_path: PathBuf,
    pub runnable: bool,
    pub launch_note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct CustomHarness { pub id: String, pub name: String, pub command: String, pub args: Vec<String> }

impl CustomHarness {
    pub(crate) fn valid(&self) -> bool {
        self.id.starts_with("custom-") && self.id.len() > 7 && self.id.len() <= 80 && self.id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            && !self.name.trim().is_empty() && self.name.len() <= 128 && !self.command.trim().is_empty() && self.command.len() <= 4096 && !self.command.contains('\0')
            && self.args.len() <= 64 && self.args.iter().all(|arg| arg.len() <= 4096 && !arg.contains('\0'))
    }
}

fn custom_launch(item: &CustomHarness, path: &OsStr) -> Option<LaunchSpec> {
    let candidate = Path::new(&item.command);
    let program = if candidate.is_absolute() && is_executable(candidate) { candidate.to_owned() } else { find_executable(&item.command, path)? };
    Some(LaunchSpec { program, args: item.args.clone() })
}

pub(crate) fn custom_launch_for(store: &Store, id: &str, path: &OsStr) -> Result<Option<LaunchSpec>, String> {
    Ok(store.verified_custom_harnesses()?.iter().find(|item| item.id == id).and_then(|item| custom_launch(item, path)))
}

fn detect_custom(store: &Store, path: &OsStr) -> Result<Vec<DetectedHarness>, String> {
    Ok(store.verified_custom_harnesses()?.into_iter().filter_map(|item| {
        let spec = custom_launch(&item, path)?;
        let version = probe_version(&spec.program);
        Some(DetectedHarness { capabilities: CapabilityDescriptor { harness_id: item.id, display_name: item.name, executable: item.command, transport: TransportKind::Acp, transport_args: item.args, binary_version: version, models: None, effort_levels: None, features: Features::UNKNOWN, known_limitations: vec!["Capabilities have not been verified".into()] }, executable_path: spec.program, runnable: true, launch_note: None })
    }).collect())
}

/// @adr ADR-0021.D1
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelOption {
    pub id: String,
    pub name: String,
}

/// @adr ADR-0022.D1
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct EffortOption {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
}

/// @adr ADR-0022.D1
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EffortCatalog {
    pub config_id: String,
    pub kind: String,
    pub options: Vec<EffortOption>,
    pub current: Option<String>,
}

/// @adr ADR-0021.D1
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelCatalog {
    #[serde(default)]
    pub cached_at: Option<u64>,
    pub models: Vec<ModelOption>,
    pub current_model: Option<String>,
    #[serde(default)]
    pub effort: Option<EffortCatalog>,
    pub status: String,
    pub note: Option<String>,
}

const MODEL_CACHE_TTL_SECS: u64 = 24 * 60 * 60;

const PROBE_TIMEOUT: Duration = Duration::from_secs(90);

#[derive(Clone)]
enum FlightOutcome {
    Success(ModelCatalog),
    Failed(String),
}

static FLIGHTS: std::sync::LazyLock<Mutex<HashMap<String, broadcast::Sender<FlightOutcome>>>> =
    std::sync::LazyLock::new(|| Mutex::new(HashMap::new()));

struct TempDirGuard(PathBuf);
impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// @adr ADR-0021.D1
pub(crate) fn parse_model_catalog(configs: Option<&[SessionConfigOption]>) -> Option<(Vec<ModelOption>, Option<String>)> {
    let configs = configs?;
    let model_cfg = configs.iter().find(|cfg| cfg.category == Some(SessionConfigOptionCategory::Model))?;
    let SessionConfigKind::Select(select) = &model_cfg.kind else { return None; };
    let mut models = Vec::new();
    match &select.options {
        SessionConfigSelectOptions::Ungrouped(opts) => {
            for opt in opts {
                models.push(ModelOption {
                    id: opt.value.0.to_string(),
                    name: opt.name.clone(),
                });
            }
        }
        SessionConfigSelectOptions::Grouped(groups) => {
            for group in groups {
                for opt in &group.options {
                    models.push(ModelOption {
                        id: opt.value.0.to_string(),
                        name: opt.name.clone(),
                    });
                }
            }
        }
        _ => {}
    }
    let current_model = if select.current_value.0.is_empty() {
        None
    } else {
        Some(select.current_value.0.to_string())
    };
    Some((models, current_model))
}

/// @adr ADR-0022.D1
pub(crate) fn parse_effort_catalog(configs: Option<&[SessionConfigOption]>) -> Option<EffortCatalog> {
    let config = configs?.iter().find(|cfg| cfg.category == Some(SessionConfigOptionCategory::ThoughtLevel))?;
    let (kind, options, current) = match &config.kind {
        SessionConfigKind::Select(select) => {
            let opts: Vec<_> = match &select.options {
                SessionConfigSelectOptions::Ungrouped(opts) => opts.iter().collect(),
                SessionConfigSelectOptions::Grouped(groups) => groups.iter().flat_map(|group| group.options.iter()).collect(),
                _ => Vec::new(),
            };
            ("select", opts.into_iter().map(|opt| EffortOption { id: opt.value.0.to_string(), name: opt.name.clone(), description: opt.description.clone() }).collect(), Some(select.current_value.0.to_string()))
        }
        SessionConfigKind::Boolean(boolean) => ("boolean", Vec::new(), Some(boolean.current_value.to_string())),
        _ => return None,
    };
    Some(EffortCatalog { config_id: config.id.0.to_string(), kind: kind.into(), options, current })
}

/// @adr ADR-0021.D1
pub(crate) fn model_cache_key(harness: &str, binary_version: Option<&str>) -> String {
    let version = binary_version.unwrap_or("unknown");
    format!("acp_models_v2:{harness}:{version}")
}

/// @adr ADR-0021.D1
pub(crate) fn read_cached_model_catalog(store: &Store, harness: &str, binary_version: Option<&str>) -> Option<ModelCatalog> {
    let key = model_cache_key(harness, binary_version);
    let val = store.capability(&key).ok().flatten()?;
    serde_json::from_value(val).ok()
}

#[cfg(test)]
/// @adr ADR-0021.D1
pub(crate) fn write_cached_model_catalog(store: &Store, harness: &str, binary_version: Option<&str>, catalog: &ModelCatalog) {
    if (catalog.status == "ready" && !catalog.models.is_empty()) || catalog.status == "unadvertised" {
        let key = model_cache_key(harness, binary_version);
        if let Ok(val) = serde_json::to_value(catalog) {
            let _ = store.set_capability(&key, &val);
        }
    }
}

pub(crate) fn catalog_generation(store: &Store, harness: &str) -> Result<u64, String> {
    Ok(store.capability(&format!("acp_models_generation:{harness}"))?.and_then(|value| value.as_u64()).unwrap_or(0))
}

pub(crate) fn cache_probe_if_current(store: &Store, harness: &str, version: Option<&str>, generation: u64, catalog: &ModelCatalog) -> Result<(), String> {
    if !((catalog.status == "ready" && !catalog.models.is_empty()) || catalog.status == "unadvertised") { return Ok(()); }
    let key = model_cache_key(harness, version);
    let generation_key = format!("acp_models_generation:{harness}");
    let mut catalog = catalog.clone();
    if catalog.cached_at.is_none() { catalog.cached_at = Some(now_secs()); }
    let value = serde_json::to_string(&catalog).map_err(|e| e.to_string())?;
    store.connection()?.execute("INSERT INTO capability_cache (key, value) SELECT ?1, ?2 WHERE COALESCE((SELECT CAST(value AS INTEGER) FROM capability_cache WHERE key = ?3), 0) = ?4 ON CONFLICT(key) DO UPDATE SET value = excluded.value", rusqlite::params![key, value, generation_key, generation]).map_err(|e| e.to_string())?;
    Ok(())
}

fn now_secs() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs() }

fn cached_catalogs(store: &Store) -> Result<HashMap<String, ModelCatalog>, String> {
    let conn = store.connection()?;
    let mut stmt = conn.prepare("SELECT key, value FROM capability_cache WHERE key LIKE 'acp_models_v2:%'").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))).map_err(|e| e.to_string())?;
    let mut catalogs: HashMap<String, ModelCatalog> = HashMap::new();
    for row in rows {
        let (key, value) = row.map_err(|e| e.to_string())?;
        let Some((harness, _)) = key.trim_start_matches("acp_models_v2:").rsplit_once(':') else { continue; };
        let Ok(catalog) = serde_json::from_str::<ModelCatalog>(&value) else { continue; };
        if catalogs.get(harness).map_or(true, |old| catalog.cached_at.unwrap_or(0) > old.cached_at.unwrap_or(0)) { catalogs.insert(harness.to_string(), catalog); }
    }
    Ok(catalogs)
}

fn cache_is_fresh(catalog: &ModelCatalog) -> bool {
    catalog.cached_at.is_some_and(|time| now_secs().checked_sub(time).is_some_and(|age| age < MODEL_CACHE_TTL_SECS))
}

#[tauri::command]
pub fn agent_cached_models(store: State<'_, Store>) -> Result<HashMap<String, ModelCatalog>, String> {
    visible_cached_catalogs(store.inner())
}

/// Catalogs worth showing at startup. Expired `ready`/`unadvertised` catalogs stay visible (the frontend refreshes them
/// in the background) so models never vanish just because the 24h TTL elapsed; invalidated entries are already gone
/// because cache keys embed the binary version and writes are gated on the generation counter.
/// @adr ADR-0021.D1
fn visible_cached_catalogs(store: &Store) -> Result<HashMap<String, ModelCatalog>, String> {
    Ok(cached_catalogs(store)?.into_iter().filter(|(_, catalog)| catalog.status == "ready" || catalog.status == "unadvertised").collect())
}

struct FlightGuard {
    harness: String,
}

impl Drop for FlightGuard {
    fn drop(&mut self) {
        let mut flights = FLIGHTS.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        flights.remove(&self.harness);
    }
}

/// @adr ADR-0021.D1
pub async fn list_models_with(
    store: Store,
    harness: String,
    refresh: bool,
    probe_timeout: Duration,
    path_os: Option<OsString>,
) -> Result<ModelCatalog, String> {
    if !refresh {
        // Stale-while-revalidate: an expired catalog is still usable, so show it now and refresh behind the scenes
        // instead of making the user wait for a full ACP probe.
        let cached = cached_catalogs(&store)?.remove(&harness);
        if let Some(catalog) = cached.filter(|c| !cache_is_fresh(c) && c.cached_at.is_some() && (c.status == "ready" || c.status == "unadvertised")) {
            let (store, harness) = (store.clone(), harness.clone());
            tauri::async_runtime::spawn(async move { let _ = list_models_probe(store, harness, true, probe_timeout, path_os).await; });
            return Ok(catalog);
        }
    }
    list_models_probe(store, harness, refresh, probe_timeout, path_os).await
}

async fn list_models_probe(
    store: Store,
    harness: String,
    refresh: bool,
    probe_timeout: Duration,
    path_os: Option<OsString>,
) -> Result<ModelCatalog, String> {
    let stale = cached_catalogs(&store)?.remove(&harness);
    if !refresh { if let Some(catalog) = stale.as_ref().filter(|c| cache_is_fresh(c)) { return Ok(catalog.clone()); } }
    let generation = catalog_generation(&store, &harness)?;
    let flight_key = format!("{harness}:{generation}");
    let overrides = store.harness_overrides()?;
    let path_val = path_os.or_else(|| std::env::var_os("PATH")).unwrap_or_default();
    let path_detect = path_val.clone();
    let overrides_detect = overrides.clone();
    let detect_store = store.clone();
    let requested = harness.clone();
    let harness_info = tauri::async_runtime::spawn_blocking(move || {
        if let Some(adapter) = CapabilityRegistry::get(&requested) { return Ok::<Option<DetectedHarness>, String>(adapter.detect(&path_detect, &overrides_detect)); }
        let item = detect_store.verified_custom_harnesses()?.into_iter().find(|item| item.id == requested);
        Ok(item.and_then(|item| {
            let spec = custom_launch(&item, &path_detect)?;
            Some(DetectedHarness { capabilities: CapabilityDescriptor { harness_id: item.id, display_name: item.name, executable: item.command, transport: TransportKind::Acp, transport_args: item.args, binary_version: probe_version(&spec.program), models: None, effort_levels: None, features: Features::UNKNOWN, known_limitations: vec!["Capabilities have not been verified".into()] }, executable_path: spec.program, runnable: true, launch_note: None })
        }))
    }).await.map_err(|e| e.to_string())??;

    let Some(detected_harness) = harness_info else {
        if !refresh { if let Some(cached) = stale { return Ok(cached); } }
        return Ok(ModelCatalog { cached_at: None,
            models: Vec::new(),
            current_model: None,
            effort: None,
            status: "unavailable".into(),
            note: Some("harness unknown or not detected".into()),
        });
    };

    if detected_harness.capabilities.transport != TransportKind::Acp || !detected_harness.runnable {
        if !refresh { if let Some(cached) = stale { return Ok(cached); } }
        return Ok(ModelCatalog { cached_at: None,
            models: Vec::new(),
            current_model: None,
            effort: None,
            status: "unavailable".into(),
            note: Some(detected_harness.launch_note.unwrap_or_else(|| "harness is not runnable via ACP".into())),
        });
    }

    let binary_version = detected_harness.capabilities.binary_version.clone();

    let (tx, mut rx, _leader_guard) = {
        let mut flights = FLIGHTS.lock().map_err(|_| "flights lock poisoned")?;
        if let Some(existing) = flights.get(&flight_key) {
            (existing.clone(), existing.subscribe(), None)
        } else {
            let (sender, receiver) = broadcast::channel(1);
            flights.insert(flight_key.clone(), sender.clone());
            let guard = FlightGuard { harness: flight_key };
            (sender, receiver, Some(guard))
        }
    };

    if _leader_guard.is_none() {
        return match rx.recv().await {
            Ok(FlightOutcome::Success(catalog)) => Ok(catalog),
            Ok(FlightOutcome::Failed(err)) => Err(err),
            Err(_) => Err("concurrent probe disconnected".into()),
        };
    }

    let spec = match launch_spec(&harness, &path_val, &overrides) { Some(spec) => Some(spec), None => custom_launch_for(&store, &harness, &path_val)? };
    let probe_res = probe_harness_catalog(&harness, spec, probe_timeout).await.map(|mut catalog| {
        if catalog.status == "ready" || catalog.status == "unadvertised" { catalog.cached_at = Some(now_secs()); }
        catalog
    });
    let probe_res = if !refresh && !matches!(&probe_res, Ok(c) if c.status == "ready" || c.status == "unadvertised") {
        stale.map(Ok).unwrap_or(probe_res)
    } else { probe_res };
    drop(_leader_guard);

    match &probe_res {
        Ok(catalog) => {
            if cache_is_fresh(catalog) { cache_probe_if_current(&store, &harness, binary_version.as_deref(), generation, catalog)?; }
            let _ = tx.send(FlightOutcome::Success(catalog.clone()));
            Ok(catalog.clone())
        }
        Err(err) => {
            let _ = tx.send(FlightOutcome::Failed(err.clone()));
            Err(err.clone())
        }
    }
}

async fn probe_harness_catalog(harness: &str, spec: Option<LaunchSpec>, timeout: Duration) -> Result<ModelCatalog, String> {
    let spec = match spec {
        Some(s) => s,
        None => {
            return Ok(ModelCatalog { cached_at: None,
                models: Vec::new(),
                current_model: None,
                effort: None,
                status: "unavailable".into(),
                note: Some("launch spec not available".into()),
            });
        }
    };

    let temp_dir = std::env::temp_dir().join(format!("bentobox-probe-{}-{}-{}", harness, std::process::id(), uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&temp_dir).map_err(|e| e.to_string())?;
    let _temp_guard = TempDirGuard(temp_dir.clone());

    let probe_fut = async {
        let agent = AcpAgent::new(AcpAgentConfig::new(spec.program).args(spec.args));
        let outcome_cell = Arc::new(Mutex::new(None));
        let out_ref = outcome_cell.clone();
        let cwd = temp_dir.clone();

        let connection = Client.v1().connect_with(agent, move |conn: agent_client_protocol::v1::ConnectionTo<Agent>| async move {
            let init = match conn.send_request(
                InitializeRequest::new(ProtocolVersion::V1)
                    .client_info(Implementation::new("bentobox-probe", "0.1.0"))
                    .client_capabilities(ClientCapabilities::default().terminal(false)),
            ).block_task().await {
                Ok(res) => res,
                Err(err) => {
                    *out_ref.lock().unwrap() = Some(ModelCatalog { cached_at: None,
                        models: Vec::new(),
                        current_model: None,
                        effort: None,
                        status: "unavailable".into(),
                        note: Some(err.to_string()),
                    });
                    return Ok(());
                }
            };

            let session_res = conn.send_request(NewSessionRequest::new(cwd)).block_task().await;
            match session_res {
                Ok(session) => {
                    let effort = parse_effort_catalog(session.config_options.as_deref());
                    if let Some((models, current_model)) = parse_model_catalog(session.config_options.as_deref()) {
                        if models.is_empty() {
                            *out_ref.lock().unwrap() = Some(ModelCatalog { cached_at: None,
                                models: Vec::new(),
                                current_model: None,
                                effort: effort.clone(),
                                status: "unadvertised".into(),
                                note: None,
                            });
                        } else {
                            *out_ref.lock().unwrap() = Some(ModelCatalog { cached_at: None,
                                models,
                                current_model,
                                effort: effort.clone(),
                                status: "ready".into(),
                                note: None,
                            });
                        }
                    } else {
                        *out_ref.lock().unwrap() = Some(ModelCatalog { cached_at: None,
                            models: Vec::new(),
                            current_model: None,
                            effort,
                            status: "unadvertised".into(),
                            note: None,
                        });
                    }
                }
                Err(err) => {
                    if err.code == agent_client_protocol::ErrorCode::AUTH_REQUIRED && !init.auth_methods.is_empty() {
                        *out_ref.lock().unwrap() = Some(ModelCatalog { cached_at: None,
                            models: Vec::new(),
                            current_model: None,
                            effort: None,
                            status: "auth_required".into(),
                            note: Some(err.message.to_string()),
                        });
                    } else {
                        *out_ref.lock().unwrap() = Some(ModelCatalog { cached_at: None,
                            models: Vec::new(),
                            current_model: None,
                            effort: None,
                            status: "unavailable".into(),
                            note: Some(err.to_string()),
                        });
                    }
                }
            }
            Ok::<(), agent_client_protocol::Error>(())
        });

        let _ = connection.await;
        let res = outcome_cell.lock().unwrap().take().unwrap_or_else(|| ModelCatalog { cached_at: None,
            models: Vec::new(),
            current_model: None,
            effort: None,
            status: "unavailable".into(),
            note: Some("probe connection closed prematurely".into()),
        });
        Ok::<ModelCatalog, String>(res)
    };

    match tokio::time::timeout(timeout, probe_fut).await {
        Ok(res) => res,
        Err(_) => Ok(ModelCatalog { cached_at: None,
            models: Vec::new(),
            current_model: None,
            effort: None,
            status: "timeout".into(),
            note: Some("model probe timed out".into()),
        }),
    }
}

/// @adr ADR-0021.D1
#[tauri::command]
pub async fn agent_list_models(
    store: State<'_, Store>,
    harness: String,
    refresh: Option<bool>,
) -> Result<ModelCatalog, String> {
    list_models_with(store.inner().clone(), harness, refresh.unwrap_or(false), PROBE_TIMEOUT, None).await
}

/// Transport adapters declare their integration without manufacturing protocol events.
pub trait AgentAdapter {
    fn capabilities(&self) -> CapabilityDescriptor;

    fn detect(&self, path: &OsStr, overrides: &crate::harness_paths::HarnessOverrides) -> Option<DetectedHarness> {
        let mut capabilities = self.capabilities();
        let id = &capabilities.harness_id;
        let executable_path = resolve_path(id, crate::harness_paths::PathKind::Executable, &capabilities.executable, path, overrides)?;
        capabilities.binary_version = probe_version(&executable_path);
        let adapter = matches!(id.as_str(), "claude" | "codex");
        let launcher_available = !adapter || resolve_path(id, crate::harness_paths::PathKind::Launcher, "npx", path, overrides).is_some();
        let runnable = capabilities.transport == TransportKind::Acp && launcher_available;
        let launch_note = adapter.then(|| "Downloads the adapter with npx on first use".to_string());
        Some(DetectedHarness {
            capabilities,
            executable_path,
            runnable,
            launch_note,
        })
    }
}

struct DeclaredAdapter {
    id: &'static str,
    name: &'static str,
    executable: &'static str,
    transport: TransportKind,
    transport_args: &'static [&'static str],
}

impl AgentAdapter for DeclaredAdapter {
    fn capabilities(&self) -> CapabilityDescriptor {
        CapabilityDescriptor {
            harness_id: self.id.into(),
            display_name: self.name.into(),
            executable: self.executable.into(),
            transport: self.transport,
            transport_args: self
                .transport_args
                .iter()
                .map(|arg| (*arg).into())
                .collect(),
            binary_version: None,
            models: None,
            effort_levels: None,
            features: Features::UNKNOWN,
            known_limitations: vec![
                "Models, effort levels and features have not been verified".into(),
            ],
        }
    }
}

static ADAPTERS: &[DeclaredAdapter] = &[
    DeclaredAdapter {
        id: "claude",
        name: "Claude Code",
        executable: "claude",
        transport: TransportKind::Acp,
        transport_args: &["-y", "@agentclientprotocol/claude-agent-acp"],
    },
    DeclaredAdapter {
        id: "codex",
        name: "OpenAI Codex",
        executable: "codex",
        transport: TransportKind::Acp,
        transport_args: &["-y", "@agentclientprotocol/codex-acp"],
    },
    DeclaredAdapter {
        id: "omp",
        name: "Oh My Pi",
        executable: "omp",
        transport: TransportKind::Acp,
        transport_args: &["acp"],
    },
    DeclaredAdapter {
        id: "pi",
        name: "pi",
        executable: "pi",
        transport: TransportKind::NativeProcess,
        transport_args: &[],
    },
    DeclaredAdapter {
        id: "opencode",
        name: "OpenCode",
        executable: "opencode",
        transport: TransportKind::Acp,
        transport_args: &["acp"],
    },
    DeclaredAdapter {
        id: "agy",
        name: "Antigravity",
        executable: "agy",
        transport: TransportKind::Acp,
        transport_args: &["acp"],
    },
];

pub struct CapabilityRegistry;

impl CapabilityRegistry {
    pub fn all() -> Vec<&'static dyn AgentAdapter> {
        ADAPTERS.iter().map(|a| a as &dyn AgentAdapter).collect()
    }

    pub fn get(harness_id: &str) -> Option<&'static dyn AgentAdapter> {
        ADAPTERS
            .iter()
            .find(|adapter| adapter.id == harness_id)
            .map(|adapter| adapter as &dyn AgentAdapter)
    }

    pub fn detect(path: &OsStr, overrides: &crate::harness_paths::HarnessOverrides) -> Vec<DetectedHarness> {
        std::thread::scope(|scope| {
            let probes: Vec<_> = ADAPTERS
                .iter()
                .map(|adapter| scope.spawn(move || adapter.detect(path, overrides)))
                .collect();
            probes
                .into_iter()
                .filter_map(|probe| probe.join().expect("adapter detection thread panicked"))
                .collect()
        })
    }
}

/// @adr ADR-0001.D1
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LaunchSpec {
    pub program: PathBuf,
    pub args: Vec<String>,
}

/// @adr ADR-0001.D1
pub fn launch_spec(harness_id: &str, path: &OsStr, overrides: &crate::harness_paths::HarnessOverrides) -> Option<LaunchSpec> {
    let adapter = ADAPTERS.iter().find(|adapter| adapter.id == harness_id)?;
    if adapter.transport != TransportKind::Acp { return None; }
    let executable = resolve_path(harness_id, crate::harness_paths::PathKind::Executable, adapter.executable, path, overrides)?;
    let program = if matches!(harness_id, "claude" | "codex") {
        resolve_path(harness_id, crate::harness_paths::PathKind::Launcher, "npx", path, overrides)?
    } else {
        executable
    };
    Some(LaunchSpec {
        program,
        args: adapter.transport_args.iter().map(|arg| (*arg).to_owned()).collect(),
    })
}

pub fn resolve_path(
    harness_id: &str,
    kind: crate::harness_paths::PathKind,
    default_name: &str,
    path: &OsStr,
    overrides: &crate::harness_paths::HarnessOverrides,
) -> Option<PathBuf> {
    if let Some(custom) = overrides.get(harness_id, kind) {
        if is_executable(custom) {
            return Some(custom.to_path_buf());
        }
        return None;
    }
    find_executable(default_name, path)
}

pub fn find_executable(name: &str, path: &OsStr) -> Option<PathBuf> {
    let pathext =
        std::env::var_os("PATHEXT").unwrap_or_else(|| OsString::from(".COM;.EXE;.BAT;.CMD"));
    let names = executable_names(name, cfg!(windows), &pathext);
    for directory in std::env::split_paths(path) {
        for candidate in &names {
            let candidate = directory.join(candidate);
            if is_executable(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

fn executable_names(name: &str, is_windows: bool, pathext: &OsStr) -> Vec<OsString> {
    if !is_windows {
        return vec![OsString::from(name)];
    }
    let extensions = pathext.to_string_lossy();
    let extensions: Vec<_> = extensions
        .split(';')
        .filter(|ext| !ext.is_empty())
        .collect();
    if extensions.iter().any(|ext| {
        name.get(name.len().saturating_sub(ext.len())..)
            .is_some_and(|suffix| suffix.eq_ignore_ascii_case(ext))
    }) {
        return vec![OsString::from(name)];
    }
    extensions
        .into_iter()
        .map(|ext| OsString::from(format!("{name}{ext}")))
        .collect()
}

pub fn is_executable(path: &Path) -> bool {
    let Ok(metadata) = path.metadata() else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

pub fn probe_version(executable: &Path) -> Option<String> {
    probe_version_result(executable).ok().flatten()
}

pub fn probe_version_result(executable: &Path) -> Result<Option<String>, String> {
    let mut child = crate::background_command(executable)
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let stdout = child.stdout.take().ok_or_else(|| "failed to capture stdout".to_string())?;
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = stdout.take(65_536).read_to_end(&mut bytes).map(|_| bytes);
        let _ = sender.send(result);
    });
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => {
                let bytes = receiver
                    .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                    .map_err(|_| "timed out reading stdout".to_string())?
                    .map_err(|e| e.to_string())?;
                let version = String::from_utf8(bytes).map_err(|e| e.to_string())?;
                let version = version.trim();
                return Ok((!version.is_empty()).then(|| version.to_owned()));
            }
            Ok(Some(status)) => return Err(format!("exit status {status}")),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("timed out waiting for --version".into());
            }
        }
    }
}

#[tauri::command]
pub async fn list_detected_harnesses(store: State<'_, Store>) -> Result<Vec<DetectedHarness>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let overrides = store.harness_overrides()?;
        let mut detected = std::env::var_os("PATH")
            .map(|path| CapabilityRegistry::detect(&path, &overrides))
            .unwrap_or_default();
        detected.extend(detect_custom(&store, &std::env::var_os("PATH").unwrap_or_default())?);
        for harness in &mut detected {
            if !store.harness_enabled(&harness.capabilities.harness_id)? {
                harness.runnable = false;
                harness.launch_note = Some("Disabled in settings".into());
            }
        }
        Ok(detected)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "agent_test.rs"]
mod tests;

#[cfg(test)]
#[path = "custom_harness_test.rs"]
mod custom_harness_tests;

#[cfg(test)]
#[path = "catalog_invalidation_test.rs"]
mod catalog_invalidation_tests;
