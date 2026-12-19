use super::*;
use serde_json::json;

// [ADR-0005.D1] Migrations are repeatable and preserve existing data.
#[test]
fn migrations_are_idempotent() {
    let path = std::env::temp_dir().join(format!(
        "bentobox-db-test-{}-{:?}.sqlite",
        std::process::id(),
        std::thread::current().id()
    ));
    let store = Store::open(&path).unwrap();
    let session = store.create_session("active").unwrap();
    drop(store);
    let reopened = Store::open(&path).unwrap();
    let conn = reopened.connection().unwrap();
    assert_eq!(
        conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
            .unwrap(),
        LATEST_SCHEMA_VERSION
    );
    assert_eq!(
        conn.query_row("SELECT state FROM sessions WHERE id = ?1", [session], |r| r
            .get::<_, String>(0))
            .unwrap(),
        "active"
    );
    drop(conn);
    drop(reopened);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn adoption_session_incarnation_survives_migration_and_changes_on_id_reuse() { // [ADR-0038.D6]
    let unique = uuid::Uuid::new_v4();
    let path = std::env::temp_dir().join(format!("bentobox-incarnation-{unique}.sqlite"));
    let conn = Connection::open(&path).unwrap();
    conn.execute_batch("CREATE TABLE sessions (id INTEGER PRIMARY KEY, state TEXT NOT NULL); CREATE TABLE worktree_claims (session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, revision INTEGER NOT NULL, task_id TEXT NOT NULL, claim TEXT NOT NULL, established INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(session_id, revision, task_id)); INSERT INTO sessions VALUES (7, 'old'), (8, 'old'); INSERT INTO worktree_claims VALUES (7, 1, 'legacy', '11111111-1111-4111-8111-111111111111', 1); PRAGMA user_version = 13;").unwrap();
    drop(conn);
    let store = Store::open(&path).unwrap();
    let old = store.session_incarnation(7).unwrap();
    assert_ne!(old, store.session_incarnation(8).unwrap());
    assert!(!store.worktree_claim_established(7, 1, "legacy").unwrap());
    let preserved: (String, String) = store.connection().unwrap().query_row("SELECT incarnation, claim FROM worktree_claims WHERE session_id = 7 AND task_id = 'legacy'", [], |row| Ok((row.get(0)?, row.get(1)?))).unwrap();
    assert_eq!(preserved, ("legacy-v14:7".into(), "11111111-1111-4111-8111-111111111111".into()));
    assert_eq!(store.quarantined_worktree_claims(7, "legacy").unwrap(), vec![(1, "11111111-1111-4111-8111-111111111111".into(), true)]);
    assert_eq!(old.len(), 32);
    assert!(store.connection().unwrap().execute("UPDATE sessions SET incarnation = 'changed' WHERE id = 7", []).is_err());
    drop(store);
    let store = Store::open(&path).unwrap();
    assert_eq!(store.session_incarnation(7).unwrap(), old);
    {
        let conn = store.connection().unwrap();
        conn.execute("DELETE FROM sessions WHERE id = 7", []).unwrap();
        conn.execute("INSERT INTO sessions (id, state) VALUES (7, 'new')", []).unwrap();
    }
    assert_ne!(store.session_incarnation(7).unwrap(), old);
    drop(store);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn adoption_claims_are_incarnation_scoped_without_foreign_keys() { // [ADR-0038.D6]
    let store = Store::open(":memory:").unwrap();
    let id = store.create_session("old").unwrap();
    let old = store.session_incarnation(id).unwrap();
    let claim = uuid::Uuid::new_v4().to_string();
    {
        let conn = store.connection().unwrap();
        conn.execute("INSERT INTO worktree_claims (session_id, incarnation, revision, task_id, claim, established) VALUES (?1, ?2, 1, 'task', ?3, 1)", params![id, old, claim]).unwrap();
        conn.execute("INSERT INTO worktree_claims (session_id, incarnation, revision, task_id, claim, established) VALUES (?1, ?2, 2, 'task', ?3, 1)", params![id, old, claim]).unwrap();
        assert!(conn.execute("INSERT INTO worktree_claims (session_id, incarnation, revision, task_id, claim) VALUES (?1, ?2, 1, 'other', ?3)", params![id, old, claim]).is_err());
        conn.execute_batch("PRAGMA foreign_keys = OFF;").unwrap();
        conn.execute("DELETE FROM sessions WHERE id = ?1", [id]).unwrap();
        conn.execute("INSERT INTO sessions (id, state) VALUES (?1, 'new')", [id]).unwrap();
    }
    assert_ne!(store.session_incarnation(id).unwrap(), old);
    assert!(!store.worktree_claim_established(id, 1, "task").unwrap());
    {
        let conn = store.connection().unwrap();
        assert!(conn.execute("INSERT INTO worktree_claims (session_id, revision, task_id, claim) VALUES (?1, 1, 'task', ?2)", params![id, claim]).is_err());
    }
    crate::session::delete(&store, id).unwrap();
    let remaining: i64 = store.connection().unwrap().query_row("SELECT count(*) FROM worktree_claims WHERE session_id = ?1", [id], |row| row.get(0)).unwrap();
    assert_eq!(remaining, 0);
}

// [ADR-0005.D1] Existing version-1 databases upgrade without losing session data.
#[test]
fn version_one_database_upgrades_to_latest_schema() {
    let unique = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let root = std::env::temp_dir().join(format!("bentobox-db-upgrade-{}-{unique}", std::process::id()));
    std::fs::create_dir_all(&root).unwrap();
    let path = root.join("db.sqlite");
    let conn = Connection::open(&path).unwrap();
    conn.execute_batch("CREATE TABLE sessions (id INTEGER PRIMARY KEY, state TEXT NOT NULL); CREATE TABLE tasks (id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES sessions(id), title TEXT NOT NULL, state TEXT NOT NULL, UNIQUE(id, session_id)); CREATE TABLE task_dependencies (session_id INTEGER NOT NULL, task_id INTEGER NOT NULL, depends_on_id INTEGER NOT NULL, PRIMARY KEY(task_id, depends_on_id), FOREIGN KEY(task_id, session_id) REFERENCES tasks(id, session_id), FOREIGN KEY(depends_on_id, session_id) REFERENCES tasks(id, session_id), CHECK(task_id != depends_on_id)); CREATE TABLE events (id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES sessions(id), task_id INTEGER, kind TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), FOREIGN KEY(task_id, session_id) REFERENCES tasks(id, session_id)); CREATE INDEX events_session_id_id ON events(session_id, id); CREATE TABLE capability_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO sessions (id, state) VALUES (7, 'active'); PRAGMA user_version = 1;").unwrap();
    drop(conn);
    let store = Store::open(&path).unwrap();
    let conn = store.connection().unwrap();
    assert_eq!(conn.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0)).unwrap(), LATEST_SCHEMA_VERSION);
    assert_eq!(conn.query_row("SELECT state FROM sessions WHERE id = 7", [], |row| row.get::<_, String>(0)).unwrap(), "active");
    assert!(conn.query_row("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_plans'", [], |_| Ok(())).is_ok());
    for table in ["plan_tasks", "plan_task_dependencies"] {
        assert!(conn.query_row("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1", [table], |_| Ok(())).optional().unwrap().is_none());
    }
    drop(conn);
    drop(store);
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0021.D2] Migration v7 preserves existing session rows and default model is null.
#[test]
fn version_six_database_upgrades_to_v7_preserving_rows() {
    let unique = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let root = std::env::temp_dir().join(format!("bentobox-db-v7-{}-{unique}", std::process::id()));
    std::fs::create_dir_all(&root).unwrap();
    let path = root.join("db.sqlite");
    {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(
            "CREATE TABLE sessions (id INTEGER PRIMARY KEY, state TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', workspace_path TEXT NOT NULL DEFAULT '', opt_in_worktree INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT '', project_id INTEGER, concise_replies INTEGER NOT NULL DEFAULT 0);
             CREATE TABLE tasks (id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES sessions(id), title TEXT NOT NULL, state TEXT NOT NULL, UNIQUE(id, session_id));
             CREATE TABLE task_dependencies (session_id INTEGER NOT NULL, task_id INTEGER NOT NULL, depends_on_id INTEGER NOT NULL, PRIMARY KEY(task_id, depends_on_id));
             CREATE TABLE events (id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES sessions(id), task_id INTEGER, kind TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
             CREATE TABLE capability_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE TABLE session_plans (session_id INTEGER PRIMARY KEY REFERENCES sessions(id), plan TEXT NOT NULL);
             CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT NOT NULL, root_path TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
             CREATE TABLE settings (key TEXT PRIMARY KEY, value_type TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
             CREATE TABLE session_title_state (session_id INTEGER PRIMARY KEY REFERENCES sessions(id), custom INTEGER NOT NULL DEFAULT 0);
             PRAGMA user_version = 6;
             INSERT INTO sessions (id, state, title, workspace_path, opt_in_worktree, created_at, concise_replies) VALUES (42, 'active', 'Existing', '/tmp', 0, '2026-01-01', 1);"
        ).unwrap();
    }
    {
        let store = Store::open(&path).unwrap();
        let conn = store.connection().unwrap();
        assert_eq!(conn.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0)).unwrap(), LATEST_SCHEMA_VERSION);
        let (title, concise, model): (String, bool, Option<String>) = conn.query_row(
            "SELECT title, concise_replies = 1, model FROM sessions WHERE id = 42",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        ).unwrap();
        assert_eq!(title, "Existing");
        assert!(concise);
        assert_eq!(model, None);
    }
    std::fs::remove_dir_all(root).unwrap();
}

