use super::*;

#[cfg(unix)]
#[test]
fn override_and_reset_invalidate_cache_and_reject_stale_probe() { // [ADR-0033.D2]
    use std::os::unix::fs::PermissionsExt;
    let store = Store::open(":memory:").unwrap();
    let path = std::env::temp_dir().join(format!("bentobox-version-{}-{}", std::process::id(), uuid::Uuid::new_v4()));
    std::fs::write(&path, "#!/bin/sh\necho version-1\n").unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    let catalog = ModelCatalog { cached_at: None, models: vec![ModelOption { id: "m".into(), name: "Model".into() }], current_model: None, effort: None, status: "ready".into(), note: None };
    cache_probe_if_current(&store, "omp", Some("same-version"), 0, &catalog).unwrap();
    assert!(read_cached_model_catalog(&store, "omp", Some("same-version")).is_some());
    store.harness_path_set("omp", crate::harness_paths::PathKind::Executable, &path).unwrap();
    assert!(read_cached_model_catalog(&store, "omp", Some("same-version")).is_none());
    cache_probe_if_current(&store, "omp", Some("same-version"), 0, &catalog).unwrap();
    assert!(read_cached_model_catalog(&store, "omp", Some("same-version")).is_none());
    cache_probe_if_current(&store, "omp", Some("same-version"), 1, &catalog).unwrap();
    assert!(read_cached_model_catalog(&store, "omp", Some("same-version")).is_some());
    store.harness_path_clear("omp", crate::harness_paths::PathKind::Executable).unwrap();
    assert!(read_cached_model_catalog(&store, "omp", Some("same-version")).is_none());
    std::fs::remove_file(path).unwrap();
}
