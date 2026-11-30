// @adr ADR-0016.D5
// @adr ADR-0012.D1
// @adr ADR-0030.D3
// @adr ADR-0038.D3
use crate::db::Store;
use rusqlite::{params, OptionalExtension};
use serde_json::Value;
use std::collections::BTreeMap;
use tauri::State;

// Boolean remains available for typed preferences defined by future decisions.
#[allow(dead_code)]
#[derive(Clone, Copy)]
enum SettingType { Boolean, String }

struct SettingDef { key: &'static str, value_type: SettingType }

const REGISTRY: &[SettingDef] = &[
    SettingDef { key: "general.editor", value_type: SettingType::String },
    SettingDef { key: "routing.default_effort", value_type: SettingType::String },
    SettingDef { key: "routing.unavailable_action", value_type: SettingType::String },
    SettingDef { key: "general.editor", value_type: SettingType::String },
];

fn validate<'a>(registry: &'a [SettingDef], key: &str, value: Option<&Value>) -> Result<&'a SettingDef, String> {
    let def = registry.iter().find(|def| def.key == key).ok_or_else(|| format!("unknown setting: {key}"))?;
    if let Some(value) = value {
        let valid = match def.value_type { SettingType::Boolean => value.is_boolean(), SettingType::String => value.is_string() };
        if !valid { return Err(format!("wrong type for setting: {key}")); }
    }
    Ok(def)
}

impl Store {
    pub(crate) fn get_setting(&self, key: &str) -> Result<Option<Value>, String> {
        self.setting_get_with(REGISTRY, key)
    }

    fn setting_get_with(&self, registry: &[SettingDef], key: &str) -> Result<Option<Value>, String> {
        let def = validate(registry, key, None)?;
        let conn = self.connection()?;
        let row: Option<(String, String)> = conn.query_row("SELECT value_type, value FROM settings WHERE key = ?1", [key], |row| Ok((row.get(0)?, row.get(1)?))).optional().map_err(|e| e.to_string())?;
        row.map(|(kind, raw)| {
            if kind != def.value_type.name() { return Err(format!("wrong stored type for setting: {key}")); }
            let value: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
            validate(registry, key, Some(&value))?;
            Ok(value)
        }).transpose()
    }

    fn settings_get_all_with(&self, registry: &[SettingDef]) -> Result<BTreeMap<String, Value>, String> {
        let mut result = BTreeMap::new();
        for def in registry {
            if let Some(value) = self.setting_get_with(registry, def.key)? { result.insert(def.key.to_string(), value); }
        }
        Ok(result)
    }

    fn setting_set_with(&self, registry: &[SettingDef], key: &str, value: &Value) -> Result<(), String> {
        let def = validate(registry, key, Some(value))?;
        let allowed = match key {
            "routing.default_effort" => matches!(value.as_str(), Some("low" | "medium" | "high")),
            "routing.unavailable_action" => matches!(value.as_str(), Some("ask" | "fallback")),
            _ => true,
        };
        if !allowed { return Err(format!("invalid value for setting: {key}")); }
        let raw = serde_json::to_string(value).map_err(|e| e.to_string())?;
        self.connection()?.execute("INSERT INTO settings (key, value_type, value) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value_type = excluded.value_type, value = excluded.value, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", params![key, def.value_type.name(), raw]).map_err(|e| e.to_string())?;
        Ok(())
    }
}

impl SettingType {
    fn name(self) -> &'static str { match self { Self::Boolean => "boolean", Self::String => "string" } }
}

/// @adr ADR-0016.D5
#[tauri::command]
pub async fn settings_get_all(store: State<'_, Store>) -> Result<BTreeMap<String, Value>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.settings_get_all_with(REGISTRY)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0016.D5
#[tauri::command]
pub async fn settings_get(store: State<'_, Store>, key: String) -> Result<Option<Value>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.setting_get_with(REGISTRY, &key)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0016.D5
#[tauri::command]
pub async fn settings_set(store: State<'_, Store>, key: String, value: Value) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.setting_set_with(REGISTRY, &key, &value)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0038.D3
#[derive(Clone, Debug, Default, serde::Deserialize, serde::Serialize)]
pub struct ProjectSettings {
    pub harness: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub team: Option<String>,
    pub worktree: bool,
}

impl Store {
    fn project_settings_get(&self, project_id: i64) -> Result<ProjectSettings, String> {
        let conn = self.connection()?;
        let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1)", [project_id], |row| row.get(0)).map_err(|e| e.to_string())?;
        if !exists { return Err("project not found".into()); }
        Ok(conn.query_row("SELECT harness, model, effort, team, worktree FROM project_settings WHERE project_id = ?1", [project_id], |row| Ok(ProjectSettings { harness: row.get(0)?, model: row.get(1)?, effort: row.get(2)?, team: row.get(3)?, worktree: row.get(4)? })).optional().map_err(|e| e.to_string())?.unwrap_or_default())
    }

    fn project_settings_set(&self, project_id: i64, settings: &ProjectSettings) -> Result<(), String> {
        let conn = self.connection()?;
        let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1)", [project_id], |row| row.get(0)).map_err(|e| e.to_string())?;
        if !exists { return Err("project not found".into()); }
        if settings.effort.as_deref().is_some_and(|value| !matches!(value, "low" | "medium" | "high")) { return Err("invalid project effort".into()); }
        if let Some(harness) = &settings.harness {
            if harness.trim().is_empty() { return Err("invalid project harness: cannot be empty".into()); }
            if crate::agent::CapabilityRegistry::get(harness).is_none() { return Err(format!("unknown harness: {harness}")); }
        }
        if let Some(model) = &settings.model {
            if model.trim().is_empty() { return Err("invalid project model: cannot be empty".into()); }
        }
        if let Some(team) = &settings.team {
            if team.trim().is_empty() { return Err("invalid project team: cannot be empty".into()); }
        }
        conn.execute("INSERT INTO project_settings (project_id, harness, model, effort, team, worktree) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(project_id) DO UPDATE SET harness=excluded.harness, model=excluded.model, effort=excluded.effort, team=excluded.team, worktree=excluded.worktree", params![project_id, settings.harness, settings.model, settings.effort, settings.team, settings.worktree]).map_err(|e| e.to_string())?;
        Ok(())
    }
}

/// @adr ADR-0038.D3
#[tauri::command]
pub async fn project_settings_get(store: State<'_, Store>, project_id: i64) -> Result<ProjectSettings, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.project_settings_get(project_id)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0038.D3
#[tauri::command]
pub async fn project_settings_set(store: State<'_, Store>, project_id: i64, settings: ProjectSettings) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.project_settings_set(project_id, &settings)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "settings_test.rs"]
mod tests;