fn create_v7_fixture(conn: &Connection) {
    conn.execute_batch("CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT NOT NULL, root_path TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
        CREATE TABLE sessions (id INTEGER PRIMARY KEY, state TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', workspace_path TEXT NOT NULL DEFAULT '', opt_in_worktree INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT '', project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL, concise_replies INTEGER NOT NULL DEFAULT 0, model TEXT);
        CREATE TABLE tasks (id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES sessions(id), title TEXT NOT NULL, state TEXT NOT NULL, UNIQUE(id, session_id));
        CREATE TABLE task_dependencies (session_id INTEGER NOT NULL, task_id INTEGER NOT NULL, depends_on_id INTEGER NOT NULL, PRIMARY KEY(task_id, depends_on_id), FOREIGN KEY(task_id, session_id) REFERENCES tasks(id, session_id), FOREIGN KEY(depends_on_id, session_id) REFERENCES tasks(id, session_id), CHECK(task_id != depends_on_id));
        CREATE TABLE events (id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES sessions(id), task_id INTEGER, kind TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), FOREIGN KEY(task_id, session_id) REFERENCES tasks(id, session_id));
        CREATE INDEX events_session_id_id ON events(session_id, id);
        CREATE TABLE capability_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE session_plans (session_id INTEGER PRIMARY KEY REFERENCES sessions(id), plan TEXT NOT NULL);
        CREATE TABLE settings (key TEXT PRIMARY KEY, value_type TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
        CREATE TABLE session_title_state (session_id INTEGER PRIMARY KEY REFERENCES sessions(id), custom INTEGER NOT NULL DEFAULT 0);
        PRAGMA user_version = 7;").unwrap();
}

// [ADR-0011.D1] Upgrading a v7 database preserves existing session data.
#[test]
fn version_seven_database_preserves_session() {
    let root = std::env::temp_dir().join(format!("bentobox-db-v8-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&root).unwrap();
    let path = root.join("db.sqlite");
    {
        let conn = Connection::open(&path).unwrap();
        create_v7_fixture(&conn);
        conn.execute_batch("INSERT INTO sessions (id, state, title, model) VALUES (42, 'active', 'Legacy title', 'existing-model'); INSERT INTO events (session_id, kind, payload) VALUES (42, 'user_message', '{\"text\":\"legacy message\"}');").unwrap();
    }
    {
        let store = Store::open(&path).unwrap();
        let conn = store.connection().unwrap();
        assert_eq!(conn.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0)).unwrap(), LATEST_SCHEMA_VERSION);
        let row: (String, String, Option<String>) = conn.query_row("SELECT state, model, team FROM sessions WHERE id = 42", [], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?))).unwrap();
        assert_eq!(row, ("active".into(), "existing-model".into(), None));
        assert_eq!(conn.query_row("SELECT count(*) FROM search_index WHERE search_index MATCH 'legacy'", [], |row| row.get::<_, i64>(0)).unwrap(), 2);
    }
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0022.D1] Migration v9 preserves sessions and creates effort and override storage.
#[test]
fn version_eight_database_upgrades_preserving_session() {
    let root = std::env::temp_dir().join(format!("bentobox-db-v9-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&root).unwrap();
    let path = root.join("db.sqlite");
    {
        let conn = Connection::open(&path).unwrap();
        create_v7_fixture(&conn);
        conn.execute_batch("CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, role TEXT NOT NULL CHECK(role IN ('orchestrator','sub_agents','review')), is_default INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
            CREATE UNIQUE INDEX teams_default_role ON teams(role) WHERE is_default = 1;
            CREATE TABLE team_steps (team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, position INTEGER NOT NULL, harness TEXT NOT NULL, model TEXT, effort TEXT CHECK(effort IN ('low','medium','high') OR effort IS NULL), PRIMARY KEY(team_id, position));
            ALTER TABLE sessions ADD COLUMN team TEXT;
            INSERT INTO sessions (id, state, title) VALUES (42, 'active', 'Legacy session');
            INSERT INTO events (session_id, kind, payload) VALUES (42, 'agent_message', '{\"text\":\"legacy event\"}');
            PRAGMA user_version = 8;").unwrap();
    }
    {
        let store = Store::open(&path).unwrap();
        let conn = store.connection().unwrap();
        assert_eq!(conn.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0)).unwrap(), LATEST_SCHEMA_VERSION);
        let row: (String, Option<String>) = conn.query_row("SELECT state, effort FROM sessions WHERE id = 42", [], |row| Ok((row.get(0)?, row.get(1)?))).unwrap();
        assert_eq!(row, ("active".into(), None));
        assert_eq!(conn.query_row("SELECT count(*) FROM search_index WHERE search_index MATCH 'legacy'", [], |row| row.get::<_, i64>(0)).unwrap(), 2);
        for table in ["favorite_models", "harness_paths"] {
            assert!(conn.query_row("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1", [table], |_| Ok(())).is_ok());
        }
    }
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0010.D1] Frontend event injection cannot forge authoritative usage records.
#[test]
fn frontend_cannot_append_reserved_session_usage() {
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    assert!(append_frontend_event(&store, session, None, "session_usage", json!({"input_tokens": 123})).is_err());
    assert!(store.events(session, 0, 10).unwrap().is_empty());
    assert!(append_frontend_event(&store, session, None, "tool", json!({})).is_ok());
    assert!(store.append_event(session, None, "session_usage", json!({"input_tokens": 123})).is_ok());
}

// [ADR-0005.D1] Tasks and event references stay in their session; dependency graphs are acyclic.
#[test]
fn graph_and_event_relationships() {
    let store = Store::open(":memory:").unwrap();
    let first = store.create_session("active").unwrap();
    let second = store.create_session("active").unwrap();
    let a = store.create_task(first, "a", "pending").unwrap();
    let b = store.create_task(first, "b", "pending").unwrap();
    let c = store.create_task(first, "c", "pending").unwrap();
    let other = store.create_task(second, "other", "pending").unwrap();
    store.add_dependency(first, a, b).unwrap();
    store.add_dependency(first, b, c).unwrap();
    assert!(store.add_dependency(first, c, a).is_err());
    assert!(store.add_dependency(first, a, a).is_err());
    assert!(store.add_dependency(first, a, b).is_err());
    assert!(store.add_dependency(first, a, other).is_err());
    assert!(
        store
            .append_event(first, Some(other), "tool", json!({}))
            .is_err()
    );
    assert!(store.create_task(-1, "orphan", "pending").is_err());
}

// [ADR-0005.D1] Neither structured nor recognizable textual credentials reach the event table.
#[test]
fn events_are_redacted_before_storage() {
    let store = Store::open(":memory:").unwrap();
    let session = store.create_session("active").unwrap();
    store.append_event(session, None, "tool", json!({"nested": [{"api_key": "key-secret-value"}, {"output": "Bearer bearer-secret password=hunter2 ghp_abcdefghijk"}], "message": "safe"})).unwrap();
    let conn = store.connection().unwrap();
    let raw: String = conn
        .query_row("SELECT payload FROM events", [], |r| r.get(0))
        .unwrap();
    for secret in [
        "key-secret-value",
        "bearer-secret",
        "hunter2",
        "ghp_abcdefghijk",
    ] {
        assert!(!raw.contains(secret), "leaked {secret}");
    }
    drop(conn);
    let events = store.events(session, 0, 10).unwrap();
    assert_eq!(events[0].payload["message"], "safe");
    assert_eq!(events[0].payload["nested"][0]["api_key"], "[REDACTED]");
    assert!(store.events(session, events[0].id, 10).unwrap().is_empty());
    store
        .set_capability("agent", &json!({"tools": true}))
        .unwrap();
    assert_eq!(
        store.capability("agent").unwrap(),
        Some(json!({"tools": true}))
    );
}

// [ADR-0005.D1] Deep event payloads are traversed once and sensitive values are removed.
#[test]
fn deeply_nested_payload_is_redacted_promptly() {
    let _ = redact_text("warm up patterns");
    let mut payload = json!({"password": "deep-secret"});
    for _ in 0..40 {
        payload = json!({"child": payload});
    }
    let start = std::time::Instant::now();
    redact_value(&mut payload);
    assert!(start.elapsed() < std::time::Duration::from_millis(100));
    assert!(!payload.to_string().contains("deep-secret"));
}

// [ADR-0005.D1] Textual credentials are removed from event payloads and kinds.
#[test]
fn text_redaction_covers_credentials_in_common_formats() {
    let cases = [
        ("GITHUB_TOKEN=ghx_abc", "ghx_abc"),
        ("DB_PASSWORD=hunter2", "hunter2"),
        ("AWS_SECRET_ACCESS_KEY=aws-secret-value", "aws-secret-value"),
        (r#"{"password": "hunter two"}"#, "hunter two"),
        (r#"{"api_key":"abcdef"}"#, "abcdef"),
        (r#"password="my pass word""#, "my pass word"),
        ("Authorization: Token abc123\nnext line", "abc123"),
        ("Cookie: session=abc123\nnext line", "abc123"),
        ("Set-Cookie: session=abc123; HttpOnly\nnext line", "abc123"),
        ("--password hunter2", "hunter2"),
        ("--token=x", "x"),
        ("https://user:pass123@host/path", "pass123"),
        (
            "https://host/path?key=abc&sig=zzz&access_token=secretvalue",
            "abc",
        ),
        (
            "https://host/path?key=abc&sig=zzz&access_token=secretvalue",
            "zzz",
        ),
        (
            "https://host/path?key=abc&sig=zzz&access_token=secretvalue",
            "secretvalue",
        ),
        ("ghx_abcd1234", "ghx_abcd1234"),
        ("github_pat_abcd1234", "github_pat_abcd1234"),
        ("sk-abcd1234", "sk-abcd1234"),
        ("xoxb-abcd1234", "xoxb-abcd1234"),
        ("AKIAABCDEFGHIJKLMNOP", "AKIAABCDEFGHIJKLMNOP"),
        ("AIzaabcd12345678", "AIzaabcd12345678"),
        (
            "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature",
            "eyJhbGciOiJIUzI1NiJ9",
        ),
    ];
    for (text, secret) in cases {
        let redacted = redact_text(text);
        assert!(!redacted.contains(secret), "leaked {secret} in {redacted}");
    }
    assert!(redact_text("https://user:pass123@host/path").contains("host/path"));
    assert!(redact_text("Authorization: Token abc123\nnext line").contains("next line"));
}

// [ADR-0005.D1] [ADR-0092.D1] [ADR-0092.D2] Ordinary prose, file paths, empty values and placeholders are kept intact while real secrets preserve their key name.
#[test]
fn text_redaction_keeps_prose_that_only_mentions_credential_words() {
    let untouched = [
        "lihat `src/http/handlers/portal/password.rs:52`, dan auth/password_reset.rs:71`). Semua akun",
        "Ricky punya `password = NULL` dan `provider = NULL`",
        "Auth: lihat dokumen",
        "author: Juni",
        "session_id: 42",
        "token.rs:10 handles refresh",
        "the `token_count: 12` field",
        "ZOOM_TOKEN_SECRET=\"\"",
        "ZOOM_TOKEN_SECRET=''",
        "ZOOM_TOKEN_SECRET=\nPORT=3000",
        "ZOOM_TOKEN_SECRET=<your_zoom_token_secret>",
        "ZOOM_TOKEN_SECRET=${ZOOM_TOKEN_SECRET}",
        "ZOOM_TOKEN_SECRET={{secret}}",
        "ZOOM_TOKEN_SECRET=changeme",
        "ZOOM_TOKEN_SECRET=your_secret_here",
        "ZOOM_TOKEN_SECRET=example",
        "ZOOM_TOKEN_SECRET=dummy",
        "ZOOM_TOKEN_SECRET=xxx",
        "use basic auth for this endpoint",
    ];
    for text in untouched {
        assert_eq!(redact_text(text), text, "prose was redacted");
    }
    let still_secret = [
        ("app.password=hunter2", "hunter2"),
        ("AUTH_KEY=abc123", "abc123"),
        ("password: hunter2", "hunter2"),
        ("`DB_PASSWORD=hunter2`", "hunter2"),
        (r#"{"password": 123456}"#, "123456"),
        ("Authorization: Basic dXNlcjpwYXNz", "dXNlcjpwYXNz"),
        ("Basic dXNlcjpwYXNzd29yZA==", "dXNlcjpwYXNzd29yZA=="),
    ];
    for (text, secret) in still_secret {
        let redacted = redact_text(text);
        assert!(!redacted.contains(secret), "leaked {secret} in {redacted}");
    }
    assert_eq!(redact_text("`DB_PASSWORD=hunter2`"), "`DB_PASSWORD=[REDACTED]`");
    assert_eq!(redact_text("ZOOM_TOKEN_SECRET=real-secret-99"), "ZOOM_TOKEN_SECRET=[REDACTED]");
}

// [ADR-0005.D1] Diagnostic log sanitization masks OS usernames and secrets while bounding length.
#[test]
fn sanitize_log_text_masks_usernames_secrets_and_bounds_length() {
    let mac = sanitize_log_text("running /Users/alice/projects/repo with token=ghp_1234567890abcdef");
    assert!(!mac.contains("alice"), "leaked mac username in {mac}");
    assert!(!mac.contains("ghp_1234567890abcdef"), "leaked token in {mac}");
    assert!(mac.contains("[USER]") || mac.contains("~"));
    assert!(mac.contains("[REDACTED]"));

    let win = sanitize_log_text(r"C:\Users\Bob\AppData\Local\gh.exe Bearer secret123");
    assert!(!win.contains("Bob"), "leaked windows username in {win}");
    assert!(!win.contains("secret123"), "leaked bearer token in {win}");

    let long = "a".repeat(2000);
    let bounded = sanitize_log_text(&long);
    assert!(bounded.len() <= 1027);
    assert!(bounded.ends_with("..."));
}

// [ADR-0005.D1] Secret keys are redacted without discarding usage counters.
#[test]
fn sensitive_keys_and_token_usage_counters_are_distinguished() {
    let mut payload = json!({
        "Cookie": "cookie-secret", "SET-COOKIE": "set-cookie-secret",
        "auth": "auth-secret", "passwd": "passwd-secret", "PWD": "pwd-secret",
        "session": "session-secret", "bearer": "bearer-secret",
        "signature": "signature-secret", "access_token": "token-secret",
        "max_tokens": 1, "input_tokens": 2, "output_tokens": 3,
        "total_tokens": 4, "cached_tokens": 5, "token_count": 6,
        "input_token_count": 7
    });
    redact_value(&mut payload);
    for key in [
        "Cookie",
        "SET-COOKIE",
        "auth",
        "passwd",
        "PWD",
        "session",
        "bearer",
        "signature",
        "access_token",
    ] {
        assert_eq!(payload[key], "[REDACTED]", "key {key}");
    }
    for (key, count) in [
        ("max_tokens", 1),
        ("input_tokens", 2),
        ("output_tokens", 3),
        ("total_tokens", 4),
        ("cached_tokens", 5),
        ("token_count", 6),
        ("input_token_count", 7),
    ] {
        assert_eq!(payload[key], count, "key {key}");
    }
}

// [ADR-0071.D1] Debug and release builds use different database files.
#[test]
fn dev_and_release_use_separate_files() {
    let dir = Path::new("/data");
    assert_eq!(resolve_db_path(dir, true, None), dir.join("bentobox-dev.sqlite"));
    assert_eq!(resolve_db_path(dir, false, None), dir.join("bentobox.sqlite"));
}

// [ADR-0071.D2] BENTOBOX_DB_PATH wins in any build; blank is ignored.
#[test]
fn env_override_wins_and_blank_is_ignored() {
    let dir = Path::new("/data");
    assert_eq!(resolve_db_path(dir, false, Some("/tmp/x.sqlite")), PathBuf::from("/tmp/x.sqlite"));
    assert_eq!(resolve_db_path(dir, true, Some("/tmp/x.sqlite")), PathBuf::from("/tmp/x.sqlite"));
    assert_eq!(resolve_db_path(dir, true, Some("  ")), dir.join("bentobox-dev.sqlite"));
}

// [ADR-0093.D1] LATEST_SCHEMA_VERSION must equal the highest `version < N` migration in Store::open,
// otherwise a migrated DB is rejected on the next launch.
#[test]
fn latest_schema_version_matches_highest_migration() {
    let src = include_str!("mod.rs");
    let highest = src
        .lines()
        .filter_map(|l| l.trim().strip_prefix("if version < "))
        .filter_map(|r| r.split(' ').next()?.parse::<i64>().ok())
        .max()
        .expect("migration blocks found");
    assert_eq!(LATEST_SCHEMA_VERSION, highest);
}
