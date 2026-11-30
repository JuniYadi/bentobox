use super::*;
use serde_json::{json, Value};

#[cfg(unix)]
fn temp_dir() -> PathBuf {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = std::env::temp_dir().join(format!("bentobox-custom-harness-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[cfg(unix)]
fn script(dir: &Path, name: &str, body: &str, mode: u32) -> PathBuf {
    use std::os::unix::fs::PermissionsExt;
    let path = dir.join(name);
    std::fs::write(&path, body).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode)).unwrap();
    path
}

fn custom(command: &Path, args: &[&str]) -> Value {
    Value::String(json!([{ "id": "custom-test", "name": "Test ACP", "command": command, "args": args }]).to_string())
}

#[cfg(unix)]
#[test]
fn custom_harness_is_saved_verified_detected_and_builds_literal_launch_arguments() { // [ADR-0030.D3]
    let dir = temp_dir();
    let tool = script(&dir, "tool", "#!/bin/sh\nprintf 'tool 1.2.3\\n'\n", 0o755);
    let store = Store::open(":memory:").unwrap();
    store.setting_set("harness.custom", &custom(&tool, &["-c", "literal argument"])).unwrap();
    let detected = detect_custom(&store, OsStr::new("")).unwrap();
    assert_eq!(detected.len(), 1);
    assert_eq!(detected[0].capabilities.harness_id, "custom-test");
    assert_eq!(detected[0].capabilities.binary_version.as_deref(), Some("tool 1.2.3"));
    let spec = custom_launch_for(&store, "custom-test", OsStr::new("")).unwrap().unwrap();
    assert_eq!(spec.program, tool);
    assert_eq!(spec.args, vec!["-c", "literal argument"]);
    let _ = std::fs::remove_dir_all(dir);
}

#[cfg(unix)]
#[test]
fn custom_harness_save_rejects_unverifiable_commands_and_stores_nothing() { // [ADR-0030.D3]
    let dir = temp_dir();
    let failing = script(&dir, "failing", "#!/bin/sh\nexit 3\n", 0o755);
    let plain_file = script(&dir, "plain", "#!/bin/sh\nprintf 'v1\\n'\n", 0o644);
    let store = Store::open(":memory:").unwrap();
    let candidates = [dir.join("missing"), failing, plain_file, dir.clone(), PathBuf::from("sh"), PathBuf::from("./tool")];
    for command in candidates {
        assert!(store.setting_set("harness.custom", &custom(&command, &[])).is_err(), "{} must be rejected", command.display());
    }
    assert_eq!(store.setting_value("harness.custom").unwrap(), None);
    assert!(store.verified_custom_harnesses().unwrap().is_empty());
    let _ = std::fs::remove_dir_all(dir);
}

#[cfg(unix)]
#[test]
fn detection_never_executes_a_stored_command_that_was_not_verified_at_save() { // [ADR-0030.D3]
    let dir = temp_dir();
    let marker = dir.join("ran");
    let probe = script(&dir, "probe", &format!("#!/bin/sh\ntouch '{}'\nprintf 'v1\\n'\n", marker.display()), 0o755);
    let store = Store::open(":memory:").unwrap();
    // A value that reached the table without going through the save path, as a bypass or an older release would leave it.
    let injected = custom(&probe, &[]);
    store.connection().unwrap().execute("INSERT INTO settings (key,value_type,value) VALUES ('harness.custom','string',?1)", [serde_json::to_string(&injected).unwrap()]).unwrap();
    assert!(detect_custom(&store, OsStr::new("")).unwrap().is_empty());
    assert!(custom_launch_for(&store, "custom-test", OsStr::new("")).unwrap().is_none());
    assert!(!marker.exists(), "an unverified command was executed");

    // Saving verifies it once, which runs the probe; after that detection may use it.
    store.setting_set("harness.custom", &injected).unwrap();
    assert!(marker.exists());
    assert_eq!(detect_custom(&store, OsStr::new("")).unwrap().len(), 1);
    let _ = std::fs::remove_dir_all(dir);
}

#[cfg(unix)]
#[test]
fn a_stored_command_that_differs_from_the_verified_one_is_not_launched() { // [ADR-0030.D3]
    let dir = temp_dir();
    let verified = script(&dir, "verified", "#!/bin/sh\nprintf 'v1\\n'\n", 0o755);
    let swapped = script(&dir, "swapped", "#!/bin/sh\nprintf 'v2\\n'\n", 0o755);
    let store = Store::open(":memory:").unwrap();
    store.setting_set("harness.custom", &custom(&verified, &[])).unwrap();
    store.connection().unwrap().execute("UPDATE settings SET value = ?1 WHERE key = 'harness.custom'", [serde_json::to_string(&custom(&swapped, &[])).unwrap()]).unwrap();
    assert!(detect_custom(&store, OsStr::new("")).unwrap().is_empty());
    assert!(custom_launch_for(&store, "custom-test", OsStr::new("")).unwrap().is_none());
    let _ = std::fs::remove_dir_all(dir);
}

#[cfg(unix)]
#[test]
fn removing_a_custom_harness_does_not_reverify_the_remaining_ones() { // [ADR-0030.D3]
    let dir = temp_dir();
    let kept = script(&dir, "kept", "#!/bin/sh\nprintf 'v1\\n'\n", 0o755);
    let store = Store::open(":memory:").unwrap();
    store.setting_set("harness.custom", &custom(&kept, &[])).unwrap();
    std::fs::remove_file(&kept).unwrap();
    // The kept entry is unchanged, so saving the same list is not blocked by its executable having gone away.
    store.setting_set("harness.custom", &custom(&kept, &[])).unwrap();
    store.setting_set("harness.custom", &Value::String("[]".into())).unwrap();
    assert!(store.verified_custom_harnesses().unwrap().is_empty());
    let _ = std::fs::remove_dir_all(dir);
}
