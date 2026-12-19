// @adr ADR-0005.D1
// @adr ADR-0020.D2
// @adr ADR-0021.D2
// @adr ADR-0011.D1
// @adr ADR-0037.D5
// @adr ADR-0038.D3
// @adr ADR-0038.D6
// @adr ADR-0071.D1
// @adr ADR-0071.D2
// @adr ADR-0071.D3
use regex::Regex;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
};
use tauri::State;

const LATEST_SCHEMA_VERSION: i64 = 26;

mod ledger;
pub use ledger::{Bucket, GroupBy, LedgerEntry, LedgerRow};

/// Picks the sqlite path: env override, else dev or release file name.
pub fn resolve_db_path(data_dir: &Path, debug: bool, env_override: Option<&str>) -> PathBuf {
    match env_override {
        Some(p) if !p.trim().is_empty() => PathBuf::from(p),
        _ if debug => data_dir.join("bentobox-dev.sqlite"),
        _ => data_dir.join("bentobox.sqlite"),
    }
}

#[derive(Clone)]
pub struct Store(std::sync::Arc<Mutex<Connection>>);

#[derive(Debug, Serialize, Deserialize)]
pub struct Event {
    pub id: i64,
    pub session_id: i64,
    pub task_id: Option<i64>,
    pub kind: String,
    pub payload: Value,
    pub created_at: String,
}

