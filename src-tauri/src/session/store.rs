// @adr ADR-0010.D1
// @adr ADR-0020.D2
// @adr ADR-0021.D2
// @adr ADR-0066.D1
// @adr ADR-0011.D1
// @adr ADR-0022.D1
// @adr ADR-0038.D6
use crate::db::Store;
use rusqlite::{OptionalExtension, params};

use super::SessionSummary;
fn adoption_sessions(conn: &rusqlite::Connection) -> Result<Vec<(i64, String)>, String> {
    let mut stmt = conn.prepare("SELECT id, workspace_path FROM sessions ORDER BY id").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?))).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}
// Capture every durable input to attribution, including inactive contenders. A
// conservative mismatch requires a fresh confirmation rather than guessing.
pub(crate) fn adoption_snapshot(conn: &rusqlite::Connection) -> Result<String, String> {
    fn rows(conn: &rusqlite::Connection, sql: &str, count: usize) -> Result<Vec<Vec<serde_json::Value>>, String> {
        let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
        let mapped = stmt.query_map([], |row| {
            use rusqlite::types::ValueRef;
            (0..count).map(|i| Ok(match row.get_ref(i)? {
                ValueRef::Null => serde_json::Value::Null,
                ValueRef::Integer(value) => serde_json::json!(value),
                ValueRef::Real(value) => serde_json::json!(value),
                ValueRef::Text(value) => serde_json::json!(String::from_utf8_lossy(value)),
                ValueRef::Blob(value) => serde_json::json!(value),
            })).collect::<rusqlite::Result<Vec<_>>>()
        }).map_err(|e| e.to_string())?;
        mapped.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }
    serde_json::to_string(&serde_json::json!({
        "sessions": rows(conn, "SELECT id, incarnation, workspace_path, title FROM sessions ORDER BY id", 4)?,
        "plans": rows(conn, "SELECT session_id, plan FROM session_plans ORDER BY session_id", 2)?,
        "tasks": rows(conn, "SELECT id, session_id, state FROM tasks ORDER BY id", 3)?,
        "claims": rows(conn, "SELECT session_id, incarnation, revision, task_id, claim, established FROM worktree_claims ORDER BY session_id, incarnation, revision, task_id", 6)?,
        "reconciliations": rows(conn, "SELECT session_id, incarnation, task_id, claim, legacy_revision FROM worktree_claim_reconciliations ORDER BY session_id, incarnation, task_id, claim, legacy_revision", 5)?,
        "baselines": rows(conn, "SELECT session_id, incarnation, revision, task_id, start_commit FROM worktree_baselines ORDER BY session_id, incarnation, revision, task_id", 5)?,
    })).map_err(|e| e.to_string())
}

impl Store {
    pub(crate) fn adoption_snapshot(&self) -> Result<String, String> {
        let conn = self.connection()?;
        adoption_snapshot(&conn)
    }

    /// Reserve only the exact evidence confirmed by the user. Never replace an
    /// existing reservation or mutate quarantined historical evidence.
    pub(crate) fn reserve_adoption(&self, snapshot: &str, session_id: i64, incarnation: &str, revision: u64, task_id: &str, claim: &str, legacy_revision: Option<u64>) -> Result<String, String> {
        let mut conn = self.connection()?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        if adoption_snapshot(&tx)? != snapshot { return Err("Adoption evidence changed since confirmation".into()); }
        if let Some(legacy_revision) = legacy_revision {
            let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM worktree_claims WHERE session_id = ?1 AND incarnation = 'legacy-v14:' || ?1 AND revision = ?2 AND task_id = ?3 AND claim = ?4)", params![session_id, legacy_revision, task_id, claim], |row| row.get(0)).map_err(|e| e.to_string())?;
            if !exists { return Err("Legacy evidence changed since confirmation".into()); }
            tx.execute("INSERT OR IGNORE INTO worktree_claim_reconciliations (session_id, incarnation, task_id, claim, legacy_revision) VALUES (?1, ?2, ?3, ?4, ?5)", params![session_id, incarnation, task_id, claim, legacy_revision]).map_err(|e| e.to_string())?;
        }
        tx.execute("INSERT INTO worktree_claims (session_id, incarnation, revision, task_id, claim) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO NOTHING", params![session_id, incarnation, revision, task_id, claim]).map_err(|e| e.to_string())?;
        let reserved: Option<(String, bool)> = tx.query_row("SELECT claim, established FROM worktree_claims WHERE session_id = ?1 AND incarnation = ?2 AND revision = ?3 AND task_id = ?4", params![session_id, incarnation, revision, task_id], |row| Ok((row.get(0)?, row.get(1)?))).optional().map_err(|e| e.to_string())?;
        if reserved.as_ref() != Some(&(claim.to_owned(), false)) { return Err("Existing worktree reservation conflicts".into()); }
        let reserved_snapshot = adoption_snapshot(&tx)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(reserved_snapshot)
    }
}

