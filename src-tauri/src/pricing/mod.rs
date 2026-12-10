// @adr ADR-0084.D2
// @adr ADR-0084.D3
//! models.dev price cache: a raw JSON file next to the SQLite database, refreshed at most every 24 hours
//! under a lock, with a gzipped snapshot built into the app as the fallback. See ADR-0084.
use crate::db::Store;
use regex::Regex;
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::Read,
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, Mutex, atomic::{AtomicBool, Ordering}},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};

pub(crate) const SOURCE_URL: &str = "https://models.dev/api.json";
const CACHE_FILE: &str = "models-dev.json";
const KEY_META: &str = "pricing.meta";
const KEY_STATE: &str = "pricing.state";
const KEY_AUTO: &str = "pricing.auto_refresh";
const REFRESH_AFTER_MS: i64 = 24 * 60 * 60 * 1000;
const LOCK_TTL_MS: i64 = 2 * 60 * 1000;
const BACKOFF_BASE_MS: i64 = 15 * 60 * 1000;
const MAX_DOWNLOAD_BYTES: usize = 64 * 1024 * 1024;
const BUNDLED: &[u8] = include_bytes!("../../resources/models-dev.json.gz");

/// Process-wide guard; the stored `refreshing` state covers the case of another process or a crash.
static IN_FLIGHT: AtomicBool = AtomicBool::new(false);
static INDEX: Mutex<Option<(PathBuf, Arc<PriceIndex>)>> = Mutex::new(None);
static DATE_SUFFIX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"-(\d{8}|\d{4}-\d{2}-\d{2})$").expect("valid regex"));
static EFFORT_SUFFIX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"-(minimal|low|medium|high|xhigh)$").expect("valid regex"));
static BRACKET_SUFFIX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[[^\]]*\]$").expect("valid regex"));

/// USD per million tokens.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Rates {
    pub input: f64,
    pub output: f64,
    pub cache_read: f64,
    pub cache_write: f64,
    pub context: Option<u64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ResolvedPrice {
    pub provider: String,
    pub model_id: String,
    pub canonical_id: Option<String>,
    pub rates: Rates,
    pub source_sha256: String,
    pub fetched_at_ms: Option<i64>,
}

#[derive(Debug)]
struct Entry {
    provider: String,
    model_id: String,
    canonical_id: Option<String>,
    rates: Rates,
}

/// Prices for every model in a models.dev file. Built once per cache version and kept in memory; never stored in SQLite.
#[derive(Debug)]
pub struct PriceIndex {
    entries: Vec<Entry>,
    by_model: HashMap<String, Vec<usize>>,
    by_canonical: HashMap<String, Vec<usize>>,
    sha256: String,
    fetched_at_ms: Option<i64>,
    source: Source,
    pub models: usize,
}

fn number(value: Option<&Value>) -> Option<f64> {
    value.and_then(Value::as_f64).filter(|n| n.is_finite() && *n >= 0.0)
}

impl PriceIndex {
    /// Fails when the bytes are not a models.dev document: not JSON, no providers or no priced models.
    pub fn parse(raw: &[u8], fetched_at_ms: Option<i64>) -> Result<Self, String> {
        let root: Value = serde_json::from_slice(raw).map_err(|e| format!("models.dev data is not valid JSON: {e}"))?;
        let providers = root.as_object().ok_or("models.dev data is not an object")?;
        let mut index = PriceIndex { entries: Vec::new(), by_model: HashMap::new(), by_canonical: HashMap::new(), sha256: hex(&Sha256::digest(raw)), fetched_at_ms, source: Source::Downloaded, models: 0 };
        let mut total = 0usize;
        for (provider, body) in providers {
            let Some(models) = body.get("models").and_then(Value::as_object) else { continue };
            for (key, model) in models {
                total += 1;
                let Some(cost) = model.get("cost") else { continue };
                let (Some(input), Some(output)) = (number(cost.get("input")), number(cost.get("output"))) else { continue };
                let rates = Rates {
                    input,
                    output,
                    cache_read: number(cost.get("cache_read")).unwrap_or(0.0),
                    cache_write: number(cost.get("cache_write")).unwrap_or(0.0),
                    context: model.get("limit").and_then(|l| l.get("context")).and_then(Value::as_u64),
                };
                let model_id = model.get("id").and_then(Value::as_str).unwrap_or(key).to_owned();
                let canonical_id = model.get("canonical_model_id").and_then(Value::as_str).map(str::to_owned);
                let position = index.entries.len();
                index.by_model.entry(model_id.to_lowercase()).or_default().push(position);
                if let Some(canonical) = &canonical_id { index.by_canonical.entry(canonical.to_lowercase()).or_default().push(position); }
                index.entries.push(Entry { provider: provider.clone(), model_id, canonical_id, rates });
            }
        }
        if providers.len() < 2 || total == 0 || index.entries.is_empty() { return Err("models.dev data has no priced models".into()); }
        index.models = total;
        Ok(index)
    }

