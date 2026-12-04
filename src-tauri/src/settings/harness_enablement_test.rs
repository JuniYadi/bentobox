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

// [ADR-0045.D4] agy has enablement, effort and concurrency keys like the other harnesses.
#[test]
fn agy_harness_settings_are_registered_and_validated() {
    let store = Store::open(":memory:").unwrap();
    assert!(store.harness_enabled("agy").unwrap());
    store.setting_set_with(REGISTRY, "harness.agy.enabled", &Value::Bool(false)).unwrap();
    assert!(!store.harness_enabled("agy").unwrap());
    store.setting_set_with(REGISTRY, "harness.agy.concurrency", &Value::String("2".into())).unwrap();
    assert_eq!(store.setting_value("harness.agy.concurrency").unwrap(), Some(Value::String("2".into())));
    assert!(store.setting_set_with(REGISTRY, "harness.agy.concurrency", &Value::String("0".into())).is_err());
}

// [ADR-0045.D4] A stored default effort is accepted only when the harness advertises it.
#[test]
fn effort_defaults_follow_the_advertised_catalog() {
    let store = Store::open(":memory:").unwrap();
    let catalog = |efforts: &[&str]| crate::agent::ModelCatalog { cached_at: None,
        models: vec![crate::agent::ModelOption { id: "model".into(), name: "Model".into() }],
        current_model: Some("model".into()),
        effort: Some(crate::agent::EffortCatalog {
            config_id: "thought_level".into(),
            kind: "select".into(),
            options: efforts.iter().map(|id| crate::agent::EffortOption { id: (*id).into(), name: (*id).into(), description: None }).collect(),
            current: None,
        }),
        status: "ready".into(),
        note: None,
    };
    crate::agent::write_cached_model_catalog(&store, "agy", Some("1.5.23"), &catalog(&["low", "medium", "high", "xhigh"]));
    crate::agent::write_cached_model_catalog(&store, "claude", Some("2.0.0"), &catalog(&["low", "medium", "high"]));

    store.setting_set_with(REGISTRY, "harness.agy.effort", &Value::String("xhigh".into())).unwrap();
    assert_eq!(store.setting_value("harness.agy.effort").unwrap(), Some(Value::String("xhigh".into())));
    assert!(store.setting_set_with(REGISTRY, "harness.claude.effort", &Value::String("xhigh".into())).is_err());
    assert!(store.setting_set_with(REGISTRY, "harness.opencode.effort", &Value::String("xhigh".into())).is_err(), "no probe means only the base values are storable");
    store.setting_set_with(REGISTRY, "harness.agy.effort", &Value::String("default".into())).unwrap();

    let per_model = Value::String(r#"{"agy":{"gemini-4-neon-low":"xhigh"}}"#.into());
    store.setting_set_with(REGISTRY, "harness.model_efforts", &per_model).unwrap();
    assert_eq!(store.setting_value("harness.model_efforts").unwrap(), Some(per_model));
    let wrong_harness = Value::String(r#"{"claude":{"model-a":"xhigh"}}"#.into());
    assert!(store.setting_set_with(REGISTRY, "harness.model_efforts", &wrong_harness).is_err());
}