impl Store {
    pub(crate) fn mutate_plan<T>(&self, session_id: i64, mutate: impl FnOnce(Option<String>) -> Result<(String, T), String>) -> Result<T, String> {
        let mut conn = self.connection()?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        tx.query_row("SELECT id FROM sessions WHERE id = ?1", [session_id], |_| Ok(())).optional().map_err(|e| e.to_string())?.ok_or_else(|| "unknown session".to_string())?;
        let current = tx.query_row("SELECT plan FROM session_plans WHERE session_id = ?1", [session_id], |row| row.get(0)).optional().map_err(|e| e.to_string())?;
        let (json, result) = mutate(current.clone())?;
        // Plans overwrite earlier revisions. Preserve recorded worktree starts
        // before that information can disappear, without inventing old evidence.
        for raw in current.iter().chain(std::iter::once(&json)) {
            let plan: super::Plan = serde_json::from_str(raw).map_err(|e| e.to_string())?;
            for task in plan.tasks.iter().filter(|task| task.worktree) {
                if let Some(start) = &task.start_commit {
                    tx.execute("INSERT INTO worktree_baselines (session_id, incarnation, revision, task_id, start_commit) SELECT id, incarnation, ?2, ?3, ?4 FROM sessions WHERE id = ?1 ON CONFLICT DO NOTHING", params![session_id, plan.revision, task.id, start]).map_err(|e| e.to_string())?;
                }
            }
        }
        tx.execute("INSERT INTO session_plans (session_id, plan) VALUES (?1, ?2) ON CONFLICT(session_id) DO UPDATE SET plan = excluded.plan", params![session_id, json]).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(result)
    }
    pub(crate) fn worktree_claim(&self, session_id: i64, revision: u64, task_id: &str, reserve: bool) -> Result<Option<String>, String> {
        let mut conn = self.connection()?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        let raw: String = tx.query_row("SELECT plan FROM session_plans WHERE session_id = ?1", [session_id], |row| row.get(0)).optional().map_err(|e| e.to_string())?.ok_or("session has no plan")?;
        let plan: super::Plan = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        if plan.revision != revision || !plan.tasks.iter().any(|task| task.id == task_id && task.worktree) { return Err("unknown worktree task or plan revision".into()); }
        if reserve {
            tx.execute("INSERT INTO worktree_claims (session_id, incarnation, revision, task_id, claim) SELECT id, incarnation, ?2, ?3, ?4 FROM sessions WHERE id = ?1 ON CONFLICT DO NOTHING", params![session_id, revision, task_id, uuid::Uuid::new_v4().to_string()]).map_err(|e| e.to_string())?;
        }
        let claim = tx.query_row("SELECT claim FROM worktree_claims WHERE session_id = ?1 AND incarnation = (SELECT incarnation FROM sessions WHERE id = ?1) AND revision = ?2 AND task_id = ?3", params![session_id, revision, task_id], |row| row.get(0)).optional().map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(claim)
    }
    pub(crate) fn worktree_claim_established(&self, session_id: i64, revision: u64, task_id: &str) -> Result<bool, String> {
        self.connection()?.query_row("SELECT established FROM worktree_claims WHERE session_id = ?1 AND incarnation = (SELECT incarnation FROM sessions WHERE id = ?1) AND revision = ?2 AND task_id = ?3", params![session_id, revision, task_id], |row| row.get(0)).optional().map_err(|e| e.to_string()).map(|value| value.unwrap_or(false))
    }