    /// Finds one price for a model name a harness reported, or `None`. It never guesses: when several providers list the
    /// name with different rates and none is the harness's own provider, the price is unknown.
    pub fn resolve(&self, harness: &str, model: &str) -> Option<ResolvedPrice> {
        let (hint, names) = normalize(harness, model)?;
        for name in &names {
            let mut found: Vec<usize> = self.by_model.get(name).cloned().unwrap_or_default();
            if let Some(hint) = &hint {
                if let Some(canonical) = self.by_canonical.get(&format!("{hint}/{name}")) { found.extend(canonical); }
                let mine: Vec<usize> = found.iter().copied().filter(|&i| self.entries[i].provider.eq_ignore_ascii_case(hint)).collect();
                if let Some(&first) = mine.first() { return Some(self.price(first)); }
            }
            found.sort_unstable();
            found.dedup();
            if let Some(&first) = found.first() {
                if found.iter().all(|&i| self.entries[i].rates == self.entries[first].rates) { return Some(self.price(first)); }
                return None;
            }
        }
        None
    }

    fn price(&self, position: usize) -> ResolvedPrice {
        let entry = &self.entries[position];
        ResolvedPrice { provider: entry.provider.clone(), model_id: entry.model_id.clone(), canonical_id: entry.canonical_id.clone(), rates: entry.rates, source_sha256: self.sha256.clone(), fetched_at_ms: self.fetched_at_ms }
    }
}

/// The provider a harness's models come from when the model name carries no `provider/` prefix.
fn default_provider(harness: &str) -> Option<&'static str> {
    match harness {
        "claude" => Some("anthropic"),
        "codex" => Some("openai"),
        "agy" => Some("google"),
        _ => None,
    }
}

/// Candidate lookup names for a reported model, most specific first, and the provider hint.
fn normalize(harness: &str, model: &str) -> Option<(Option<String>, Vec<String>)> {
    let mut name = model.trim().to_lowercase();
    if name.is_empty() { return None; }
    name = BRACKET_SUFFIX.replace(&name, "").into_owned();
    let mut hint = default_provider(harness).map(str::to_owned);
    if let Some((provider, rest)) = name.split_once('/') {
        hint = Some(provider.to_owned());
        name = rest.to_owned();
    }
    let mut names = vec![name.clone()];
    let undated = DATE_SUFFIX.replace(&name, "").into_owned();
    if undated != name { names.push(undated.clone()); }
    let plain = EFFORT_SUFFIX.replace(&undated, "").into_owned();
    if plain != undated { names.push(plain); }
    Some((hint, names))
}

fn hex(bytes: &[u8]) -> String { bytes.iter().map(|b| format!("{b:02x}")).collect() }

