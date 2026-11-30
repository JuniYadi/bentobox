use super::*;

#[test]
fn harness_enablement_defaults_to_enabled_and_persists() { // [ADR-0030.D3]
    let store = Store::open(":memory:").unwrap();
    assert!(store.harness_enabled("claude").unwrap());
    store.setting_set_with(REGISTRY, "harness.claude.enabled", &Value::Bool(false)).unwrap();
    assert!(!store.harness_enabled("claude").unwrap());
    assert!(store.harness_enabled("codex").unwrap());
    assert!(store.setting_set_with(REGISTRY, "harness.claude.enabled", &Value::String("false".into())).is_err());
}

#[test]
fn custom_harness_changes_invalidate_its_cached_catalog() { // [ADR-0030.D3]
    let store = Store::open(":memory:").unwrap();
    let item = serde_json::json!([{ "id": "custom-tool", "name": "Tool", "command": "/bin/echo", "args": [] }]).to_string();
    store.setting_set_with(REGISTRY, "harness.custom", &Value::String(item)).unwrap();
    store.set_capability("acp_models_v2:custom-tool:1", &serde_json::json!({"models": []})).unwrap();
    store.setting_set_with(REGISTRY, "harness.custom", &Value::String("[]".into())).unwrap();
    assert!(store.capability("acp_models_v2:custom-tool:1").unwrap().is_none());
    assert_eq!(store.capability("acp_models_generation:custom-tool").unwrap(), Some(serde_json::json!(2)));
}

#[test]
fn per_model_effort_overrides_validate_and_persist() { // [ADR-0030.D3]
    let store = Store::open(":memory:").unwrap();
    let valid = Value::String(r#"{"claude":{"model-a":"high","model-b":"low"}}"#.into());
    store.setting_set_with(REGISTRY, "harness.model_efforts", &valid).unwrap();
    assert_eq!(store.setting_value("harness.model_efforts").unwrap(), Some(valid));
    for invalid in [r#"{"claude":{"model-a":"invalid"}}"#, r#"{"claude":{"":"high"}}"#, r#"{"claude":{"__proto__":"high"}}"#, r#"[]"#] {
        assert!(store.setting_set_with(REGISTRY, "harness.model_efforts", &Value::String(invalid.into())).is_err());
    }
}