    #[cfg(test)]
    /// Untrusted pre-v15 evidence: the session ID alone does not identify its former owner.
    pub(crate) fn quarantined_worktree_claims(&self, session_id: i64, task_id: &str) -> Result<Vec<(u64, String, bool)>, String> {
        let conn = self.connection()?;
        let mut stmt = conn.prepare("SELECT revision, claim, established FROM worktree_claims WHERE session_id = ?1 AND incarnation = 'legacy-v14:' || ?1 AND task_id = ?2 AND EXISTS (SELECT 1 FROM sessions WHERE id = ?1) ORDER BY revision").map_err(|e| e.to_string())?;
        let rows = stmt.query_map(params![session_id, task_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?))).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub(crate) fn establish_worktree_claim(&self, session_id: i64, revision: u64, task_id: &str, claim: &str) -> Result<(), String> {
        let changed = self.connection()?.execute("UPDATE worktree_claims SET established = 1 WHERE session_id = ?1 AND incarnation = (SELECT incarnation FROM sessions WHERE id = ?1) AND revision = ?2 AND task_id = ?3 AND claim = ?4", params![session_id, revision, task_id, claim]).map_err(|e| e.to_string())?;
        if changed != 1 { return Err("worktree claim no longer exists".into()); }
        Ok(())
    }

    #[cfg(test)]
    pub(crate) fn session_incarnation(&self, session_id: i64) -> Result<String, String> {
        self.connection()?.query_row("SELECT incarnation FROM sessions WHERE id = ?1", [session_id], |row| row.get(0)).optional().map_err(|e| e.to_string())?.ok_or_else(|| "unknown session".to_string())
    }

    pub(crate) fn adoption_workspace(&self, session_id: i64) -> Result<String, String> {
        self.connection()?.query_row("SELECT workspace_path FROM sessions WHERE id = ?1", [session_id], |row| row.get(0)).optional().map_err(|e| e.to_string())?.ok_or_else(|| "unknown session".into())
    }

    pub(crate) fn adoption_sessions(&self) -> Result<Vec<(i64, String)>, String> {
        let conn = self.connection()?;
        adoption_sessions(&conn)
    }

