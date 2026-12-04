// @adr ADR-0025.D1
// @adr ADR-0033.D2
// @adr ADR-0045.D1
use crate::agent::{self, CapabilityRegistry, TransportKind};
use crate::db::Store;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use tauri::State;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PathKind { Executable, Launcher }

impl PathKind {
    fn as_str(self) -> &'static str {
        match self { Self::Executable => "executable", Self::Launcher => "launcher" }
    }
}

#[derive(Debug, Clone, Default)]
pub struct HarnessOverrides(HashMap<(String, PathKind), PathBuf>);

impl HarnessOverrides {
    pub fn get(&self, harness_id: &str, kind: PathKind) -> Option<&Path> {
        self.0.get(&(harness_id.to_owned(), kind)).map(PathBuf::as_path)
    }
}

impl Store {
    pub fn harness_paths_list(&self) -> Result<Vec<(String, PathKind, PathBuf)>, String> {
        let conn = self.connection()?;
        let mut statement = conn.prepare("SELECT harness_id, kind, path FROM harness_paths ORDER BY harness_id, kind").map_err(|e| e.to_string())?;
        let rows = statement.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?))).map_err(|e| e.to_string())?;
        rows.map(|row| {
            let (id, kind, path) = row.map_err(|e| e.to_string())?;
            let kind = match kind.as_str() { "executable" => PathKind::Executable, "launcher" => PathKind::Launcher, _ => return Err(format!("unknown path kind: {kind}")) };
            Ok((id, kind, PathBuf::from(path)))
        }).collect()
    }

    pub fn harness_path_get(&self, id: &str, kind: PathKind) -> Result<Option<PathBuf>, String> {
        self.connection()?.query_row("SELECT path FROM harness_paths WHERE harness_id = ?1 AND kind = ?2", params![id, kind.as_str()], |row| row.get::<_, String>(0)).optional().map(|path| path.map(PathBuf::from)).map_err(|e| e.to_string())
    }

    pub fn harness_path_set(&self, id: &str, kind: PathKind, path: &Path) -> Result<(), String> {
        validate_harness_kind(id, kind)?;
        validate_path(path, kind)?;
        let path = path.to_str().ok_or("path is not valid UTF-8")?;
        let mut conn = self.connection()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("INSERT INTO harness_paths (harness_id, kind, path) VALUES (?1, ?2, ?3) ON CONFLICT(harness_id, kind) DO UPDATE SET path = excluded.path", params![id, kind.as_str(), path]).map_err(|e| e.to_string())?;
        invalidate_catalog(&tx, id)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn harness_path_clear(&self, id: &str, kind: PathKind) -> Result<(), String> {
        validate_harness_kind(id, kind)?;
        let mut conn = self.connection()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM harness_paths WHERE harness_id = ?1 AND kind = ?2", params![id, kind.as_str()]).map_err(|e| e.to_string())?;
        invalidate_catalog(&tx, id)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn harness_overrides(&self) -> Result<HarnessOverrides, String> {
        Ok(HarnessOverrides(self.harness_paths_list()?.into_iter().map(|(id, kind, path)| ((id, kind), path)).collect()))
    }
}

pub(crate) fn invalidate_catalog(tx: &rusqlite::Transaction<'_>, id: &str) -> Result<(), String> {
    let prefix = format!("acp_models_v2:{id}:");
    tx.execute("DELETE FROM capability_cache WHERE substr(key, 1, length(?1)) = ?1", [&prefix]).map_err(|e| e.to_string())?;
    let key = format!("acp_models_generation:{id}");
    tx.execute("INSERT INTO capability_cache (key, value) VALUES (?1, '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1", [&key]).map_err(|e| e.to_string())?;
    Ok(())
}

fn validate_harness_kind(id: &str, kind: PathKind) -> Result<(), String> {
    CapabilityRegistry::get(id).ok_or_else(|| format!("unknown harness: {id}"))?;
    if kind == PathKind::Launcher && !matches!(id, "claude" | "codex") {
        return Err(format!("harness {id} has no launcher"));
    }
    Ok(())
}

pub fn validate_path(path: &Path, _kind: PathKind) -> Result<Option<String>, String> {
    if !path.is_absolute() { return Err("path must be absolute".into()); }
    if !path.exists() { return Err(format!("{} does not exist", path.display())); }
    if !path.is_file() { return Err(format!("{} is not a file", path.display())); }
    if !agent::is_executable(path) { return Err(format!("{} is not executable", path.display())); }
    agent::probe_version_result(path).map_err(|e| format!("{} --version failed: {e}", path.display()))
}

#[derive(Debug, Clone, Serialize)]
pub struct PathField {
    pub effective: Option<String>,
    pub auto: Option<String>,
    #[serde(rename = "override")]
    pub override_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessSettingsEntry {
    pub harness_id: String,
    pub display_name: String,
    pub transport: TransportKind,
    pub detected: bool,
    pub runnable: bool,
    pub version: Option<String>,
    pub launch_note: Option<String>,
    pub executable: PathField,
    pub launcher: Option<PathField>,
}

fn path_string(path: Option<&Path>) -> Option<String> { path.map(|p| p.to_string_lossy().into_owned()) }

pub(crate) fn settings_list_with(store: &Store, path: &OsStr) -> Result<Vec<HarnessSettingsEntry>, String> {
    let overrides = store.harness_overrides()?;
    let detected = CapabilityRegistry::detect(path, &overrides);
    Ok(CapabilityRegistry::all().into_iter().map(|adapter| {
        let capabilities = adapter.capabilities();
        let id = &capabilities.harness_id;
        let found = detected.iter().find(|entry| entry.capabilities.harness_id == *id);
        let auto = agent::find_executable(&capabilities.executable, path);
        let executable = PathField { effective: found.map(|d| d.executable_path.to_string_lossy().into_owned()), auto: path_string(auto.as_deref()), override_path: path_string(overrides.get(id, PathKind::Executable)) };
        let launcher = matches!(id.as_str(), "claude" | "codex").then(|| {
            let auto = agent::find_executable("npx", path);
            let effective = found.and_then(|_| agent::resolve_path(id, PathKind::Launcher, "npx", path, &overrides));
            PathField { effective: path_string(effective.as_deref()), auto: path_string(auto.as_deref()), override_path: path_string(overrides.get(id, PathKind::Launcher)) }
        });
        HarnessSettingsEntry { harness_id: id.clone(), display_name: capabilities.display_name, transport: capabilities.transport, detected: found.is_some(), runnable: found.is_some_and(|d| d.runnable), version: found.and_then(|d| d.capabilities.binary_version.clone()), launch_note: found.and_then(|d| d.launch_note.clone()), executable, launcher }
    }).collect())
}

fn entry_with(store: &Store, id: &str) -> Result<HarnessSettingsEntry, String> {
    settings_list_with(store, &std::env::var_os("PATH").unwrap_or_default())?.into_iter().find(|entry| entry.harness_id == id).ok_or_else(|| format!("unknown harness: {id}"))
}

#[tauri::command]
pub async fn harness_settings_list(store: State<'_, Store>) -> Result<Vec<HarnessSettingsEntry>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || settings_list_with(&store, &std::env::var_os("PATH").unwrap_or_default())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn harness_path_set(store: State<'_, Store>, harness_id: String, kind: PathKind, path: String) -> Result<HarnessSettingsEntry, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || { store.harness_path_set(&harness_id, kind, Path::new(&path))?; entry_with(&store, &harness_id) }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn harness_path_clear(store: State<'_, Store>, harness_id: String, kind: PathKind) -> Result<HarnessSettingsEntry, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || { store.harness_path_clear(&harness_id, kind)?; entry_with(&store, &harness_id) }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "harness_paths_test.rs"]
mod tests;
