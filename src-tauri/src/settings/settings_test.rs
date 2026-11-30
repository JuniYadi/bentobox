use super::*;
use serde_json::json;
use std::time::{SystemTime, UNIX_EPOCH};

static NEXT_TEMP: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

const TEST_REGISTRY: &[SettingDef] = &[
    SettingDef { key: "test.boolean", value_type: SettingType::Boolean },
    SettingDef { key: "test.string", value_type: SettingType::String },
];

fn temp() -> std::path::PathBuf {
    let root = std::env::temp_dir().join(format!("bentobox-settings-{}-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos(), NEXT_TEMP.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    std::fs::create_dir_all(&root).unwrap();
    root
}

// [ADR-0016.D5] Typed settings roundtrip and overwrite.
#[test]
fn roundtrip() {
    let store = Store::open(":memory:").unwrap();
    assert_eq!(store.setting_get_with(TEST_REGISTRY, "test.boolean").unwrap(), None);
    store.setting_set_with(TEST_REGISTRY, "test.boolean", &json!(true)).unwrap();
    store.setting_set_with(TEST_REGISTRY, "test.string", &json!("first")).unwrap();
    store.setting_set_with(TEST_REGISTRY, "test.string", &json!("second")).unwrap();
    let values = store.settings_get_all_with(TEST_REGISTRY).unwrap();
    assert_eq!(values.get("test.boolean"), Some(&json!(true)));
    assert_eq!(values.get("test.string"), Some(&json!("second")));
}

// [ADR-0016.D5] Unknown keys are rejected by both registries.
#[test]
fn rejects_unknown_key() {
    let store = Store::open(":memory:").unwrap();
    assert!(store.setting_get_with(TEST_REGISTRY, "unknown").is_err());
    assert!(store.setting_set_with(TEST_REGISTRY, "unknown", &json!(true)).is_err());
    assert!(store.setting_set_with(REGISTRY, "test.boolean", &json!(true)).is_err());
    assert!(store.settings_get_all_with(REGISTRY).unwrap().is_empty());
}

// [ADR-0016.D5] Wrong value types cannot be stored.
#[test]
fn rejects_wrong_type() {
    let store = Store::open(":memory:").unwrap();
    assert!(store.setting_set_with(TEST_REGISTRY, "test.boolean", &json!("true")).is_err());
    assert!(store.setting_set_with(TEST_REGISTRY, "test.string", &json!(false)).is_err());
    assert!(store.settings_get_all_with(TEST_REGISTRY).unwrap().is_empty());
}

// [ADR-0016.D5] Settings survive reopening the database.
#[test]
fn persists_after_reopen() {
    let root = temp();
    let path = root.join("db.sqlite");
    {
        let store = Store::open(&path).unwrap();
        store.setting_set_with(TEST_REGISTRY, "test.string", &json!("persisted")).unwrap();
    }
    {
        let store = Store::open(&path).unwrap();
        assert_eq!(store.setting_get_with(TEST_REGISTRY, "test.string").unwrap(), Some(json!("persisted")));
    }
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0016.D5] A version-three database migrates without losing existing data.
#[test]
fn migrates_v3() {
    let root = temp();
    let path = root.join("db.sqlite");
    {
        let store = Store::open(&path).unwrap();
        let conn = store.connection().unwrap();
        conn.execute_batch("CREATE TABLE sentinel (value TEXT NOT NULL); INSERT INTO sentinel VALUES ('kept'); DROP TABLE IF EXISTS project_settings; DROP TABLE harness_paths; DROP TABLE favorite_models; DROP TABLE team_steps; DROP TABLE teams; ALTER TABLE sessions DROP COLUMN harness; ALTER TABLE sessions DROP COLUMN effort; ALTER TABLE sessions DROP COLUMN team; ALTER TABLE sessions DROP COLUMN concise_replies; ALTER TABLE sessions DROP COLUMN model; DROP TRIGGER search_project_insert; DROP TRIGGER search_project_update; DROP TRIGGER search_project_delete; DROP TRIGGER search_session_insert; DROP TRIGGER search_session_update; DROP TRIGGER search_session_delete; DROP TRIGGER search_event_insert; DROP TRIGGER search_event_update; DROP TRIGGER search_event_delete; DROP TABLE search_index; DROP INDEX sessions_archived; DROP INDEX events_session_created_at; ALTER TABLE sessions DROP COLUMN archived; ALTER TABLE sessions DROP COLUMN archived_previous_state; DROP TABLE settings; PRAGMA user_version = 3;").unwrap();
    }
    {
        let store = Store::open(&path).unwrap();
        let conn = store.connection().unwrap();
        let version: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0)).unwrap();
        let sentinel: String = conn.query_row("SELECT value FROM sentinel", [], |row| row.get(0)).unwrap();
        assert_eq!(version, 12);
        assert_eq!(sentinel, "kept");
        drop(conn);
        store.setting_set_with(TEST_REGISTRY, "test.boolean", &json!(true)).unwrap();
        assert_eq!(store.setting_get_with(TEST_REGISTRY, "test.boolean").unwrap(), Some(json!(true)));
    }
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0012.D1] Routing preferences accept only their documented string values.
#[test]
fn routing_settings_validate_values() {
    let store = Store::open(":memory:").unwrap();
    for (key, values) in [("routing.default_effort", &["low", "medium", "high"][..]), ("routing.unavailable_action", &["ask", "fallback"][..])] {
        for value in values {
            store.setting_set_with(REGISTRY, key, &json!(value)).unwrap();
            assert_eq!(store.setting_get_with(REGISTRY, key).unwrap(), Some(json!(value)));
        }
        for invalid in [json!("invalid"), json!(""), json!(true), json!(null)] {
            assert!(store.setting_set_with(REGISTRY, key, &invalid).is_err());
        }
    }
}

