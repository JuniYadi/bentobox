// @adr ADR-0085.D7
//! Separate SQLite database (`audit.sqlite` / `audit-dev.sqlite`) for MCP activity auditing.

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub const DEFAULT_RETENTION_DAYS: i64 = 90;
pub const MAX_AUDIT_ROWS: i64 = 10_000;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AuditEventKind {
    Installed,
    Approved,
    Attached,
    Skipped,
    ToolChanged,
    Disabled,
    ToolCalled,
}

impl AuditEventKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Installed => "installed",
            Self::Approved => "approved",
            Self::Attached => "attached",
            Self::Skipped => "skipped",
            Self::ToolChanged => "tool_changed",
            Self::Disabled => "disabled",
            Self::ToolCalled => "tool_called",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditRow {
    pub id: i64,
    pub created_at: String,
    pub session_id: Option<i64>,
    pub project_id: Option<i64>,
    pub harness: String,
    pub server_name: String,
    pub tool_name: Option<String>,
    pub event: String,
    pub version_or_hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AuditFilter {
    pub project_id: Option<i64>,
    pub session_id: Option<i64>,
    pub event: Option<String>,
    pub since: Option<String>,
    pub until: Option<String>,
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditStats {
    pub row_count: i64,
    pub db_size_bytes: u64,
    pub db_path: String,
    pub was_reset_from_corruption: bool,
}

pub fn resolve_audit_db_path(data_dir: &Path, debug: bool) -> PathBuf {
    if debug {
        data_dir.join("audit-dev.sqlite")
    } else {
        data_dir.join("audit.sqlite")
    }
}

#[derive(Clone)]
pub struct AuditStore {
    conn: Arc<Mutex<Connection>>,
    path: PathBuf,
    was_reset: bool,
}

impl AuditStore {
    /// Opens the audit database with WAL, NORMAL sync, and incremental auto_vacuum.
    /// If `PRAGMA quick_check` fails, renames the corrupt file and creates a fresh one.
    pub fn open(path: impl AsRef<Path>) -> Result<Self, String> {
        let path = path.as_ref().to_path_buf();
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }

        let mut was_reset = false;
        if path.exists() {
            let check_ok = (|| -> Result<bool, String> {
                let conn = Connection::open(&path).map_err(|e| e.to_string())?;
                let res: String = conn
                    .pragma_query_value(None, "quick_check", |row| row.get(0))
                    .map_err(|e| e.to_string())?;
                Ok(res.eq_ignore_ascii_case("ok"))
            })()
            .unwrap_or(false);

            if !check_ok {
                let ts = utc_compact_timestamp();
                let corrupt_name = format!("audit.corrupt-{ts}.sqlite");
                let corrupt_path = path
                    .parent()
                    .unwrap_or_else(|| Path::new("."))
                    .join(corrupt_name);
                let _ = std::fs::rename(&path, &corrupt_path);
                // Clean up stale WAL/SHM sidecars if present.
                let _ = std::fs::remove_file(format!("{}-wal", path.display()));
                let _ = std::fs::remove_file(format!("{}-shm", path.display()));
                was_reset = true;
                log::error!(
                    "mcp_audit_corrupt renamed_to={}",
                    crate::db::sanitize_log_text(&corrupt_path.display().to_string())
                );
            }
        }

        let conn = Connection::open(&path).map_err(|e| e.to_string())?;
        conn.execute_batch(
            "PRAGMA auto_vacuum = INCREMENTAL;
             PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
        )
        .map_err(|e| e.to_string())?;

        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS mcp_audit (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                session_id INTEGER,
                project_id INTEGER,
                harness TEXT NOT NULL DEFAULT '',
                server_name TEXT NOT NULL,
                tool_name TEXT,
                event TEXT NOT NULL CHECK(event IN ('installed', 'approved', 'attached', 'skipped', 'tool_changed', 'disabled', 'tool_called')),
                version_or_hash TEXT NOT NULL DEFAULT ''
            );
            CREATE INDEX IF NOT EXISTS idx_mcp_audit_created ON mcp_audit(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_mcp_audit_session ON mcp_audit(session_id, id DESC);
            CREATE INDEX IF NOT EXISTS idx_mcp_audit_project ON mcp_audit(project_id, id DESC);",
        )
        .map_err(|e| e.to_string())?;

        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
            path,
            was_reset,
        })
    }

    pub fn was_reset_from_corruption(&self) -> bool {
        self.was_reset
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Records an audit event. Best-effort: returns `Err` only for callers that want to warn, never panics.
    pub fn record(
        &self,
        session_id: Option<i64>,
        project_id: Option<i64>,
        harness: &str,
        server_name: &str,
        tool_name: Option<&str>,
        event: AuditEventKind,
        version_or_hash: &str,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "audit lock poisoned".to_string())?;
        conn.execute(
            "INSERT INTO mcp_audit (session_id, project_id, harness, server_name, tool_name, event, version_or_hash)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                session_id,
                project_id,
                harness,
                server_name,
                tool_name,
                event.as_str(),
                version_or_hash
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Best-effort write: logs any error and returns `Some(error_message)` if it failed.
    pub fn record_best_effort(
        &self,
        session_id: Option<i64>,
        project_id: Option<i64>,
        harness: &str,
        server_name: &str,
        tool_name: Option<&str>,
        event: AuditEventKind,
        version_or_hash: &str,
    ) -> Option<String> {
        if let Err(err) = self.record(
            session_id,
            project_id,
            harness,
            server_name,
            tool_name,
            event,
            version_or_hash,
        ) {
            let safe = crate::db::sanitize_log_text(&err);
            log::warn!("mcp_audit_write_failed err=\"{safe}\"");
            return Some(safe);
        }
        None
    }

    /// Applies retention: deletes rows older than `retention_days` (if `Some`), caps at `max_rows`, and runs `incremental_vacuum`.
    pub fn prune(&self, retention_days: Option<i64>, max_rows: i64) -> Result<usize, String> {
        let conn = self.conn.lock().map_err(|_| "audit lock poisoned".to_string())?;
        let mut deleted = 0usize;
        if let Some(days) = retention_days.filter(|&d| d > 0) {
            let modifier = format!("-{days} days");
            deleted += conn
                .execute(
                    "DELETE FROM mcp_audit WHERE created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?1)",
                    params![modifier],
                )
                .map_err(|e| e.to_string())?;
        }
        if max_rows > 0 {
            deleted += conn
                .execute(
                    "DELETE FROM mcp_audit WHERE id NOT IN (SELECT id FROM mcp_audit ORDER BY id DESC LIMIT ?1)",
                    params![max_rows],
                )
                .map_err(|e| e.to_string())?;
        }
        if deleted > 0 {
            let _ = conn.execute_batch("PRAGMA incremental_vacuum;");
        }
        Ok(deleted)
    }

    pub fn count_to_prune(&self, retention_days: Option<i64>, max_rows: i64) -> Result<i64, String> {
        let conn = self.conn.lock().map_err(|_| "audit lock poisoned".to_string())?;
        let total: i64 = conn
            .query_row("SELECT COUNT(*) FROM mcp_audit", [], |row| row.get(0))
            .map_err(|e| e.to_string())?;
        let mut keep_count = total;
        if let Some(days) = retention_days.filter(|&d| d > 0) {
            let modifier = format!("-{days} days");
            keep_count = conn
                .query_row(
                    "SELECT COUNT(*) FROM mcp_audit WHERE created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?1)",
                    params![modifier],
                    |row| row.get(0),
                )
                .map_err(|e| e.to_string())?;
        }
        if max_rows > 0 && keep_count > max_rows {
            keep_count = max_rows;
        }
        Ok((total - keep_count).max(0))
    }

    pub fn query(&self, filter: &AuditFilter) -> Result<Vec<AuditRow>, String> {
        let conn = self.conn.lock().map_err(|_| "audit lock poisoned".to_string())?;
        let limit = filter.limit.unwrap_or(200).min(1000) as i64;
        let mut stmt = conn
            .prepare(
                "SELECT id, created_at, session_id, project_id, harness, server_name, tool_name, event, version_or_hash
                 FROM mcp_audit
                 WHERE (?1 IS NULL OR project_id = ?1)
                   AND (?2 IS NULL OR session_id = ?2)
                   AND (?3 IS NULL OR event = ?3)
                   AND (?4 IS NULL OR created_at >= ?4)
                   AND (?5 IS NULL OR created_at <= ?5)
                 ORDER BY id DESC
                 LIMIT ?6",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(
                params![
                    filter.project_id,
                    filter.session_id,
                    filter.event,
                    filter.since,
                    filter.until,
                    limit
                ],
                |row| {
                    Ok(AuditRow {
                        id: row.get(0)?,
                        created_at: row.get(1)?,
                        session_id: row.get(2)?,
                        project_id: row.get(3)?,
                        harness: row.get(4)?,
                        server_name: row.get(5)?,
                        tool_name: row.get(6)?,
                        event: row.get(7)?,
                        version_or_hash: row.get(8)?,
                    })
                },
            )
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn stats(&self) -> Result<AuditStats, String> {
        let conn = self.conn.lock().map_err(|_| "audit lock poisoned".to_string())?;
        let row_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM mcp_audit", [], |row| row.get(0))
            .map_err(|e| e.to_string())?;
        let db_size_bytes = std::fs::metadata(&self.path).map(|m| m.len()).unwrap_or(0);
        Ok(AuditStats {
            row_count,
            db_size_bytes,
            db_path: self.path.display().to_string(),
            was_reset_from_corruption: self.was_reset,
        })
    }

    #[cfg(test)]
    pub fn connection_for_test(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap()
    }
}

fn utc_compact_timestamp() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    format!("{secs}")
}