pub(crate) fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn gunzip_bundled() -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    flate2::read::GzDecoder::new(BUNDLED).read_to_end(&mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Source { Bundled, Downloaded }

fn cache_path(dir: &Path) -> PathBuf { dir.join(CACHE_FILE) }

#[derive(Debug, Clone, Default)]
struct Meta { etag: Option<String>, fetched_at_ms: Option<i64>, sha256: Option<String> }

fn read_meta(store: &Store) -> Meta {
    let value = store.setting_value(KEY_META).ok().flatten().and_then(|v| v.as_str().and_then(|s| serde_json::from_str::<Value>(s).ok()));
    let Some(value) = value else { return Meta::default() };
    Meta {
        etag: value.get("etag").and_then(Value::as_str).map(str::to_owned),
        fetched_at_ms: value.get("fetched_at_ms").and_then(Value::as_i64),
        sha256: value.get("sha256").and_then(Value::as_str).map(str::to_owned),
    }
}

fn write_meta(store: &Store, meta: &Meta) -> Result<(), String> {
    store.setting_set(KEY_META, &Value::String(json!({"etag": meta.etag, "fetched_at_ms": meta.fetched_at_ms, "sha256": meta.sha256}).to_string()))
}

#[derive(Debug, Clone, Default)]
struct State { kind: String, since_ms: i64, attempts: u32, retry_at_ms: Option<i64>, error: Option<String> }

fn read_state(store: &Store) -> State {
    let value = store.setting_value(KEY_STATE).ok().flatten().and_then(|v| v.as_str().and_then(|s| serde_json::from_str::<Value>(s).ok()));
    let Some(value) = value else { return State { kind: "idle".into(), ..State::default() } };
    State {
        kind: value.get("kind").and_then(Value::as_str).unwrap_or("idle").to_owned(),
        since_ms: value.get("since_ms").and_then(Value::as_i64).unwrap_or(0),
        attempts: value.get("attempts").and_then(Value::as_u64).unwrap_or(0) as u32,
        retry_at_ms: value.get("retry_at_ms").and_then(Value::as_i64),
        error: value.get("error").and_then(Value::as_str).map(str::to_owned),
    }
}

fn write_state(store: &Store, state: &State) -> Result<(), String> {
    store.setting_set(KEY_STATE, &Value::String(json!({"kind": state.kind, "since_ms": state.since_ms, "attempts": state.attempts, "retry_at_ms": state.retry_at_ms, "error": state.error}).to_string()))
}

pub(crate) fn auto_refresh_enabled(store: &Store) -> bool {
    store.setting_value(KEY_AUTO).ok().flatten().and_then(|v| v.as_bool()).unwrap_or(true)
}

static DATA_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

/// Remembers where the cache file lives, so code that only has a `Store` can price a turn.
pub fn set_data_dir(dir: PathBuf) { let _ = DATA_DIR.set(dir); }

/// The price index for the app's data directory; the bundled snapshot when none was set.
pub fn default_index(store: &Store) -> Option<Arc<PriceIndex>> {
    let fallback = std::env::temp_dir().join("bentobox-no-pricing-cache");
    index(store, DATA_DIR.get().unwrap_or(&fallback)).ok()
}

/// Loads the price index: the cache file when it parses, otherwise the bundled snapshot. Held in memory until a refresh replaces it.
pub fn index(store: &Store, dir: &Path) -> Result<Arc<PriceIndex>, String> {
    if let Some((cached_dir, index)) = INDEX.lock().map_err(|e| e.to_string())?.as_ref() {
        if cached_dir == dir { return Ok(index.clone()); }
    }
    let built = Arc::new(load_index(store, dir)?);
    *INDEX.lock().map_err(|e| e.to_string())? = Some((dir.to_path_buf(), built.clone()));
    Ok(built)
}

fn load_index(store: &Store, dir: &Path) -> Result<PriceIndex, String> {
    if let Ok(raw) = std::fs::read(cache_path(dir)) {
        if let Ok(index) = PriceIndex::parse(&raw, read_meta(store).fetched_at_ms) { return Ok(index); }
    }
    let mut bundled = PriceIndex::parse(&gunzip_bundled()?, None)?;
    bundled.source = Source::Bundled;
    Ok(bundled)
}

fn invalidate() { if let Ok(mut slot) = INDEX.lock() { *slot = None; } }

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PricingStatus {
    /// `fresh`, `stale`, `refreshing` or `failed`.
    pub state: String,
    pub source: Source,
    pub fetched_at_ms: Option<i64>,
    pub models: usize,
    pub sha256: String,
    pub auto_refresh: bool,
    pub last_error: Option<String>,
    pub retry_at_ms: Option<i64>,
}

pub(crate) fn status(store: &Store, dir: &Path, now: i64) -> Result<PricingStatus, String> {
    let index = index(store, dir)?;
    let source = index.source;
    let state = read_state(store);
    let fetched = if source == Source::Downloaded { index.fetched_at_ms } else { None };
    let kind = if state.kind == "refreshing" && now - state.since_ms < LOCK_TTL_MS { "refreshing" }
        else if state.kind == "failed" { "failed" }
        else if fetched.is_none_or(|at| now - at >= REFRESH_AFTER_MS) { "stale" }
        else { "fresh" };
    Ok(PricingStatus { state: kind.into(), source, fetched_at_ms: fetched, models: index.models, sha256: index.sha256.clone(), auto_refresh: auto_refresh_enabled(store), last_error: state.error, retry_at_ms: state.retry_at_ms })
}

#[derive(Debug, PartialEq)]
pub(crate) enum Acquire { Go(Option<String>), Busy, NotDue }

/// Takes the refresh lock. `force` skips the 24 hour and backoff checks, never the lock.
pub(crate) fn acquire(store: &Store, dir: &Path, now: i64, force: bool) -> Result<Acquire, String> {
    let state = read_state(store);
    if state.kind == "refreshing" && now - state.since_ms < LOCK_TTL_MS { return Ok(Acquire::Busy); }
    let meta = read_meta(store);
    let have_cache = cache_path(dir).is_file();
    if !force {
        if state.kind == "failed" && state.retry_at_ms.is_some_and(|at| now < at) { return Ok(Acquire::NotDue); }
        if have_cache && meta.fetched_at_ms.is_some_and(|at| now - at < REFRESH_AFTER_MS) { return Ok(Acquire::NotDue); }
    }
    if IN_FLIGHT.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire).is_err() { return Ok(Acquire::Busy); }
    if let Err(error) = write_state(store, &State { kind: "refreshing".into(), since_ms: now, attempts: state.attempts, retry_at_ms: None, error: None }) {
        IN_FLIGHT.store(false, Ordering::Release);
        return Err(error);
    }
    Ok(Acquire::Go(if have_cache { meta.etag } else { None }))
}