#[test]
fn project_settings_roundtrip() { // [ADR-0038.D3]
    let store = Store::open(":memory:").unwrap();
    store.connection().unwrap().execute("INSERT INTO projects (id, name, root_path) VALUES (1, 'p1', '/p1')", []).unwrap();
    let initial = store.project_settings_get(1).unwrap();
    assert_eq!(initial.harness, None);
    assert_eq!(initial.worktree, false);

    let update = ProjectSettings {
        harness: Some("omp".to_string()),
        model: Some("sonnet".to_string()),
        effort: Some("high".to_string()),
        team: Some("Core".to_string()),
        worktree: true,
    };
    store.project_settings_set(1, &update).unwrap();

    let saved = store.project_settings_get(1).unwrap();
    assert_eq!(saved.harness.as_deref(), Some("omp"));
    assert_eq!(saved.model.as_deref(), Some("sonnet"));
    assert_eq!(saved.effort.as_deref(), Some("high"));
    assert_eq!(saved.team.as_deref(), Some("Core"));
    assert!(saved.worktree);
}

#[test]
fn project_settings_rejects_missing_project() { // [ADR-0038.D3]
    let store = Store::open(":memory:").unwrap();
    let update = ProjectSettings::default();
    let res = store.project_settings_set(999, &update);
    assert!(res.is_err());
    assert!(res.unwrap_err().contains("project not found"));
}

#[test]
fn project_settings_rejects_invalid_values() { // [ADR-0038.D3]
    let store = Store::open(":memory:").unwrap();
    store.connection().unwrap().execute("INSERT INTO projects (id, name, root_path) VALUES (1, 'p1', '/p1')", []).unwrap();

    // Invalid harness (display name instead of id)
    let bad_harness = ProjectSettings { harness: Some("Claude Code".into()), ..Default::default() };
    assert!(store.project_settings_set(1, &bad_harness).is_err());

    // Empty harness
    let empty_harness = ProjectSettings { harness: Some("  ".into()), ..Default::default() };
    assert!(store.project_settings_set(1, &empty_harness).is_err());

    // Empty model
    let empty_model = ProjectSettings { model: Some("".into()), ..Default::default() };
    assert!(store.project_settings_set(1, &empty_model).is_err());

    // Empty team
    let empty_team = ProjectSettings { team: Some("   ".into()), ..Default::default() };
    assert!(store.project_settings_set(1, &empty_team).is_err());
}

#[test]
fn general_editor_setting_registered() { // [ADR-0038.D2]
    let store = Store::open(":memory:").unwrap();
    store.setting_set_with(REGISTRY, "general.editor", &json!("code --wait")).unwrap();
    let val = store.setting_get_with(REGISTRY, "general.editor").unwrap().unwrap();
    assert_eq!(val.as_str().unwrap(), "code --wait");
}
