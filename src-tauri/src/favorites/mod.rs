// @adr ADR-0024.D2
use crate::db::Store;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct Favorite {
    pub id: i64,
    pub harness: String,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub name: String,
}

fn favorite(row: &rusqlite::Row<'_>) -> rusqlite::Result<Favorite> {
    let model: String = row.get(2)?;
    let effort: String = row.get(3)?;
    Ok(Favorite { id: row.get(0)?, harness: row.get(1)?, model: (!model.is_empty()).then_some(model), effort: (!effort.is_empty()).then_some(effort), name: row.get(4)? })
}

impl Store {
    pub(crate) fn favorites_list(&self) -> Result<Vec<Favorite>, String> {
        let conn = self.connection()?;
        let mut stmt = conn.prepare("SELECT id, harness, model, effort, name FROM favorite_models ORDER BY created_at, id").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], favorite).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub(crate) fn favorite_add(&self, harness: &str, model: Option<&str>, effort: Option<&str>, name: &str) -> Result<Favorite, String> {
        let conn = self.connection()?;
        let model = model.unwrap_or("");
        let effort = effort.unwrap_or("");
        conn.execute("INSERT OR IGNORE INTO favorite_models (harness, model, effort, name) VALUES (?1, ?2, ?3, ?4)", params![harness, model, effort, name]).map_err(|e| e.to_string())?;
        conn.query_row("SELECT id, harness, model, effort, name FROM favorite_models WHERE harness = ?1 AND model = ?2 AND effort = ?3", params![harness, model, effort], favorite).map_err(|e| e.to_string())
    }

    pub(crate) fn favorite_remove(&self, id: i64) -> Result<(), String> {
        let changed = self.connection()?.execute("DELETE FROM favorite_models WHERE id = ?1", [id]).map_err(|e| e.to_string())?;
        if changed == 0 { return Err("unknown favorite".into()); }
        Ok(())
    }
}

#[tauri::command]
pub async fn favorites_list(store: State<'_, Store>) -> Result<Vec<Favorite>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.favorites_list()).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn favorite_add(store: State<'_, Store>, harness: String, model: Option<String>, effort: Option<String>, name: String) -> Result<Favorite, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.favorite_add(&harness, model.as_deref(), effort.as_deref(), &name)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn favorite_remove(store: State<'_, Store>, id: i64) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.favorite_remove(id)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "favorites_test.rs"]
mod tests;