#[derive(Debug)]
pub(crate) enum Fetched { NotModified, Body { bytes: Vec<u8>, etag: Option<String> } }

/// Ends a refresh: stores the result (or the failure with its backoff) and releases the lock.
pub(crate) fn finish(store: &Store, dir: &Path, now: i64, outcome: Result<Fetched, String>) -> Result<(), String> {
    let previous = read_state(store);
    let result = apply(store, dir, now, outcome);
    let state = match &result {
        Ok(()) => State { kind: "idle".into(), since_ms: now, ..State::default() },
        Err(error) => {
            let attempts = previous.attempts.saturating_add(1);
            let delay = (BACKOFF_BASE_MS << attempts.saturating_sub(1).min(7)).min(REFRESH_AFTER_MS);
            State { kind: "failed".into(), since_ms: now, attempts, retry_at_ms: Some(now + delay), error: Some(error.chars().take(300).collect()) }
        }
    };
    let saved = write_state(store, &state);
    IN_FLIGHT.store(false, Ordering::Release);
    result.and(saved)
}

fn apply(store: &Store, dir: &Path, now: i64, outcome: Result<Fetched, String>) -> Result<(), String> {
    match outcome? {
        Fetched::NotModified => {
            let mut meta = read_meta(store);
            meta.fetched_at_ms = Some(now);
            write_meta(store, &meta)?;
            invalidate();
            Ok(())
        }
        Fetched::Body { bytes, etag } => {
            // Validate before replacing: a corrupt download must leave the previous cache in place.
            PriceIndex::parse(&bytes, Some(now))?;
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            let temporary = dir.join(format!("{CACHE_FILE}.tmp"));
            std::fs::write(&temporary, &bytes).map_err(|e| e.to_string())?;
            std::fs::rename(&temporary, cache_path(dir)).map_err(|e| { let _ = std::fs::remove_file(&temporary); e.to_string() })?;
            write_meta(store, &Meta { etag, fetched_at_ms: Some(now), sha256: Some(hex(&Sha256::digest(&bytes))) })?;
            invalidate();
            Ok(())
        }
    }
}

