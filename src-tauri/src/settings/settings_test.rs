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
fn activity_setting_validates_boolean() {
    let store = Store::open(":memory:").unwrap();
    let key = "chat.show_activity";
    assert_eq!(store.setting_get_with(REGISTRY, key).unwrap(), None);
    store.setting_set_with(REGISTRY, key, &json!(true)).unwrap();
    assert_eq!(store.setting_get_with(REGISTRY, key).unwrap(), Some(json!(true)));
    store.setting_set_with(REGISTRY, key, &json!(false)).unwrap();
    assert_eq!(store.setting_get_with(REGISTRY, key).unwrap(), Some(json!(false)));
    assert!(store.setting_set_with(REGISTRY, key, &json!("invalid")).is_err());
    assert!(store.setting_set_with(REGISTRY, "general.show_activity", &json!(true)).is_err(), "the duplicate key is no longer registered");
}

#[test]
fn project_settings_roundtrip() { // [ADR-0038.D3]
    let store = Store::open(":memory:").unwrap();
    store.connection().unwrap().execute("INSERT INTO projects (id, name, root_path) VALUES (1, 'p1', '/p1')", []).unwrap();
    store.connection().unwrap().execute("INSERT INTO teams (id, name, role) VALUES ('Core', 'Core', 'orchestrator')", []).unwrap();
    assert!(store.project_settings_get(1).unwrap().is_none());
    store.project_settings_set(1, &ProjectSettings::default()).unwrap();
    assert!(!store.project_settings_get(1).unwrap().unwrap().worktree);

    let update = ProjectSettings {
        harness: Some("omp".to_string()),
        model: Some("sonnet".to_string()),
        effort: Some("high".to_string()),
        team: Some("Core".to_string()),
        worktree: true,
    };
    store.project_settings_set(1, &update).unwrap();

    let saved = store.project_settings_get(1).unwrap().unwrap();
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
fn project_settings_rejects_unknown_team() { // [ADR-0038.D3]
    let store = Store::open(":memory:").unwrap();
    store.connection().unwrap().execute("INSERT INTO projects (id, name, root_path) VALUES (1, 'p1', '/p1')", []).unwrap();
    let settings = ProjectSettings { team: Some("nonexistent".into()), ..Default::default() };
    assert!(store.project_settings_set(1, &settings).unwrap_err().contains("unknown team"));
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

#[test]
fn github_repository_preference_rejects_malformed_values() { // [ADR-0030.D4]
    let store = Store::open(":memory:").unwrap();
    for value in ["", "owner/repository", "some-org/repo_name.v2"] {
        store.setting_set_with(REGISTRY, "github.default_repository", &json!(value)).unwrap();
        assert_eq!(store.setting_value("github.default_repository").unwrap(), Some(json!(value)));
    }
    for value in ["owner", "/repo", "owner/", "owner/repo/extra", "owner/repo --flag", "owner/\0repo", "-option/repo", "owner/.."] {
        assert!(store.setting_set_with(REGISTRY, "github.default_repository", &json!(value)).is_err());
    }
}

fn default_bindings(modifier: &str) -> serde_json::Value {
    json!({
        "left": format!("{modifier}+KeyB"), "right": format!("{modifier}+Alt+KeyB"), "search": format!("{modifier}+KeyK"),
        "new-session": format!("{modifier}+KeyN"), "settings": format!("{modifier}+Comma"), "shortcuts": format!("{modifier}+Slash"),
    })
}

// [ADR-0030.D4] The frontend's default bindings for both platforms pass the real validator and read back unchanged.
#[test]
fn keyboard_bindings_accept_frontend_defaults_on_both_platforms() {
    for modifier in ["Meta", "Ctrl"] {
        let store = Store::open(":memory:").unwrap();
        let raw = json!(default_bindings(modifier).to_string());
        store.setting_set_with(REGISTRY, "keyboard.bindings", &raw).unwrap();
        assert_eq!(store.setting_value("keyboard.bindings").unwrap(), Some(raw));
    }
}

// [ADR-0030.D4] The validator's action list is the frontend's ShortcutAction union, so the two cannot drift apart.
#[test]
fn keyboard_binding_actions_match_the_frontend_union() {
    let source = include_str!("../../../src/components/layout/keyboard.ts");
    let line = source.lines().find(|line| line.contains("export type ShortcutAction =")).expect("ShortcutAction declaration");
    let mut frontend: Vec<&str> = line.split_once('=').unwrap().1.trim().trim_end_matches(';').split('|').map(|part| part.trim().trim_matches('"')).collect();
    let mut backend = SHORTCUT_ACTIONS.to_vec();
    frontend.sort_unstable();
    backend.sort_unstable();
    assert_eq!(frontend, backend);
}

// [ADR-0030.D4] A binding set missing any action, or naming an unknown one, is rejected.
#[test]
fn keyboard_bindings_reject_missing_and_unknown_actions() {
    let store = Store::open(":memory:").unwrap();
    for action in SHORTCUT_ACTIONS {
        let mut bindings = default_bindings("Ctrl");
        bindings.as_object_mut().unwrap().remove(action);
        assert!(store.setting_set_with(REGISTRY, "keyboard.bindings", &json!(bindings.to_string())).is_err(), "missing {action} must be rejected");
    }
    let mut extra = default_bindings("Ctrl");
    extra.as_object_mut().unwrap().insert("quit".into(), json!("Ctrl+KeyQ"));
    assert!(store.setting_set_with(REGISTRY, "keyboard.bindings", &json!(extra.to_string())).is_err());
    assert_eq!(store.setting_value("keyboard.bindings").unwrap(), None);
}

fn with_binding(action: &str, binding: &str) -> String {
    let mut bindings = default_bindings("Ctrl");
    bindings[action] = json!(binding);
    bindings.to_string()
}

// [ADR-0030.D4] Combinations the operating system keeps for itself are rejected on that platform.
#[test]
fn keyboard_bindings_reject_os_reserved_combinations() {
    let mac = ["Meta+KeyQ", "Meta+KeyW", "Meta+KeyH", "Meta+KeyM", "Meta+Tab", "Meta+Shift+KeyQ"];
    let other = ["Alt+F4", "Alt+Tab", "Ctrl+Alt+Delete", "Ctrl+Alt+Tab"];
    for binding in mac { assert!(!valid_keybindings(&with_binding("search", binding), true), "{binding} is reserved on macOS"); }
    for binding in other { assert!(!valid_keybindings(&with_binding("search", binding), false), "{binding} is reserved on Windows and Linux"); }
    // Each list is specific to its platform, so a binding that is free on the other one is kept.
    assert!(valid_keybindings(&with_binding("search", "Meta+KeyW"), false));
    assert!(valid_keybindings(&with_binding("search", "Ctrl+Alt+KeyM"), true));
    for binding in ["Meta+KeyJ", "Meta+Alt+KeyJ", "Ctrl+Alt+KeyJ"] { assert!(valid_keybindings(&with_binding("search", binding), true), "{binding} is free on macOS"); }
}

// [ADR-0030.D4] The reserved check runs in the real save path for the host platform.
#[test]
fn keyboard_bindings_save_rejects_the_host_reserved_combination() {
    let store = Store::open(":memory:").unwrap();
    let reserved = if cfg!(target_os = "macos") { "Meta+KeyQ" } else { "Alt+F4" };
    assert!(store.setting_set_with(REGISTRY, "keyboard.bindings", &json!(with_binding("search", reserved))).is_err());
    assert_eq!(store.setting_value("keyboard.bindings").unwrap(), None);
    store.setting_set_with(REGISTRY, "keyboard.bindings", &json!(with_binding("search", "Ctrl+Alt+KeyJ"))).unwrap();
}

// [ADR-0030.D4] A binding must carry Meta, Ctrl or Alt; Shift alone and malformed strings are rejected.
#[test]
fn keyboard_bindings_require_a_modifier_and_a_well_formed_code() {
    let store = Store::open(":memory:").unwrap();
    for binding in ["KeyJ", "Shift+KeyJ", "Tab", "Ctrl", "Ctrl+", "+KeyJ", "Ctrl+Ctrl+KeyJ", "Hyper+KeyJ", "Ctrl+Shift", "Ctrl++KeyJ"] {
        assert!(store.setting_set_with(REGISTRY, "keyboard.bindings", &json!(with_binding("search", binding))).is_err(), "{binding} must be rejected");
    }
    for binding in ["Ctrl+KeyJ", "Alt+KeyJ", "Meta+KeyJ", "Ctrl+Shift+KeyJ"] {
        assert!(valid_keybindings(&with_binding("search", binding), false), "{binding} must be accepted");
    }
}

// [ADR-0030.D3] Launch at login lives in the operating system, so the settings store has no key for it.
#[test]
fn launch_at_login_is_not_a_stored_setting() {
    let store = Store::open(":memory:").unwrap();
    assert!(store.setting_set_with(REGISTRY, "general.launch_at_login", &json!(true)).is_err());
    assert!(store.setting_value("general.launch_at_login").is_err());
    assert!(!store.settings_get_all_with(REGISTRY).unwrap().contains_key("general.launch_at_login"));
}

// [ADR-0030.D3] The real save path rejects invalid editor commands without overwriting a valid value; empty unsets it.
#[cfg(unix)]
#[test]
fn editor_setting_validates_the_program_before_persisting() {
    let store = Store::open(":memory:").unwrap();
    let valid = json!("/bin/echo --wait 'literal argument'");
    store.setting_set("general.editor", &valid).unwrap();
    assert_eq!(store.setting_value("general.editor").unwrap(), Some(valid.clone()));
    for command in ["/definitely-missing-bentobox-editor", " ", "'' --wait", "\"unterminated", "nano", "/usr/bin/vim"] {
        assert!(store.setting_set("general.editor", &json!(command)).is_err(), "{command:?}");
        assert_eq!(store.setting_value("general.editor").unwrap(), Some(valid.clone()));
    }
    store.setting_set("general.editor", &json!("")).unwrap();
    assert_eq!(store.setting_value("general.editor").unwrap(), Some(json!("")));
    assert_eq!(REGISTRY.iter().filter(|def| def.key == "general.editor").count(), 1);
}

// [ADR-0030.D3] Obsolete activity preferences do not appear in the registry, even if an old database retains the row.
#[test]
fn obsolete_activity_setting_is_ignored() {
    let store = Store::open(":memory:").unwrap();
    store.connection().unwrap().execute("INSERT INTO settings (key, value_type, value) VALUES ('general.show_activity', 'boolean', 'true')", []).unwrap();
    assert!(!store.settings_get_all_with(REGISTRY).unwrap().contains_key("general.show_activity"));
    assert!(store.setting_set("general.show_activity", &json!(false)).is_err());
}
