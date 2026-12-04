// @adr ADR-0025.D1
use super::*;
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;

static NEXT_DIR: AtomicU64 = AtomicU64::new(0);

struct TestDir(PathBuf);
impl TestDir {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "bentobox-harness-paths-{}-{}",
            std::process::id(),
            NEXT_DIR.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    fn script(&self, name: &str, content: &str) -> PathBuf {
        let path = self.0.join(name);
        std::fs::write(&path, content).unwrap();
        #[cfg(unix)]
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn test_store(dir: &TestDir) -> Store {
    Store::open(dir.0.join("test.sqlite")).unwrap()
}

// [ADR-0025.D1] Override beats PATH and clearing returns to PATH detection.
#[test]
fn override_beats_path_and_clearing_returns_to_path() {
    let dir = TestDir::new();
    let store = test_store(&dir);

    let path_bin = dir.script("omp", "#!/bin/sh\nprintf 'omp 1.0.0\\n'\n");
    let custom_bin = dir.script("custom_omp", "#!/bin/sh\nprintf 'omp 2.0.0\\n'\n");

    let path_env = std::env::join_paths([&dir.0]).unwrap();

    let detected_initial = CapabilityRegistry::detect(&path_env, &store.harness_overrides().unwrap());
    let omp_initial = detected_initial.iter().find(|d| d.capabilities.harness_id == "omp").unwrap();
    assert_eq!(omp_initial.executable_path, path_bin);
    assert_eq!(omp_initial.capabilities.binary_version.as_deref(), Some("omp 1.0.0"));

    store.harness_path_set("omp", PathKind::Executable, &custom_bin).unwrap();
    let detected_override = CapabilityRegistry::detect(&path_env, &store.harness_overrides().unwrap());
    let omp_override = detected_override.iter().find(|d| d.capabilities.harness_id == "omp").unwrap();
    assert_eq!(omp_override.executable_path, custom_bin);
    assert_eq!(omp_override.capabilities.binary_version.as_deref(), Some("omp 2.0.0"));

    store.harness_path_clear("omp", PathKind::Executable).unwrap();
    let detected_cleared = CapabilityRegistry::detect(&path_env, &store.harness_overrides().unwrap());
    let omp_cleared = detected_cleared.iter().find(|d| d.capabilities.harness_id == "omp").unwrap();
    assert_eq!(omp_cleared.executable_path, path_bin);
    assert_eq!(omp_cleared.capabilities.binary_version.as_deref(), Some("omp 1.0.0"));
}

// [ADR-0025.D1] A saved override that no longer exists leaves the harness undetected (no PATH fallback).
#[test]
fn saved_override_that_disappears_leaves_harness_undetected() {
    let dir = TestDir::new();
    let store = test_store(&dir);

    let _path_bin = dir.script("opencode", "#!/bin/sh\nprintf 'opencode 1.0.0\\n'\n");
    let custom_bin = dir.script("custom_opencode", "#!/bin/sh\nprintf 'opencode 2.0.0\\n'\n");

    let path_env = std::env::join_paths([&dir.0]).unwrap();
    store.harness_path_set("opencode", PathKind::Executable, &custom_bin).unwrap();

    std::fs::remove_file(&custom_bin).unwrap();

    let detected = CapabilityRegistry::detect(&path_env, &store.harness_overrides().unwrap());
    assert!(detected.iter().all(|d| d.capabilities.harness_id != "opencode"));
}

// [ADR-0025.D1] Path failing --version is rejected and nothing is stored.
#[test]
fn path_failing_version_is_rejected_and_nothing_stored() {
    let dir = TestDir::new();
    let store = test_store(&dir);

    let failing_bin = dir.script("bad_bin", "#!/bin/sh\necho 'crash' >&2\nexit 1\n");
    let res = store.harness_path_set("omp", PathKind::Executable, &failing_bin);
    assert!(res.is_err());
    let err = res.err().unwrap();
    assert!(err.contains("--version failed"));

    assert_eq!(store.harness_path_get("omp", PathKind::Executable).unwrap(), None);
}

// [ADR-0025.D1] Non-executable file and relative path are rejected.
#[test]
fn non_executable_file_and_relative_path_rejected() {
    let dir = TestDir::new();
    let store = test_store(&dir);

    let non_exec = dir.0.join("non_exec");
    std::fs::write(&non_exec, "#!/bin/sh\nexit 0\n").unwrap();
    #[cfg(unix)]
    std::fs::set_permissions(&non_exec, std::fs::Permissions::from_mode(0o644)).unwrap();

    let res_non_exec = store.harness_path_set("omp", PathKind::Executable, &non_exec);
    #[cfg(unix)]
    assert!(res_non_exec.is_err());

    let res_rel = store.harness_path_set("omp", PathKind::Executable, Path::new("relative/bin"));
    assert!(res_rel.is_err());
    assert!(res_rel.err().unwrap().contains("must be absolute"));
}

// [ADR-0025.D1] Claude/codex launcher override changes the program in launch_spec and runnable flag.
#[test]
fn launcher_override_changes_program_and_runnable_flag() {
    let dir = TestDir::new();
    let store = test_store(&dir);

    let claude_bin = dir.script("claude", "#!/bin/sh\nprintf 'claude 1.0.0\\n'\n");
    let custom_launcher = dir.script("custom_launcher", "#!/bin/sh\nprintf 'launcher 1.0.0\\n'\n");

    store.harness_path_set("claude", PathKind::Executable, &claude_bin).unwrap();

    let path_empty = OsStr::new("");
    let detected_no_launcher = CapabilityRegistry::detect(path_empty, &store.harness_overrides().unwrap());
    let claude_no_launcher = detected_no_launcher.iter().find(|d| d.capabilities.harness_id == "claude").unwrap();
    assert!(!claude_no_launcher.runnable);
    assert!(agent::launch_spec("claude", path_empty, &store.harness_overrides().unwrap()).is_none());

    store.harness_path_set("claude", PathKind::Launcher, &custom_launcher).unwrap();

    let detected_with_launcher = CapabilityRegistry::detect(path_empty, &store.harness_overrides().unwrap());
    let claude_with_launcher = detected_with_launcher.iter().find(|d| d.capabilities.harness_id == "claude").unwrap();
    assert!(claude_with_launcher.runnable);

    let spec = agent::launch_spec("claude", path_empty, &store.harness_overrides().unwrap()).unwrap();
    assert_eq!(spec.program, custom_launcher);
}

// [ADR-0025.D1] harness_settings_list returns every adapter including undetected ones with correct auto/override/effective.
#[test]
fn settings_list_returns_every_adapter_with_correct_fields() {
    let dir = TestDir::new();
    let store = test_store(&dir);

    let omp_path = dir.script("omp", "#!/bin/sh\nprintf 'omp 1.0.0\\n'\n");
    let omp_custom = dir.script("omp_custom", "#!/bin/sh\nprintf 'omp 2.0.0\\n'\n");
    store.harness_path_set("omp", PathKind::Executable, &omp_custom).unwrap();

    let path_env = std::env::join_paths([&dir.0]).unwrap();
    let entries = settings_list_with(&store, &path_env).unwrap();

    assert_eq!(entries.len(), 6);
    let ids: Vec<_> = entries.iter().map(|e| e.harness_id.as_str()).collect();
    assert_eq!(ids, ["claude", "codex", "omp", "pi", "opencode", "agy"]);

    let omp_entry = entries.iter().find(|e| e.harness_id == "omp").unwrap();
    assert!(omp_entry.detected);
    assert_eq!(omp_entry.version.as_deref(), Some("omp 2.0.0"));
    assert_eq!(omp_entry.executable.auto.as_deref(), Some(omp_path.to_str().unwrap()));
    assert_eq!(omp_entry.executable.override_path.as_deref(), Some(omp_custom.to_str().unwrap()));
    assert_eq!(omp_entry.executable.effective.as_deref(), Some(omp_custom.to_str().unwrap()));
    assert!(omp_entry.launcher.is_none());

    let pi_entry = entries.iter().find(|e| e.harness_id == "pi").unwrap();
    assert!(!pi_entry.detected);
    assert!(pi_entry.executable.auto.is_none());
    assert!(pi_entry.executable.override_path.is_none());
    assert!(pi_entry.executable.effective.is_none());
    assert!(pi_entry.launcher.is_none());

    let claude_entry = entries.iter().find(|e| e.harness_id == "claude").unwrap();
    assert!(claude_entry.launcher.is_some());

    let agy_entry = entries.iter().find(|e| e.harness_id == "agy").unwrap();
    assert!(agy_entry.launcher.is_none(), "agy is a native ACP binary with no adapter launcher");
}

// [ADR-0025.D1] Overrides persist across reopen.
#[test]
fn overrides_persist_across_reopen() {
    let dir = TestDir::new();
    let db_path = dir.0.join("persist.sqlite");
    let custom_bin = dir.script("my_pi", "#!/bin/sh\nprintf 'pi 3.0\\n'\n");

    {
        let store = Store::open(&db_path).unwrap();
        store.harness_path_set("pi", PathKind::Executable, &custom_bin).unwrap();
    }

    {
        let store = Store::open(&db_path).unwrap();
        let loaded = store.harness_path_get("pi", PathKind::Executable).unwrap();
        assert_eq!(loaded, Some(custom_bin));
    }
}

// [ADR-0025.D1] kind=launcher on omp errors.
#[test]
fn launcher_on_omp_errors() {
    let dir = TestDir::new();
    let store = test_store(&dir);
    let dummy = dir.script("dummy", "#!/bin/sh\nprintf 'dummy 1.0\\n'\n");

    let res = store.harness_path_set("omp", PathKind::Launcher, &dummy);
    assert!(res.is_err());
    assert!(res.err().unwrap().contains("has no launcher"));
}

// [ADR-0045.D1] agy accepts an executable override and rejects a launcher override.
#[test]
fn agy_accepts_an_executable_override_and_rejects_a_launcher() {
    let dir = TestDir::new();
    let store = test_store(&dir);
    let path_bin = dir.script("agy", "#!/bin/sh\nprintf 'agy 1.5.23\\n'\n");
    let custom_bin = dir.script("custom_agy", "#!/bin/sh\nprintf 'agy 1.6.0\\n'\n");

    let path_env = std::env::join_paths([&dir.0]).unwrap();
    let detected = CapabilityRegistry::detect(&path_env, &store.harness_overrides().unwrap());
    let agy = detected.iter().find(|entry| entry.capabilities.harness_id == "agy").unwrap();
    assert_eq!(agy.executable_path, path_bin);
    assert_eq!(agy.capabilities.binary_version.as_deref(), Some("agy 1.5.23"));
    assert!(agy.runnable);

    store.harness_path_set("agy", PathKind::Executable, &custom_bin).unwrap();
    let detected = CapabilityRegistry::detect(&path_env, &store.harness_overrides().unwrap());
    let agy = detected.iter().find(|entry| entry.capabilities.harness_id == "agy").unwrap();
    assert_eq!(agy.executable_path, custom_bin);
    assert_eq!(agy.capabilities.binary_version.as_deref(), Some("agy 1.6.0"));

    store.harness_path_clear("agy", PathKind::Executable).unwrap();
    let detected = CapabilityRegistry::detect(&path_env, &store.harness_overrides().unwrap());
    let agy = detected.iter().find(|entry| entry.capabilities.harness_id == "agy").unwrap();
    assert_eq!(agy.executable_path, path_bin);

    let res = store.harness_path_set("agy", PathKind::Launcher, &custom_bin);
    assert!(res.is_err());
    assert!(res.err().unwrap().contains("has no launcher"));
}

// [ADR-0025.D1] Version fed to cache key comes from overridden binary.
#[test]
fn version_fed_to_cache_key_comes_from_overridden_binary() {
    let dir = TestDir::new();
    let store = test_store(&dir);

    let _path_bin = dir.script("codex", "#!/bin/sh\nprintf 'codex 1.0.0\\n'\n");
    let custom_bin = dir.script("custom_codex", "#!/bin/sh\nprintf 'codex 9.9.9\\n'\n");

    let path_env = std::env::join_paths([&dir.0]).unwrap();
    let detected_before = CapabilityRegistry::detect(&path_env, &store.harness_overrides().unwrap());
    let ver_before = detected_before.iter().find(|d| d.capabilities.harness_id == "codex").unwrap().capabilities.binary_version.clone();
    assert_eq!(ver_before.as_deref(), Some("codex 1.0.0"));

    store.harness_path_set("codex", PathKind::Executable, &custom_bin).unwrap();
    let detected_after = CapabilityRegistry::detect(&path_env, &store.harness_overrides().unwrap());
    let ver_after = detected_after.iter().find(|d| d.capabilities.harness_id == "codex").unwrap().capabilities.binary_version.clone();
    assert_eq!(ver_after.as_deref(), Some("codex 9.9.9"));

    let key_before = agent::model_cache_key("codex", ver_before.as_deref());
    let key_after = agent::model_cache_key("codex", ver_after.as_deref());
    assert_ne!(key_before, key_after);
}