async fn download(etag: Option<String>) -> Result<Fetched, String> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    // A generic client name: nothing about the user, the project or their usage is sent.
    let client = reqwest::Client::builder().user_agent("desktop-app").timeout(Duration::from_secs(60)).build().map_err(|e| e.to_string())?;
    let mut request = client.get(SOURCE_URL);
    if let Some(etag) = etag { request = request.header("If-None-Match", etag); }
    let response = request.send().await.map_err(|e| e.to_string())?;
    if response.status() == reqwest::StatusCode::NOT_MODIFIED { return Ok(Fetched::NotModified); }
    if !response.status().is_success() { return Err(format!("models.dev answered {}", response.status())); }
    if response.content_length().is_some_and(|n| n as usize > MAX_DOWNLOAD_BYTES) { return Err("models.dev download is too large".into()); }
    let etag = response.headers().get("etag").and_then(|v| v.to_str().ok()).map(str::to_owned);
    let bytes = response.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() > MAX_DOWNLOAD_BYTES { return Err("models.dev download is too large".into()); }
    Ok(Fetched::Body { bytes: bytes.to_vec(), etag })
}

/// Refreshes the cache when due (or when `force`). The lock is held in the stored state only, never across the download in SQLite.
pub async fn refresh(store: Store, dir: PathBuf, force: bool) -> Result<PricingStatus, String> {
    let acquired = {
        let (store, dir) = (store.clone(), dir.clone());
        tauri::async_runtime::spawn_blocking(move || acquire(&store, &dir, now_ms(), force)).await.map_err(|e| e.to_string())??
    };
    match acquired {
        Acquire::Busy if force => return Err("A refresh is already running".into()),
        Acquire::Busy | Acquire::NotDue => {}
        Acquire::Go(etag) => {
            let outcome = download(etag).await;
            let (store, dir) = (store.clone(), dir.clone());
            tauri::async_runtime::spawn_blocking(move || finish(&store, &dir, now_ms(), outcome)).await.map_err(|e| { IN_FLIGHT.store(false, Ordering::Release); e.to_string() })??;
        }
    }
    let now = now_ms();
    tauri::async_runtime::spawn_blocking(move || status(&store, &dir, now)).await.map_err(|e| e.to_string())?
}

/// Checks hourly and refreshes when the cache is older than 24 hours, unless the user turned auto-refresh off.
pub fn spawn_background(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            let store = app.state::<Store>().inner().clone();
            if auto_refresh_enabled(&store) {
                if let Ok(dir) = app.path().app_data_dir() {
                    if let Err(error) = refresh(store, dir, false).await { log::warn!("pricing refresh failed: {error}"); }
                }
            }
            tokio::time::sleep(Duration::from_secs(60 * 60)).await;
        }
    });
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> { app.path().app_data_dir().map_err(|e| e.to_string()) }

#[tauri::command]
pub async fn pricing_status(app: AppHandle) -> Result<PricingStatus, String> {
    let dir = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || status(&app.state::<Store>(), &dir, now_ms())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pricing_refresh(app: AppHandle) -> Result<PricingStatus, String> {
    let dir = data_dir(&app)?;
    let store = app.state::<Store>().inner().clone();
    refresh(store, dir, true).await
}

#[cfg(test)]
#[path = "pricing_test.rs"]
mod tests;
