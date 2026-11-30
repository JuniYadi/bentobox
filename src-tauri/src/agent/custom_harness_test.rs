use super::*;

#[cfg(unix)]
#[test]
fn custom_harness_is_detected_and_builds_literal_launch_arguments() { // [ADR-0030.D3]
    let store = Store::open(":memory:").unwrap();
    let json = serde_json::json!([{ "id": "custom-test", "name": "Test ACP", "command": "/bin/sh", "args": ["-c", "literal argument"] }]).to_string();
    store.connection().unwrap().execute("INSERT INTO settings (key,value_type,value) VALUES ('harness.custom','string',?1)", [serde_json::to_string(&json).unwrap()]).unwrap();
    let detected = detect_custom(&store, OsStr::new("")).unwrap();
    assert_eq!(detected.len(), 1);
    assert_eq!(detected[0].capabilities.harness_id, "custom-test");
    let spec = custom_launch_for(&store, "custom-test", OsStr::new("")).unwrap().unwrap();
    assert_eq!(spec.program, PathBuf::from("/bin/sh"));
    assert_eq!(spec.args, vec!["-c", "literal argument"]);
}
