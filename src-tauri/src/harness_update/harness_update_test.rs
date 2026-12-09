// @adr ADR-0055.D1
// @adr ADR-0055.D2
// @adr ADR-0055.D3
use super::*;
use std::cell::Cell;

fn cache() -> Cache { Mutex::new(HashMap::new()) }
fn claude() -> &'static Source { source("claude").unwrap() }

// [ADR-0055.D1] Versions are read from the text each CLI prints, and an unparseable one never reports an update.
#[test]
fn versions_parse_from_cli_output_and_unparseable_gives_no_update() {
    assert!(update_available("2.1.334 (Claude Code)", "2.1.340"));
    assert!(update_available("codex-cli 0.172.0", "0.174.0"));
    assert!(update_available("1.4.0", "1.10.0"));
    assert!(!update_available("not a version", "2.0.0"));
    assert!(!update_available("2.0.0", "latest"));
}

// [ADR-0055.D1] Update only when latest is greater, and never for equal, older or pre-release.
#[test]
fn update_only_when_latest_is_a_greater_release() {
    assert!(!update_available("2.1.340", "2.1.340"));
    assert!(!update_available("2.1.341", "2.1.340"));
    assert!(!update_available("2.1.334", "2.2.0-beta.1"));
    assert!(update_available("2.1.334", "2.2.0"));
}

// [ADR-0055.D3] With the setting off no request is made.
#[test]
fn no_request_when_the_setting_is_off() {
    let calls = Cell::new(0);
    let fetch = |_: &str| { calls.set(calls.get() + 1); Some("9.9.9".to_string()) };
    let out = check_with(false, false, &cache(), Instant::now(), &fetch, &[("claude".into(), Some("1.0.0".into()))]);
    assert_eq!(calls.get(), 0);
    assert_eq!(out[0].latest, None);
    assert!(!out[0].update_available);
    assert_eq!(out[0].installed.as_deref(), Some("1.0.0"));
}

// [ADR-0055.D3] A second check inside six hours uses the cache, and a failed request keeps the previous result silently.
#[test]
fn cache_is_reused_for_six_hours_and_failure_keeps_the_last_result() {
    let calls = Cell::new(0);
    let ok = |_: &str| { calls.set(calls.get() + 1); Some("2.0.0".to_string()) };
    let fail = |_: &str| { calls.set(calls.get() + 1); None };
    let cache = cache();
    let now = Instant::now();
    let installed = [("claude".to_string(), Some("1.0.0".to_string()))];
    assert!(check_with(true, false, &cache, now, &ok, &installed)[0].update_available);
    check_with(true, false, &cache, now + Duration::from_secs(3600), &ok, &installed);
    assert_eq!(calls.get(), 1);
    let stale = check_with(true, false, &cache, now + CACHE_TTL + Duration::from_secs(1), &fail, &installed);
    assert_eq!(calls.get(), 2);
    assert_eq!(stale[0].latest.as_deref(), Some("2.0.0"));
    check_with(true, true, &cache, now + Duration::from_secs(60), &ok, &installed);
    assert_eq!(calls.get(), 3);
}

// [ADR-0055.D1] A harness with no release source shows no update state.
#[test]
fn harness_without_a_source_has_no_update_state() {
    let calls = Cell::new(0);
    let fetch = |_: &str| { calls.set(calls.get() + 1); Some("9.9.9".to_string()) };
    let out = check_with(true, false, &cache(), Instant::now(), &fetch, &[("agy".into(), Some("1.0.0".into())), ("custom-x".into(), None)]);
    assert_eq!(calls.get(), 0);
    assert!(out.iter().all(|e| e.latest.is_none() && !e.update_available));
}

// [ADR-0055.D2] The package manager comes from the executable path, and an unknown path gives none.
#[test]
fn package_manager_is_chosen_from_the_path() {
    let at = |p: &str| detect_manager(Path::new(p), claude());
    assert_eq!(at("/Users/me/.nvm/versions/node/v26.13.0/bin/claude"), Some(Manager::Npm));
    assert_eq!(at("/Users/me/.bun/bin/claude"), Some(Manager::Bun));
    assert_eq!(at("/opt/homebrew/bin/claude"), Some(Manager::Brew));
    assert_eq!(at("/Users/me/.local/bin/claude"), Some(Manager::Native));
    assert_eq!(at("/somewhere/else/claude"), None);
    assert_eq!(detect_manager(Path::new("/Users/me/.local/bin/codex"), source("codex").unwrap()), None);
}

// [ADR-0055.D2] Commands come from the registry; an unknown id has none.
#[test]
fn commands_come_from_the_registry_and_unknown_ids_have_none() {
    assert!(source("not-a-harness").is_none());
    assert!(source("custom-tool").is_none());
    assert!(source("agy").is_none());
    let dir = std::env::temp_dir();
    let path = OsStr::new("");
    assert!(plan(claude(), Manager::Npm, false, None, path).is_none(), "npm missing from PATH gives no runnable plan");
    let native = plan(claude(), Manager::Native, true, Some(&dir.join("claude")), path).unwrap();
    assert_eq!(native.args, vec!["update"]);
    assert!(plan(claude(), Manager::Native, false, None, path).is_none());
}

// [ADR-0055.D2] An undetected harness lists its commands, shown even when the tool is missing, for Copy.
#[test]
fn undetected_harness_lists_commands_for_copy() {
    let options = options_with(claude(), None, OsStr::new(""));
    assert!(!options.update);
    let npm = options.options.iter().find(|o| o.manager == Manager::Npm).unwrap();
    assert_eq!(npm.command, "npm install -g @anthropic-ai/claude-code@latest");
    assert!(!npm.available);
    assert!(options.options.iter().all(|o| o.manager != Manager::Native));
    assert!(options.options.iter().all(|o| !o.recommended));
}

// [ADR-0055.D2] An installed harness recommends the manager that installed it and shows the update command.
#[test]
fn installed_harness_recommends_its_own_manager() {
    let dir = std::env::temp_dir().join(format!("bentobox-update-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let options = options_with(claude(), Some(&Path::new("/Users/me/.local/bin/claude")), OsStr::new(dir.to_str().unwrap()));
    std::fs::remove_dir_all(&dir).ok();
    assert!(options.update);
    let native = options.options.iter().find(|o| o.manager == Manager::Native).unwrap();
    assert!(native.recommended && native.available);
    assert_eq!(native.command, "claude update");
}

// [ADR-0055.D2] An installed harness whose manager cannot be determined recommends nothing, so the card falls back to Copy.
#[test]
fn unknown_manager_for_an_installed_harness_recommends_nothing() {
    let options = options_with(source("codex").unwrap(), Some(Path::new("/somewhere/else/codex")), OsStr::new(""));
    assert!(options.update);
    assert!(options.options.iter().all(|o| !o.recommended));
}

// [ADR-0055.D2] The pi harness uses @earendil-works/pi-coding-agent with --ignore-scripts on npm.
#[test]
fn pi_install_command_uses_earendil_package_and_ignore_scripts() {
    let options = options_with(source("pi").unwrap(), None, OsStr::new(""));
    let npm = options.options.iter().find(|o| o.manager == Manager::Npm).unwrap();
    assert_eq!(npm.command, "npm install -g --ignore-scripts @earendil-works/pi-coding-agent@latest");
}