impl Store {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, String> {
        let mut conn = Connection::open(path).map_err(|e| e.to_string())?;
        conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;")
            .map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let version: i64 = tx
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .map_err(|e| e.to_string())?;
        if version > LATEST_SCHEMA_VERSION {
            return Err(format!("unsupported database schema version {version}"));
        }
        if version == 0 {
            tx.execute_batch(
                "CREATE TABLE sessions (id INTEGER PRIMARY KEY, state TEXT NOT NULL);
                 CREATE TABLE tasks (id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES sessions(id), title TEXT NOT NULL, state TEXT NOT NULL, UNIQUE(id, session_id));
                 CREATE TABLE task_dependencies (session_id INTEGER NOT NULL, task_id INTEGER NOT NULL, depends_on_id INTEGER NOT NULL, PRIMARY KEY(task_id, depends_on_id), FOREIGN KEY(task_id, session_id) REFERENCES tasks(id, session_id), FOREIGN KEY(depends_on_id, session_id) REFERENCES tasks(id, session_id), CHECK(task_id != depends_on_id));
                 CREATE TABLE events (id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES sessions(id), task_id INTEGER, kind TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), FOREIGN KEY(task_id, session_id) REFERENCES tasks(id, session_id));
                 CREATE INDEX events_session_id_id ON events(session_id, id);
                 CREATE TABLE capability_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                 PRAGMA user_version = 1;"
            ).map_err(|e| e.to_string())?;
        }
        if version < 2 {
            tx.execute_batch(
                "CREATE TABLE session_plans (session_id INTEGER PRIMARY KEY REFERENCES sessions(id), plan TEXT NOT NULL);
                 ALTER TABLE sessions ADD COLUMN title TEXT NOT NULL DEFAULT '';
                 ALTER TABLE sessions ADD COLUMN workspace_path TEXT NOT NULL DEFAULT '';
                 ALTER TABLE sessions ADD COLUMN opt_in_worktree INTEGER NOT NULL DEFAULT 0;
                 ALTER TABLE sessions ADD COLUMN created_at TEXT NOT NULL DEFAULT '';
                 PRAGMA user_version = 2;"
            ).map_err(|e| e.to_string())?;
        }
        if version < 3 {
            tx.execute_batch(
                "CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT NOT NULL, root_path TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
                 ALTER TABLE sessions ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL;"
            ).map_err(|e| e.to_string())?;
            let paths = {
                let mut stmt = tx.prepare("SELECT DISTINCT workspace_path FROM sessions WHERE workspace_path != ''").map_err(|e| e.to_string())?;
                let rows = stmt.query_map([], |row| row.get::<_, String>(0)).map_err(|e| e.to_string())?;
                rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
            };
            for path in paths {
                // Old sessions can refer to deleted or non-Git workspaces; keep them unlinked.
                if let Ok((root, name)) = crate::project::repository_root(Path::new(&path)) {
                    tx.execute("INSERT INTO projects (name, root_path) VALUES (?1, ?2) ON CONFLICT(root_path) DO NOTHING", params![name, root]).map_err(|e| e.to_string())?;
                    tx.execute("UPDATE sessions SET project_id = (SELECT id FROM projects WHERE root_path = ?1) WHERE workspace_path = ?2", params![root, path]).map_err(|e| e.to_string())?;
                }
            }
            tx.pragma_update(None, "user_version", 3).map_err(|e| e.to_string())?;
        }
        if version < 4 {
            tx.execute_batch(
                "CREATE TABLE settings (key TEXT PRIMARY KEY, value_type TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
                 PRAGMA user_version = 4;"
            ).map_err(|e| e.to_string())?;
        }
        if version < 5 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS session_title_state (session_id INTEGER PRIMARY KEY REFERENCES sessions(id), custom INTEGER NOT NULL DEFAULT 0);
                 PRAGMA user_version = 5;"
            ).map_err(|e| e.to_string())?;
        }
        if version < 6 {
            tx.execute_batch(
                "ALTER TABLE sessions ADD COLUMN concise_replies INTEGER NOT NULL DEFAULT 0;
                 PRAGMA user_version = 6;"
            ).map_err(|e| e.to_string())?;
        }
        if version < 7 {
            tx.execute_batch("ALTER TABLE sessions ADD COLUMN model TEXT; PRAGMA user_version = 7;").map_err(|e| e.to_string())?;
        }
        if version < 8 {
            tx.execute_batch(
                "CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, role TEXT NOT NULL CHECK(role IN ('orchestrator','sub_agents','review')), is_default INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
                 CREATE UNIQUE INDEX teams_default_role ON teams(role) WHERE is_default = 1;
                 CREATE TABLE team_steps (team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, position INTEGER NOT NULL, harness TEXT NOT NULL, model TEXT, effort TEXT CHECK(effort IN ('low','medium','high') OR effort IS NULL), PRIMARY KEY(team_id, position));
                 ALTER TABLE sessions ADD COLUMN team TEXT;
                 PRAGMA user_version = 8;"
            ).map_err(|e| e.to_string())?;
        }
        if version < 9 {
            tx.execute_batch(
                "ALTER TABLE sessions ADD COLUMN effort TEXT;
                 CREATE TABLE favorite_models (id INTEGER PRIMARY KEY AUTOINCREMENT, harness TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', effort TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), UNIQUE(harness, model, effort));
                 CREATE TABLE harness_paths (harness_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('executable','launcher')), path TEXT NOT NULL, PRIMARY KEY(harness_id, kind));
                 PRAGMA user_version = 9;"
            ).map_err(|e| e.to_string())?;
        }
        if version < 10 {
            tx.execute_batch(
                "ALTER TABLE sessions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
                 ALTER TABLE sessions ADD COLUMN archived_previous_state TEXT;
                 CREATE INDEX sessions_archived ON sessions(archived);
                 CREATE INDEX events_session_created_at ON events(session_id, created_at DESC);
                 CREATE VIRTUAL TABLE search_index USING fts5(source UNINDEXED, source_id UNINDEXED, content);
                 INSERT INTO search_index SELECT 'project', id, name FROM projects;
                 INSERT INTO search_index SELECT 'session', id, title FROM sessions;
                 INSERT INTO search_index SELECT 'message', id, json_extract(payload, '$.text') FROM events WHERE json_valid(payload) AND json_type(payload, '$.text') = 'text';
                 CREATE TRIGGER search_project_insert AFTER INSERT ON projects BEGIN INSERT INTO search_index VALUES ('project', new.id, new.name); END;
                 CREATE TRIGGER search_project_update AFTER UPDATE OF name ON projects BEGIN DELETE FROM search_index WHERE source = 'project' AND source_id = old.id; INSERT INTO search_index VALUES ('project', new.id, new.name); END;
                 CREATE TRIGGER search_project_delete AFTER DELETE ON projects BEGIN DELETE FROM search_index WHERE source = 'project' AND source_id = old.id; END;
                 CREATE TRIGGER search_session_insert AFTER INSERT ON sessions BEGIN INSERT INTO search_index VALUES ('session', new.id, new.title); END;
                 CREATE TRIGGER search_session_update AFTER UPDATE OF title ON sessions BEGIN DELETE FROM search_index WHERE source = 'session' AND source_id = old.id; INSERT INTO search_index VALUES ('session', new.id, new.title); END;
                 CREATE TRIGGER search_session_delete AFTER DELETE ON sessions BEGIN DELETE FROM search_index WHERE source = 'session' AND source_id = old.id; END;
                 CREATE TRIGGER search_event_insert AFTER INSERT ON events WHEN json_valid(new.payload) AND json_type(new.payload, '$.text') = 'text' BEGIN INSERT INTO search_index VALUES ('message', new.id, json_extract(new.payload, '$.text')); END;
                 CREATE TRIGGER search_event_update AFTER UPDATE OF payload ON events BEGIN DELETE FROM search_index WHERE source = 'message' AND source_id = old.id; INSERT INTO search_index SELECT 'message', new.id, json_extract(new.payload, '$.text') WHERE json_valid(new.payload) AND json_type(new.payload, '$.text') = 'text'; END;
                 CREATE TRIGGER search_event_delete AFTER DELETE ON events BEGIN DELETE FROM search_index WHERE source = 'message' AND source_id = old.id; END;
                 PRAGMA user_version = 10;"
            ).map_err(|e| e.to_string())?;
        }
        if version < 11 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS project_settings (project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, harness TEXT, model TEXT, effort TEXT, team TEXT, worktree INTEGER NOT NULL DEFAULT 0);
                 PRAGMA user_version = 11;"
            ).map_err(|e| e.to_string())?;
        }
        if version < 12 {
            tx.execute_batch("ALTER TABLE sessions ADD COLUMN harness TEXT; PRAGMA user_version = 12;").map_err(|e| e.to_string())?;
        }
        if version < 13 {
            tx.execute_batch("CREATE TABLE worktree_claims (session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, revision INTEGER NOT NULL, task_id TEXT NOT NULL, claim TEXT NOT NULL, established INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(session_id, revision, task_id)); PRAGMA user_version = 13;").map_err(|e| e.to_string())?;
        }
        if version < 14 {
            tx.execute_batch(
                "ALTER TABLE sessions ADD COLUMN incarnation TEXT NOT NULL DEFAULT '';
                 UPDATE sessions SET incarnation = lower(hex(randomblob(16)));
                 CREATE TRIGGER session_incarnation_insert AFTER INSERT ON sessions BEGIN
                   UPDATE sessions SET incarnation = lower(hex(randomblob(16))) WHERE id = new.id;
                 END;
                 CREATE TRIGGER session_incarnation_immutable BEFORE UPDATE OF incarnation ON sessions
                   WHEN old.incarnation != '' BEGIN SELECT RAISE(ABORT, 'session incarnation is immutable'); END;
                 PRAGMA user_version = 14;"
            ).map_err(|e| e.to_string())?;
        }
        // Pre-v15 claim rows do not prove which incarnation held a reused session ID.
        // Keep them as quarantined evidence; a future confirmed adoption must reconcile them.
        if version < 15 {
            tx.execute_batch(
                "CREATE UNIQUE INDEX sessions_incarnation_unique ON sessions(incarnation);
                 ALTER TABLE worktree_claims RENAME TO worktree_claims_v14;
                 CREATE TABLE worktree_claims (session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, incarnation TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL, task_id TEXT NOT NULL, claim TEXT NOT NULL, established INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(session_id, incarnation, revision, task_id));
                 CREATE INDEX worktree_claims_claim ON worktree_claims(claim);
                 CREATE INDEX worktree_claims_task ON worktree_claims(task_id, established);
                 INSERT INTO worktree_claims (session_id, incarnation, revision, task_id, claim, established) SELECT session_id, 'legacy-v14:' || session_id, revision, task_id, claim, established FROM worktree_claims_v14;
                 CREATE TRIGGER claim_owner_insert BEFORE INSERT ON worktree_claims BEGIN
                   SELECT CASE WHEN (SELECT incarnation FROM sessions WHERE id = NEW.session_id) IS NULL OR (NEW.incarnation != '' AND NEW.incarnation != (SELECT incarnation FROM sessions WHERE id = NEW.session_id)) THEN RAISE(ABORT, 'invalid claim incarnation') END;
                   SELECT CASE WHEN EXISTS(SELECT 1 FROM worktree_claims WHERE claim = NEW.claim AND (session_id != NEW.session_id OR incarnation != (SELECT incarnation FROM sessions WHERE id = NEW.session_id) OR task_id != NEW.task_id)) THEN RAISE(ABORT, 'claim belongs to another owner') END;
                 END;
                 CREATE TRIGGER claim_incarnation_insert AFTER INSERT ON worktree_claims WHEN NEW.incarnation = '' BEGIN
                   UPDATE worktree_claims SET incarnation = (SELECT incarnation FROM sessions WHERE id = NEW.session_id) WHERE session_id = NEW.session_id AND incarnation = '' AND revision = NEW.revision AND task_id = NEW.task_id;
                 END;
                 CREATE TRIGGER claim_owner_update BEFORE UPDATE OF claim, session_id, incarnation, task_id ON worktree_claims BEGIN
                   SELECT CASE WHEN (SELECT incarnation FROM sessions WHERE id = NEW.session_id) IS NULL OR NEW.incarnation != (SELECT incarnation FROM sessions WHERE id = NEW.session_id) THEN RAISE(ABORT, 'invalid claim incarnation') END;
                   SELECT CASE WHEN EXISTS(SELECT 1 FROM worktree_claims WHERE claim = NEW.claim AND NOT (session_id = OLD.session_id AND incarnation = OLD.incarnation AND revision = OLD.revision AND task_id = OLD.task_id) AND (session_id != NEW.session_id OR incarnation != NEW.incarnation OR task_id != NEW.task_id)) THEN RAISE(ABORT, 'claim belongs to another owner') END;
                 END;
                 DROP TABLE worktree_claims_v14;
                 PRAGMA user_version = 15;"
            ).map_err(|e| e.to_string())?;
        }
        if version < 16 {
            // A quarantined row is retained unchanged. Only an explicit, validated
            // reconciliation may associate its exact marker with a new incarnation.
            tx.execute_batch(
                "CREATE TABLE worktree_claim_reconciliations (
                    session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    incarnation TEXT NOT NULL,
                    task_id TEXT NOT NULL,
                    claim TEXT NOT NULL,
                    legacy_revision INTEGER NOT NULL,
                    PRIMARY KEY(session_id, incarnation, task_id, claim, legacy_revision)
                 );
                 DROP TRIGGER claim_owner_insert;
                 CREATE TRIGGER claim_owner_insert BEFORE INSERT ON worktree_claims BEGIN
                   SELECT CASE WHEN (SELECT incarnation FROM sessions WHERE id = NEW.session_id) IS NULL OR (NEW.incarnation != '' AND NEW.incarnation != (SELECT incarnation FROM sessions WHERE id = NEW.session_id)) THEN RAISE(ABORT, 'invalid claim incarnation') END;
                   SELECT CASE WHEN EXISTS(SELECT 1 FROM worktree_claims old WHERE old.claim = NEW.claim AND (old.session_id != NEW.session_id OR old.incarnation != (SELECT incarnation FROM sessions WHERE id = NEW.session_id) OR old.task_id != NEW.task_id) AND NOT (old.session_id = NEW.session_id AND old.task_id = NEW.task_id AND old.incarnation = 'legacy-v14:' || old.session_id AND EXISTS (SELECT 1 FROM worktree_claim_reconciliations r WHERE r.session_id = NEW.session_id AND r.incarnation = (SELECT incarnation FROM sessions WHERE id = NEW.session_id) AND r.task_id = NEW.task_id AND r.claim = old.claim AND r.legacy_revision = old.revision))) THEN RAISE(ABORT, 'claim belongs to another owner') END;
                 END;
                 PRAGMA user_version = 16;"
            ).map_err(|e| e.to_string())?;
        }
        if version < 17 {
            tx.execute_batch("CREATE TABLE worktree_baselines (
                session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                incarnation TEXT NOT NULL, revision INTEGER NOT NULL, task_id TEXT NOT NULL,
                start_commit TEXT NOT NULL,
                PRIMARY KEY(session_id, incarnation, revision, task_id)
            ); PRAGMA user_version = 17;").map_err(|e| e.to_string())?;
        }
        if version < 18 {
            // Databases that skipped v11 have no table yet; create it with the column.
            tx.execute_batch("CREATE TABLE IF NOT EXISTS project_settings (project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, harness TEXT, model TEXT, effort TEXT, team TEXT, worktree INTEGER NOT NULL DEFAULT 0);").map_err(|e| e.to_string())?;
            let has_column: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('project_settings') WHERE name = 'source_branch')", [], |row| row.get(0)).map_err(|e| e.to_string())?;
            if !has_column { tx.execute_batch("ALTER TABLE project_settings ADD COLUMN source_branch TEXT;").map_err(|e| e.to_string())?; }
            tx.execute_batch("PRAGMA user_version = 18;").map_err(|e| e.to_string())?;
        }
        if version < 19 {
            // @adr ADR-0075.D1
            let has_column: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('project_settings') WHERE name = 'github_account')", [], |row| row.get(0)).map_err(|e| e.to_string())?;
            if !has_column { tx.execute_batch("ALTER TABLE project_settings ADD COLUMN github_account TEXT;").map_err(|e| e.to_string())?; }
            tx.execute_batch("PRAGMA user_version = 19;").map_err(|e| e.to_string())?;
        }
        if version < 20 {
            // @adr ADR-0079.D2
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS permission_rules (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    scope TEXT NOT NULL CHECK(scope IN ('user', 'project')),
                    project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
                    decision TEXT NOT NULL CHECK(decision IN ('allow', 'deny')),
                    command_prefix TEXT NOT NULL,
                    display_command TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                    CHECK((scope = 'user' AND project_id IS NULL) OR (scope = 'project' AND project_id IS NOT NULL))
                );
                CREATE INDEX IF NOT EXISTS idx_permission_rules_scope ON permission_rules(scope, project_id);
                CREATE TABLE IF NOT EXISTS permission_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
                    project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
                    task_id TEXT NOT NULL,
                    harness TEXT NOT NULL,
                    command TEXT,
                    operation TEXT NOT NULL,
                    decision TEXT NOT NULL CHECK(decision IN ('allow', 'deny', 'allow_always', 'cancelled')),
                    source TEXT NOT NULL CHECK(source IN ('manual', 'rule')),
                    scope TEXT CHECK(scope IN ('user', 'project') OR scope IS NULL),
                    rule_id INTEGER REFERENCES permission_rules(id) ON DELETE SET NULL,
                    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                );
                CREATE INDEX IF NOT EXISTS idx_permission_history_created ON permission_history(id DESC);
                PRAGMA user_version = 20;"
            ).map_err(|e| e.to_string())?;
        }
        if version < 21 {
            let has_column: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('projects') WHERE name = 'position')", [], |row| row.get(0)).map_err(|e| e.to_string())?;
            // A legacy database can predate the projects table; there is nothing to order then.
            let has_table: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'projects')", [], |row| row.get(0)).map_err(|e| e.to_string())?;
            if has_table && !has_column {
                tx.execute_batch(
                    "ALTER TABLE projects ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
                     WITH ordered AS (
                         SELECT id, ROW_NUMBER() OVER (ORDER BY name COLLATE NOCASE, id) - 1 AS pos
                         FROM projects
                     )
                     UPDATE projects
                     SET position = (SELECT pos FROM ordered WHERE ordered.id = projects.id);"
                ).map_err(|e| e.to_string())?;
            }
            tx.execute_batch("PRAGMA user_version = 21;").map_err(|e| e.to_string())?;
        }
        if version < 22 {
            // @adr ADR-0084.D3
            // The ledger has no foreign key to sessions: usage history must outlive a deleted session.
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS price_versions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    provider TEXT NOT NULL,
                    model_id TEXT NOT NULL,
                    canonical_id TEXT,
                    rate_input REAL NOT NULL,
                    rate_output REAL NOT NULL,
                    rate_cache_read REAL NOT NULL,
                    rate_cache_write REAL NOT NULL,
                    context_limit INTEGER,
                    source_sha256 TEXT NOT NULL,
                    fetched_at_ms INTEGER,
                    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                );
                CREATE INDEX IF NOT EXISTS idx_price_versions_model ON price_versions(provider, model_id, id DESC);
                CREATE TABLE IF NOT EXISTS usage_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                    session_id INTEGER,
                    task_id INTEGER,
                    harness TEXT NOT NULL,
                    model TEXT,
                    input_tokens INTEGER NOT NULL,
                    output_tokens INTEGER NOT NULL,
                    cache_read_tokens INTEGER NOT NULL DEFAULT 0,
                    cache_write_tokens INTEGER NOT NULL DEFAULT 0,
                    thought_tokens INTEGER NOT NULL DEFAULT 0,
                    total_tokens INTEGER NOT NULL DEFAULT 0,
                    billable_output_tokens INTEGER NOT NULL,
                    price_version_id INTEGER REFERENCES price_versions(id),
                    cost_estimated REAL,
                    cost_reported REAL
                );
                CREATE INDEX IF NOT EXISTS idx_usage_events_created ON usage_events(created_at);
                CREATE INDEX IF NOT EXISTS idx_usage_events_harness ON usage_events(harness, created_at);
                CREATE INDEX IF NOT EXISTS idx_usage_events_model ON usage_events(model, created_at);
                PRAGMA user_version = 22;"
            ).map_err(|e| e.to_string())?;
        }
        if version < 23 {
            // @adr ADR-0085.D1
            // @adr ADR-0085.D3
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS mcp_registry_cache (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    version TEXT NOT NULL,
                    package_registry TEXT NOT NULL DEFAULT '',
                    package_identifier TEXT NOT NULL DEFAULT '',
                    transport TEXT NOT NULL CHECK(transport IN ('stdio', 'http', 'sse')),
                    command TEXT NOT NULL DEFAULT '',
                    args_json TEXT NOT NULL DEFAULT '[]',
                    url TEXT NOT NULL DEFAULT '',
                    declared_env_json TEXT NOT NULL DEFAULT '[]',
                    is_verified_namespace INTEGER NOT NULL DEFAULT 0,
                    is_deprecated INTEGER NOT NULL DEFAULT 0,
                    integrity TEXT NOT NULL DEFAULT '',
                    raw_json TEXT NOT NULL DEFAULT '{}',
                    synced_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                );
                CREATE INDEX IF NOT EXISTS idx_mcp_registry_cache_name ON mcp_registry_cache(name);
                CREATE TABLE IF NOT EXISTS mcp_registry_meta (
                    id INTEGER PRIMARY KEY CHECK(id = 1),
                    last_synced_at TEXT,
                    last_error TEXT,
                    total_count INTEGER NOT NULL DEFAULT 0
                );
                INSERT OR IGNORE INTO mcp_registry_meta (id, total_count) VALUES (1, 0);
                CREATE TABLE IF NOT EXISTS mcp_servers (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    tier TEXT NOT NULL CHECK(tier IN ('recommended', 'registry_verified', 'custom')),
                    transport TEXT NOT NULL CHECK(transport IN ('stdio', 'http', 'sse')),
                    command TEXT NOT NULL DEFAULT '',
                    args_json TEXT NOT NULL DEFAULT '[]',
                    url TEXT NOT NULL DEFAULT '',
                    version TEXT NOT NULL DEFAULT '',
                    integrity TEXT NOT NULL DEFAULT '',
                    declared_env_json TEXT NOT NULL DEFAULT '[]',
                    user_env_json TEXT NOT NULL DEFAULT '{}',
                    secret_env_keys_json TEXT NOT NULL DEFAULT '[]',
                    headers_json TEXT NOT NULL DEFAULT '{}',
                    secret_header_keys_json TEXT NOT NULL DEFAULT '[]',
                    approved INTEGER NOT NULL DEFAULT 0,
                    approved_command TEXT NOT NULL DEFAULT '',
                    approved_version TEXT NOT NULL DEFAULT '',
                    approved_env_json TEXT NOT NULL DEFAULT '[]',
                    tool_hash TEXT NOT NULL DEFAULT '',
                    tools_json TEXT NOT NULL DEFAULT '[]',
                    is_deprecated INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                );
                CREATE TABLE IF NOT EXISTS mcp_server_scopes (
                    server_id TEXT NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
                    scope_type TEXT NOT NULL CHECK(scope_type IN ('user', 'project', 'team')),
                    scope_id TEXT NOT NULL DEFAULT '',
                    enabled INTEGER NOT NULL DEFAULT 1,
                    PRIMARY KEY(server_id, scope_type, scope_id)
                );
                PRAGMA user_version = 23;"
            ).map_err(|e| e.to_string())?;
        }
        if version < 24 {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS session_prs (
                    session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    pr_url TEXT NOT NULL,
                    pr_number INTEGER NOT NULL,
                    repo TEXT NOT NULL,
                    head_branch TEXT,
                    state TEXT NOT NULL DEFAULT 'OPEN',
                    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                    PRIMARY KEY (session_id, pr_url)
                );
                CREATE INDEX IF NOT EXISTS idx_session_prs_url ON session_prs(pr_url);
                CREATE INDEX IF NOT EXISTS idx_session_prs_state ON session_prs(state);
                PRAGMA user_version = 24;"
            ).map_err(|e| e.to_string())?;
        }
        if version < 25 {
            // @adr ADR-0093.D1
            let has_column: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info('permission_rules') WHERE name = 'allow_shell_operators')",
                [],
                |row| row.get(0),
            ).map_err(|e| e.to_string())?;
            if !has_column {
                tx.execute_batch("ALTER TABLE permission_rules ADD COLUMN allow_shell_operators INTEGER NOT NULL DEFAULT 0;")
                    .map_err(|e| e.to_string())?;
            }
            tx.execute_batch("PRAGMA user_version = 25;").map_err(|e| e.to_string())?;
        }
        if version < 26 {
            let has_column: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'sticky')",
                [],
                |row| row.get(0),
            ).map_err(|e| e.to_string())?;
            if !has_column {
                tx.execute_batch("ALTER TABLE sessions ADD COLUMN sticky INTEGER NOT NULL DEFAULT 0;")
                    .map_err(|e| e.to_string())?;
            }
            tx.execute_batch("PRAGMA user_version = 26;").map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(Self(std::sync::Arc::new(Mutex::new(conn))))
    }

    pub(crate) fn connection(&self) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
        self.0
            .lock()
            .map_err(|_| "database lock poisoned".to_string())
    }


    pub fn create_session(&self, state: &str) -> Result<i64, String> {
        let conn = self.connection()?;
        conn.execute("INSERT INTO sessions (state) VALUES (?1)", [state])
            .map_err(|e| e.to_string())?;
        Ok(conn.last_insert_rowid())
    }

    pub fn create_task(&self, session_id: i64, title: &str, state: &str) -> Result<i64, String> {
        let conn = self.connection()?;
        conn.execute(
            "INSERT INTO tasks (session_id, title, state) VALUES (?1, ?2, ?3)",
            params![session_id, title, state],
        )
        .map_err(|e| e.to_string())?;
        Ok(conn.last_insert_rowid())
    }

    pub fn add_dependency(
        &self,
        session_id: i64,
        task_id: i64,
        depends_on_id: i64,
    ) -> Result<(), String> {
        let mut conn = self.connection()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let cyclic: bool = tx.query_row(
            "WITH RECURSIVE ancestors(id) AS (SELECT ?1 UNION SELECT d.depends_on_id FROM task_dependencies d JOIN ancestors a ON d.task_id = a.id) SELECT EXISTS(SELECT 1 FROM ancestors WHERE id = ?2)",
            params![depends_on_id, task_id], |row| row.get(0),
        ).map_err(|e| e.to_string())?;
        if cyclic {
            return Err("dependency would create a cycle".into());
        }
        tx.execute("INSERT INTO task_dependencies (session_id, task_id, depends_on_id) VALUES (?1, ?2, ?3)", params![session_id, task_id, depends_on_id]).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn append_event(
        &self,
        session_id: i64,
        task_id: Option<i64>,
        kind: &str,
        mut payload: Value,
    ) -> Result<i64, String> {
        redact_value(&mut payload);
        let payload = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
        let kind = redact_text(kind);
        let conn = self.connection()?;
        conn.execute(
            "INSERT INTO events (session_id, task_id, kind, payload) VALUES (?1, ?2, ?3, ?4)",
            params![session_id, task_id, kind, payload],
        )
        .map_err(|e| e.to_string())?;
        Ok(conn.last_insert_rowid())
    }

    pub fn events(&self, session_id: i64, after_id: i64, limit: u32) -> Result<Vec<Event>, String> {
        let conn = self.connection()?;
        let mut stmt = conn.prepare("SELECT id, session_id, task_id, kind, payload, created_at FROM events WHERE session_id = ?1 AND id > ?2 ORDER BY id LIMIT ?3").map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![session_id, after_id, limit], |row| {
                let payload: String = row.get(4)?;
                Ok(Event {
                    id: row.get(0)?,
                    session_id: row.get(1)?,
                    task_id: row.get(2)?,
                    kind: row.get(3)?,
                    payload: serde_json::from_str(&payload).map_err(|e| {
                        rusqlite::Error::FromSqlConversionFailure(
                            4,
                            rusqlite::types::Type::Text,
                            Box::new(e),
                        )
                    })?,
                    created_at: row.get(5)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn set_capability(&self, key: &str, value: &Value) -> Result<(), String> {
        let value = serde_json::to_string(value).map_err(|e| e.to_string())?;
        self.connection()?.execute("INSERT INTO capability_cache (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params![key, value]).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn capability(&self, key: &str) -> Result<Option<Value>, String> {
        let conn = self.connection()?;
        let value: Option<String> = conn
            .query_row(
                "SELECT value FROM capability_cache WHERE key = ?1",
                [key],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        value
            .map(|v| serde_json::from_str(&v).map_err(|e| e.to_string()))
            .transpose()
    }
    pub fn setting_get_with_key(&self, key: &str) -> Result<Option<Value>, String> {
        let conn = self.connection()?;
        let raw: Option<String> = conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| row.get(0)).optional().map_err(|e| e.to_string())?;
        raw.map(|v| serde_json::from_str(&v).map_err(|e| e.to_string())).transpose()
    }
}


/// `key=value` / `key: value` credentials. The key must start at a word boundary that is not
/// Matches `key=value` / `key: value` pairs for sensitive keys on a single line.
/// Leading non-identifier boundaries keep paths (`portal/password.rs`) intact,
/// `[^\S\r\n]*` prevents an empty `KEY=` from swallowing the next line, and bare values
/// stop at a backtick so Markdown code spans in agent prose survive.
const KEY_VALUE_PATTERN: &str = r#"(?i)(?P<lead>^|[^a-z0-9_./-])(?P<key>[a-z0-9_.-]*(?:api[_-]?key|auth[_-]?key|auth[_-]?code|access[_-]?token|refresh[_-]?token|token|password|passwd|pwd|secret|credential|authorization|cookie|set-cookie|bearer|signature)[a-z0-9_.-]*)(?P<sep>"?[^\S\r\n]*[:=][^\S\r\n]*)(?P<value>"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;&`]+)"#;

fn is_placeholder_value(raw: &str) -> bool {
    let inner = raw
        .strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
        .or_else(|| raw.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')))
        .unwrap_or(raw)
        .trim();
    if inner.is_empty() {
        return true;
    }
    if (inner.starts_with('<') && inner.ends_with('>'))
        || (inner.starts_with("${") && inner.ends_with('}'))
        || (inner.starts_with("{{") && inner.ends_with("}}"))
    {
        return true;
    }
    let lower = inner.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "null"
            | "none"
            | "nil"
            | "undefined"
            | "true"
            | "false"
            | "changeme"
            | "change_me"
            | "change-me"
            | "replaceme"
            | "replace_me"
            | "replace-me"
            | "placeholder"
            | "example"
            | "sample"
            | "dummy"
            | "fake"
            | "test"
            | "todo"
            | "tbd"
    ) || lower.starts_with("your_")
        || lower.starts_with("your-")
    {
        return true;
    }
    let mut chars = inner.chars();
    if let Some(first) = chars.next() {
        if matches!(first, '.' | '*' | 'x' | 'X' | '-' | '_')
            && inner.len() >= 3
            && chars.all(|c| c == first)
        {
            return true;
        }
    }
    false
}

/// Keeps matches that only mention a credential word or non-secret example values:
/// placeholders (`password = NULL`, `SECRET=""`, `SECRET=changeme`, `SECRET=<value>`),
/// usage counters (`token_count: 12`) and `file.ext:line` references (`password.rs:52`).
/// When redacting, preserves `{lead}{key}{sep}` and replaces only the value.
/// @adr ADR-0092.D1
/// @adr ADR-0092.D2
fn redact_key_value(caps: &regex::Captures) -> String {
    static FILE_KEY: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)\.[a-z][a-z0-9]{0,5}$").expect("valid file key pattern"));
    let lead = &caps["lead"];
    let raw_key = &caps["key"];
    let key = raw_key.to_ascii_lowercase();
    let sep = &caps["sep"];
    let value = &caps["value"];
    let placeholder = is_placeholder_value(value);
    let counter = key.ends_with("count") || key.ends_with("tokens");
    let file_line = FILE_KEY.is_match(&key)
        && sep.trim() == ":"
        && sep.len() == 1
        && value.starts_with(|c: char| c.is_ascii_digit());
    if placeholder || counter || file_line {
        caps[0].to_owned()
    } else {
        format!("{lead}{raw_key}{sep}[REDACTED]")
    }
}

pub(crate) fn redact_text(text: &str) -> String {
    static PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
        [
        r"(?is)-----BEGIN [^\-\r\n]*PRIVATE KEY-----.*?-----END [^\-\r\n]*PRIVATE KEY-----",
        r"(?i)\bbearer[^\S\r\n]+[^\s,;]+",
        r"(?i)\bbasic[^\S\r\n]+[A-Za-z0-9+/=_-]{12,}",
        r"(?i)\b(?:authorization|cookie|set-cookie)\s*:\s*[^\r\n]+",
r"(?i)(https?://)[^/@:\s]+:[^/@\s]+@([^/\s?#]+)",
        r"(?i)([?&])(?:key|sig|signature|token|access_token|refresh_token|api[_-]?key|password|secret|credential)=([^&#\s]+)",
        r#"(?i)(?:--[a-z0-9_.-]*(?:password|token|secret|key|credential)[a-z0-9_.-]*)(?:\s+|=)(?:"[^"]*"|'[^']*'|[^\s,;&]+)"#,
        KEY_VALUE_PATTERN,
        r"\b(?:gh[a-z]_[A-Za-z0-9_]{3,}|github_pat_[A-Za-z0-9_]{8,}|sk-[A-Za-z0-9_-]{8,}|xox[a-z]-[A-Za-z0-9-]{8,}|AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{8,})\b",
        r"\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?\b",
    ].iter().map(|pattern| Regex::new(pattern).expect("valid redaction pattern")).collect()
    });
    PATTERNS.iter().fold(text.to_owned(), |text, pattern| {
        pattern
            .replace_all(&text, |caps: &regex::Captures| {
                if pattern.as_str() == KEY_VALUE_PATTERN {
                    redact_key_value(caps)
                } else if pattern.as_str().contains("https?://") {
                    format!("{}[REDACTED]@{}", &caps[1], &caps[2])
                } else if let Some(prefix) = caps.get(1) {
                    format!("{}[REDACTED]", prefix.as_str())
                } else {
                    "[REDACTED]".to_owned()
                }
            })
            .into_owned()
    })
}

/// Masks secrets, OS usernames/home directories, and bounds length for diagnostic log lines.
/// @adr ADR-0005.D1
pub(crate) fn sanitize_log_text(text: &str) -> String {
    static PATH_PATTERNS: LazyLock<Vec<(Regex, &'static str)>> = LazyLock::new(|| {
        [
            (r"(/Users/)[^/\s]+", "${1}[USER]"),
            (r"(/home/)[^/\s]+", "${1}[USER]"),
            (r"(?i)([A-Z]:\\Users\\)[^\\\s]+", "${1}[USER]"),
        ]
        .into_iter()
        .map(|(pattern, replacement)| {
            (Regex::new(pattern).expect("valid path redaction pattern"), replacement)
        })
        .collect()
    });

    let mut sanitized = redact_text(text);
    for env_key in ["HOME", "USERPROFILE"] {
        if let Ok(home) = std::env::var(env_key) {
            if !home.is_empty() {
                sanitized = sanitized.replace(&home, "~");
            }
        }
    }
    for (pattern, replacement) in PATH_PATTERNS.iter() {
        sanitized = pattern.replace_all(&sanitized, *replacement).into_owned();
    }
    const MAX_LOG_LEN: usize = 1024;
    if sanitized.chars().count() > MAX_LOG_LEN {
        let truncated: String = sanitized.chars().take(MAX_LOG_LEN).collect();
        format!("{truncated}...")
    } else {
        sanitized
    }
}

pub(crate) fn redact_value(value: &mut Value) {
    match value {
        Value::Object(fields) => {
            for (key, value) in fields {
                let normalized = key.to_ascii_lowercase().replace(['-', '_'], "");
                let usage_counter = normalized == "tokens"
                    || normalized.ends_with("tokens")
                    || normalized == "tokencount"
                    || normalized.ends_with("tokencount");
                if !usage_counter
                    && [
                        "token",
                        "secret",
                        "password",
                        "passwd",
                        "pwd",
                        "apikey",
                        "privatekey",
                        "authorization",
                        "auth",
                        "cookie",
                        "setcookie",
                        "credential",
                        "session",
                        "bearer",
                        "signature",
                    ]
                    .iter()
                    .any(|term| normalized.contains(term))
                {
                    *value = Value::String("[REDACTED]".into());
                } else {
                    redact_value(value);
                }
            }
        }
        Value::Array(values) => values.iter_mut().for_each(redact_value),
        Value::String(text) => *text = redact_text(text),
        _ => {}
    }
}

#[tauri::command]
pub fn db_create_task(
    store: State<'_, Store>,
    session_id: i64,
    title: String,
    state: String,
) -> Result<i64, String> {
    store.create_task(session_id, &title, &state)
}
#[tauri::command]
pub fn db_add_dependency(
    store: State<'_, Store>,
    session_id: i64,
    task_id: i64,
    depends_on_id: i64,
) -> Result<(), String> {
    store.add_dependency(session_id, task_id, depends_on_id)
}
#[tauri::command]
pub fn db_append_event(
    store: State<'_, Store>,
    session_id: i64,
    task_id: Option<i64>,
    kind: String,
    payload: Value,
) -> Result<i64, String> {
    append_frontend_event(store.inner(), session_id, task_id, &kind, payload)
}

fn append_frontend_event(store: &Store, session_id: i64, task_id: Option<i64>, kind: &str, payload: Value) -> Result<i64, String> {
    if kind == "session_usage" { return Err("session_usage is reserved for usage recording".into()); }
    store.append_event(session_id, task_id, kind, payload)
}
#[tauri::command]
pub fn db_events(
    store: State<'_, Store>,
    session_id: i64,
    after_id: i64,
    limit: u32,
) -> Result<Vec<Event>, String> {
    store.events(session_id, after_id, limit)
}
#[tauri::command]
pub fn db_set_capability(store: State<'_, Store>, key: String, value: Value) -> Result<(), String> {
    store.set_capability(&key, &value)
}
#[tauri::command]
pub fn db_capability(store: State<'_, Store>, key: String) -> Result<Option<Value>, String> {
    store.capability(&key)
}

#[cfg(test)]
#[path = "db_test.rs"]
mod tests;