    pub(crate) fn commit_prepared_adoption(&self, prepared: &crate::workspace::PreparedAdoption<'_>) -> Result<(), String> {
        let evidence = prepared.evidence();
        let mut conn = self.connection()?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        if let Some(snapshot) = prepared.snapshot() {
            if adoption_snapshot(&tx)? != snapshot { return Err("Adoption evidence changed since confirmation".into()); }
        }
        if adoption_sessions(&tx)?.as_slice() != prepared.sessions() { return Err("Sessions changed since adoption preflight".into()); }
        let (incarnation, workspace): (String, String) = tx.query_row(
            "SELECT incarnation, workspace_path FROM sessions WHERE id = ?1", [evidence.session_id], |row| Ok((row.get(0)?, row.get(1)?))
        ).optional().map_err(|e| e.to_string())?.ok_or("unknown session")?;
        if incarnation != evidence.incarnation || incarnation.is_empty() || workspace != prepared.workspace() { return Err("Session changed since confirmation".into()); }
        let raw: String = tx.query_row("SELECT plan FROM session_plans WHERE session_id = ?1", [evidence.session_id], |row| row.get(0)).optional().map_err(|e| e.to_string())?.ok_or("session has no plan")?;
        let mut plan: super::Plan = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        if plan.session_id != evidence.session_id || plan.revision != evidence.revision { return Err("Plan changed since confirmation".into()); }
        let task = plan.tasks.iter_mut().find(|task| task.id == evidence.task_id && task.worktree).ok_or("unknown worktree task")?;
        if !matches!(task.status.as_str(), "queued" | "completed" | "failed" | "cancelled") { return Err("Task is active".into()); }
        if task.status != evidence.task_status { return Err("Task status changed since confirmation".into()); }
        let established: bool = tx.query_row("SELECT established FROM worktree_claims WHERE session_id = ?1 AND incarnation = ?2 AND revision = ?3 AND task_id = ?4 AND claim = ?5", params![evidence.session_id, evidence.incarnation, evidence.revision, evidence.task_id, evidence.claim], |row| row.get(0)).optional().map_err(|e| e.to_string())?.ok_or("worktree claim no longer exists")?;
        if task.start_commit.as_deref() != evidence.recorded_baseline && !(established && task.start_commit.as_deref() == Some(evidence.baseline)) { return Err("Baseline changed since confirmation".into()); }
        if task.start_commit.as_deref().is_some_and(|value| value != evidence.baseline) { return Err("Baseline changed since confirmation".into()); }
        let foreign: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM worktree_claims c WHERE c.claim = ?1 AND (c.session_id != ?2 OR c.incarnation != ?3 OR c.task_id != ?4) AND NOT (?5 AND c.session_id = ?2 AND c.task_id = ?4 AND c.incarnation = 'legacy-v14:' || c.session_id AND EXISTS(SELECT 1 FROM worktree_claim_reconciliations r WHERE r.session_id = ?2 AND r.incarnation = ?3 AND r.task_id = ?4 AND r.claim = c.claim AND r.legacy_revision = c.revision)))", params![evidence.claim, evidence.session_id, evidence.incarnation, evidence.task_id, prepared.snapshot().is_some()], |row| row.get(0)).map_err(|e| e.to_string())?;
        if foreign { return Err("Worktree claim belongs to another session".into()); }
        for id in std::iter::once(evidence.session_id).chain(prepared.contenders().iter().copied()) {
            let mut related = id == evidence.session_id;
            let claim_exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM worktree_claims WHERE session_id = ?1 AND task_id = ?2)", params![id, evidence.task_id], |row| row.get(0)).map_err(|e| e.to_string())?;
            related |= claim_exists;
            let conflict: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM worktree_claims c WHERE c.session_id = ?1 AND c.task_id = ?2 AND c.established = 1 AND (c.session_id != ?3 OR c.incarnation != ?4 OR c.claim != ?5) AND NOT (?6 AND c.session_id = ?3 AND c.task_id = ?2 AND c.claim = ?5 AND c.incarnation = 'legacy-v14:' || c.session_id AND EXISTS(SELECT 1 FROM worktree_claim_reconciliations r WHERE r.session_id = ?3 AND r.incarnation = ?4 AND r.task_id = ?2 AND r.claim = c.claim AND r.legacy_revision = c.revision)))", params![id, evidence.task_id, evidence.session_id, evidence.incarnation, evidence.claim, prepared.snapshot().is_some()], |row| row.get(0)).map_err(|e| e.to_string())?;
            if conflict { return Err("An established worktree claim conflicts".into()); }
            if id != evidence.session_id {
                let other: Option<String> = tx.query_row("SELECT plan FROM session_plans WHERE session_id = ?1", [id], |row| row.get(0)).optional().map_err(|e| e.to_string())?;
                if let Some(raw) = other {
                    if let Ok(other) = serde_json::from_str::<super::Plan>(&raw) {
                        let contender = other.tasks.iter().find(|task| task.id == evidence.task_id && task.worktree);
                        related |= contender.is_some();
                        if contender.is_some_and(|task| matches!(task.status.as_str(), "running" | "review")) { return Err("Another session has an active task".into()); }
                    } else {
                        // A malformed plan cannot identify its task; still refuse durable active rows.
                        related = true;
                    }
                }
            }
            if related {
                let active: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM tasks WHERE session_id = ?1 AND state IN ('running', 'review'))", [id], |row| row.get(0)).map_err(|e| e.to_string())?;
                if active { return Err("A session has an active task".into()); }
            }
        }
        crate::workspace::revalidate_prepared_adoption(prepared)?;
        if established && !prepared.marker_present() { return Err("Established worktree claim marker is missing".into()); }
        crate::workspace::publish_prepared_adoption(prepared)?;
        if established { return Ok(()); }
        if task.start_commit.is_none() { task.start_commit = Some(evidence.baseline.to_owned()); }
        tx.execute("UPDATE session_plans SET plan = ?2 WHERE session_id = ?1", params![evidence.session_id, serde_json::to_string(&plan).map_err(|e| e.to_string())?]).map_err(|e| e.to_string())?;
        tx.execute("UPDATE worktree_claims SET established = 1 WHERE session_id = ?1 AND incarnation = ?2 AND revision = ?3 AND task_id = ?4 AND claim = ?5 AND established = 0", params![evidence.session_id, evidence.incarnation, evidence.revision, evidence.task_id, evidence.claim]).map_err(|e| e.to_string())?;
        let mut payload = serde_json::json!({"plan_task_id": evidence.task_id, "head": evidence.head, "start_commit": evidence.baseline, "path": evidence.path.to_string_lossy(), "evidence_kind": prepared.evidence_kind(), "evidence_revision": prepared.evidence_revision()});
        crate::db::redact_value(&mut payload);
        tx.execute("INSERT INTO events (session_id, task_id, kind, payload) VALUES (?1, NULL, 'worktree_adopted', ?2)", params![evidence.session_id, serde_json::to_string(&payload).map_err(|e| e.to_string())?]).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }



    pub(crate) fn load_plan(&self, session_id: i64) -> Result<Option<String>, String> {
        self.connection()?.query_row("SELECT plan FROM session_plans WHERE session_id = ?1", [session_id], |row| row.get(0)).optional().map_err(|e| e.to_string())
    }

    pub(crate) fn create_named_session(&self, title: &str, project_id: i64, workspace_path: &str, opt_in_worktree: bool) -> Result<SessionSummary, String> {
        let conn = self.connection()?;
        let summary = conn.query_row("INSERT INTO sessions (state, title, project_id, workspace_path, opt_in_worktree, concise_replies, created_at) VALUES ('active', ?1, ?2, ?3, ?4, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) RETURNING id, title, workspace_path, opt_in_worktree, created_at, concise_replies, model, team, effort, harness", params![title, project_id, workspace_path, opt_in_worktree], session_summary).map_err(|e| e.to_string())?;
        if !title.is_empty() && title != "New session" {
            let _ = conn.execute("INSERT OR REPLACE INTO session_title_state (session_id, custom) VALUES (?1, 1)", [summary.id]);
        }
        Ok(summary)
    }

    /// @adr ADR-0018.D5
    pub(crate) fn set_placeholder_title(&self, id: i64, title: &str) -> Result<(), String> {
        let conn = self.connection()?;
        let is_custom: bool = conn.query_row("SELECT custom FROM session_title_state WHERE session_id = ?1", [id], |r| r.get(0)).unwrap_or(0) == 1;
        if !is_custom {
            let _ = conn.execute("UPDATE sessions SET title = ?1 WHERE id = ?2 AND (title = '' OR title = 'New session')", params![title, id]);
        }
        Ok(())
    }

    /// @adr ADR-0018.D5
    pub(crate) fn update_generated_title(&self, id: i64, title: &str) -> Result<bool, String> {
        let conn = self.connection()?;
        let is_custom: bool = conn.query_row("SELECT custom FROM session_title_state WHERE session_id = ?1", [id], |r| r.get(0)).unwrap_or(0) == 1;
        if is_custom {
            return Ok(false);
        }
        let rows = conn.execute("UPDATE sessions SET title = ?1 WHERE id = ?2", params![title, id]).unwrap_or(0);
        Ok(rows > 0)
    }


    pub(crate) fn list_sessions(&self) -> Result<Vec<SessionSummary>, String> {
        let conn = self.connection()?;
        let mut stmt = conn.prepare("SELECT id, title, workspace_path, opt_in_worktree, created_at, concise_replies, model, team, effort, harness FROM sessions ORDER BY id DESC").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], session_summary).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub(crate) fn set_session_worktree(&self, id: i64, enabled: bool) -> Result<SessionSummary, String> {
        self.connection()?.query_row("UPDATE sessions SET opt_in_worktree = ?2 WHERE id = ?1 RETURNING id, title, workspace_path, opt_in_worktree, created_at, concise_replies, model, team, effort, harness", params![id, enabled], session_summary).optional().map_err(|e| e.to_string())?.ok_or_else(|| "unknown session".to_string())
    }

    /// @adr ADR-0020.D2
    pub(crate) fn set_session_concise(&self, id: i64, enabled: bool) -> Result<(), String> {
        let changed = self.connection()?.execute("UPDATE sessions SET concise_replies = ?2 WHERE id = ?1", params![id, enabled]).map_err(|e| e.to_string())?;
        if changed == 0 { return Err("unknown session".into()); }
        Ok(())
    }

    /// @adr ADR-0020.D2
    pub(crate) fn session_concise(&self, id: i64) -> Result<bool, String> {
        self.connection()?.query_row("SELECT concise_replies FROM sessions WHERE id = ?1", [id], |row| row.get(0)).optional().map_err(|e| e.to_string())?.ok_or_else(|| "unknown session".to_string())
    }

    /// @adr ADR-0021.D2
    pub(crate) fn set_session_model(&self, id: i64, model: Option<&str>) -> Result<(), String> {
        let changed = self.connection()?.execute("UPDATE sessions SET model = ?2 WHERE id = ?1", params![id, model]).map_err(|e| e.to_string())?;
        if changed == 0 { return Err("unknown session".into()); }
        Ok(())
    }

    pub(crate) fn set_session_harness(&self, id: i64, harness: Option<&str>) -> Result<(), String> {
        if harness.is_some_and(|value| crate::agent::CapabilityRegistry::get(value).is_none()) { return Err("unknown harness".into()); }
        let changed = self.connection()?.execute("UPDATE sessions SET harness = ?2 WHERE id = ?1", params![id, harness]).map_err(|e| e.to_string())?;
        if changed == 0 { return Err("unknown session".into()); }
        Ok(())
    }

    /// @adr ADR-0021.D2
    pub(crate) fn session_model(&self, id: i64) -> Result<Option<String>, String> {
        self.connection()?.query_row("SELECT model FROM sessions WHERE id = ?1", [id], |row| row.get(0)).optional().map_err(|e| e.to_string())?.ok_or_else(|| "unknown session".to_string())
    }

    /// @adr ADR-0022.D1
    pub(crate) fn set_session_effort(&self, id: i64, effort: Option<&str>) -> Result<(), String> {
        let changed = self.connection()?.execute("UPDATE sessions SET effort = ?2 WHERE id = ?1", params![id, effort]).map_err(|e| e.to_string())?;
        if changed == 0 { return Err("unknown session".into()); }
        Ok(())
    }

    /// @adr ADR-0022.D1
    pub(crate) fn session_effort(&self, id: i64) -> Result<Option<String>, String> {
        self.connection()?.query_row("SELECT effort FROM sessions WHERE id = ?1", [id], |row| row.get(0)).optional().map_err(|e| e.to_string())?.ok_or_else(|| "unknown session".to_string())
    }

    pub(crate) fn set_session_team(&self, id: i64, team: Option<&str>) -> Result<(), String> {
        let conn = self.connection()?;
        if let Some(team) = team {
            if !conn.query_row("SELECT EXISTS(SELECT 1 FROM teams WHERE id = ?1)", [team], |row| row.get::<_, bool>(0)).map_err(|e| e.to_string())? {
                return Err("unknown team".into());
            }
        }
        let changed = conn.execute("UPDATE sessions SET team = ?2 WHERE id = ?1", params![id, team]).map_err(|e| e.to_string())?;
        if changed == 0 { return Err("unknown session".into()); }
        Ok(())
    }

    pub(crate) fn session_team(&self, session_id: i64) -> Result<Option<String>, String> {
        self.connection()?.query_row("SELECT team FROM sessions WHERE id = ?1", [session_id], |row| row.get(0)).optional().map_err(|e| e.to_string())?.ok_or_else(|| "unknown session".to_string())
    }
}

fn session_summary(row: &rusqlite::Row<'_>) -> rusqlite::Result<SessionSummary> {
    Ok(SessionSummary { id: row.get(0)?, title: row.get(1)?, workspace_path: row.get(2)?, opt_in_worktree: row.get(3)?, created_at: row.get(4)?, concise_replies: row.get(5)?, model: row.get(6)?, team: row.get(7)?, effort: row.get(8)?, harness: row.get(9)? })
}
