// @adr ADR-0055.D1
// @adr ADR-0055.D2
// @adr ADR-0055.D3
//! Harness update check and terminal-based install (ADR-0055).
use crate::agent::{self, CapabilityRegistry};
use crate::db::Store;
use serde::Serialize;
use std::collections::HashMap;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::State;

/// ADR-0055.D3: results are reused for six hours.
const CACHE_TTL: Duration = Duration::from_secs(6 * 60 * 60);
const REQUEST_DEADLINE_SECS: &str = "5";
const SETTING: &str = "harness.update_check";

/// Where a harness publishes releases and how its own tooling installs or updates it.
pub(crate) struct Source {
    id: &'static str,
    package: &'static str,
    ignore_scripts: bool,
    brew_cask: Option<&'static str>,
    native_update: Option<&'static [&'static str]>,
}

/// Adapters without an entry (agy, custom harnesses) have no update state and no install command.
static SOURCES: &[Source] = &[
    Source { id: "claude", package: "@anthropic-ai/claude-code", ignore_scripts: false, brew_cask: Some("claude-code"), native_update: Some(&["update"]) },
    Source { id: "codex", package: "@openai/codex", ignore_scripts: false, brew_cask: Some("codex"), native_update: None },
    Source { id: "omp", package: "@oh-my-pi/pi-coding-agent", ignore_scripts: false, brew_cask: None, native_update: None },
    Source { id: "pi", package: "@earendil-works/pi-coding-agent", ignore_scripts: true, brew_cask: None, native_update: None },
    Source { id: "opencode", package: "opencode-ai", ignore_scripts: false, brew_cask: None, native_update: Some(&["upgrade"]) },
];

fn source(id: &str) -> Option<&'static Source> { SOURCES.iter().find(|s| s.id == id) }

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Manager { Npm, Bun, Brew, Native }

const MANAGERS: [Manager; 4] = [Manager::Npm, Manager::Bun, Manager::Brew, Manager::Native];

fn semver(text: &str) -> Option<((u64, u64, u64), bool)> {
    let found = regex::Regex::new(r"(\d+)\.(\d+)\.(\d+)").unwrap().captures(text)?;
    let part = |i: usize| found[i].parse::<u64>().ok();
    let end = found.get(0)?.end();
    let prerelease = text[end..].chars().next() == Some('-') && text[end + 1..].chars().next().is_some_and(|c| c.is_ascii_alphanumeric());
    Some(((part(1)?, part(2)?, part(3)?), prerelease))
}

/// True only when both versions parse, latest is a release, and latest is greater than installed.
pub(crate) fn update_available(installed: &str, latest: &str) -> bool {
    match (semver(installed), semver(latest)) {
        (Some((have, _)), Some((want, false))) => want > have,
        _ => false,
    }
}

/// Chooses the package manager from the resolved executable path. Symlinks are followed first so a
/// Homebrew shim that points into `node_modules` counts as npm.
pub(crate) fn detect_manager(executable: &Path, source: &Source) -> Option<Manager> {
    let resolved = std::fs::canonicalize(executable).unwrap_or_else(|_| executable.to_path_buf());
    let text = resolved.to_string_lossy().replace('\\', "/");
    if text.contains("/.bun/") { return Some(Manager::Bun); }
    if text.contains("node_modules") || text.contains("/.nvm/") || text.contains("/.volta/") || text.contains("/.fnm/") || text.contains("/npm/") { return Some(Manager::Npm); }
    if text.contains("/Cellar/") || text.contains("/Caskroom/") || text.starts_with("/opt/homebrew/") { return Some(Manager::Brew); }
    if source.native_update.is_some() && (text.contains("/.local/bin/") || text.contains("/.local/share/") || text.contains("/.claude/")) { return Some(Manager::Native); }
    None
}

struct Plan { program: PathBuf, args: Vec<String> }

fn npm_args(source: &Source) -> Vec<String> {
    let mut args = vec!["install".into(), "-g".into()];
    if source.ignore_scripts { args.push("--ignore-scripts".into()); }
    args.push(format!("{}@latest", source.package));
    args
}

fn plan(source: &Source, manager: Manager, update: bool, executable: Option<&Path>, path: &OsStr) -> Option<Plan> {
    let tool = |name: &str| agent::find_executable(name, path);
    let strings = |items: &[&str]| items.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
    match manager {
        Manager::Npm => Some(Plan { program: tool("npm")?, args: npm_args(source) }),
        Manager::Bun => Some(Plan { program: tool("bun")?, args: vec!["add".into(), "-g".into(), format!("{}@latest", source.package)] }),
        Manager::Brew => {
            let cask = source.brew_cask?;
            Some(Plan { program: tool("brew")?, args: strings(&[if update { "upgrade" } else { "install" }, "--cask", cask]) })
        }
        // A vendor self-update only exists for a harness that is already installed.
        Manager::Native => {
            if !update { return None; }
            Some(Plan { program: executable?.to_path_buf(), args: strings(source.native_update?) })
        }
    }
}

fn display(plan: &Plan) -> String {
    let name = plan.program.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    std::iter::once(name).chain(plan.args.iter().cloned()).collect::<Vec<_>>().join(" ")
}

type Cache = Mutex<HashMap<&'static str, (Instant, String)>>;
static CACHE: std::sync::LazyLock<Cache> = std::sync::LazyLock::new(|| Mutex::new(HashMap::new()));

fn fetch_latest(package: &str) -> Option<String> {
    let url = format!("https://registry.npmjs.org/{package}/latest");
    let output = crate::background_command("curl").args(["-fsS", "--max-time", REQUEST_DEADLINE_SECS, "-H", "Accept: application/json", "-A", "bentobox", &url])
        .stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
    if !output.status.success() { return None; }
    let body: serde_json::Value = serde_json::from_slice(&output.stdout).ok()?;
    body.get("version")?.as_str().map(str::to_owned)
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HarnessUpdateInfo {
    pub harness_id: String,
    pub installed: Option<String>,
    pub latest: Option<String>,
    pub update_available: bool,
}

/// ADR-0055.D1 and D3: no request is made while the setting is off; a cached result younger than six
/// hours is reused unless `force`; a failed request leaves the previous result and reports nothing.
pub(crate) fn check_with(enabled: bool, force: bool, cache: &Cache, now: Instant, fetch: &dyn Fn(&str) -> Option<String>, installed: &[(String, Option<String>)]) -> Vec<HarnessUpdateInfo> {
    installed.iter().map(|(id, version)| {
        let latest = source(id).filter(|_| enabled).and_then(|source| {
            let mut cache = cache.lock().unwrap_or_else(|e| e.into_inner());
            let fresh = cache.get(source.id).filter(|(at, _)| now.duration_since(*at) < CACHE_TTL).map(|(_, v)| v.clone());
            if let (Some(hit), false) = (&fresh, force) { return Some(hit.clone()); }
            match fetch(source.package) {
                Some(found) => { cache.insert(source.id, (now, found.clone())); Some(found) }
                None => cache.get(source.id).map(|(_, v)| v.clone()),
            }
        });
        let update_available = matches!((version, &latest), (Some(have), Some(want)) if update_available(have, want));
        HarnessUpdateInfo { harness_id: id.clone(), installed: version.clone(), latest, update_available }
    }).collect()
}

fn installed_versions(store: &Store, path: &OsStr) -> Result<Vec<(String, Option<String>)>, String> {
    let overrides = store.harness_overrides()?;
    Ok(CapabilityRegistry::detect(path, &overrides).into_iter().map(|d| (d.capabilities.harness_id, d.capabilities.binary_version)).collect())
}

fn setting_enabled(store: &Store) -> bool {
    store.setting_value(SETTING).ok().flatten().and_then(|v| v.as_bool()).unwrap_or(false)
}

/// @adr ADR-0055.D1
#[tauri::command]
pub async fn harness_check_updates(store: State<'_, Store>, force: Option<bool>) -> Result<Vec<HarnessUpdateInfo>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = std::env::var_os("PATH").unwrap_or_default();
        let installed = installed_versions(&store, &path)?;
        Ok(check_with(setting_enabled(&store), force.unwrap_or(false), &CACHE, Instant::now(), &fetch_latest, &installed))
    }).await.map_err(|e| e.to_string())?
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstallOption {
    pub manager: Manager,
    /// The exact command that will run, shown before the terminal opens.
    pub command: String,
    /// False when the tool that runs it (npm, bun, brew) is not on the login-shell PATH.
    pub available: bool,
    pub recommended: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstallOptions {
    pub update: bool,
    pub options: Vec<InstallOption>,
}

pub(crate) fn options_with(source: &Source, executable: Option<&Path>, path: &OsStr) -> InstallOptions {
    let update = executable.is_some();
    let detected = executable.and_then(|e| detect_manager(e, source));
    let mut options: Vec<InstallOption> = MANAGERS.iter().filter_map(|&manager| {
        let plan = plan(source, manager, update, executable, path);
        // A missing tool still gets its command, so the card can offer Copy.
        let (command, available) = match plan {
            Some(p) => (display(&p), true),
            None => (display_unavailable(source, manager, update)?, false),
        };
        Some(InstallOption { manager, command, available, recommended: false })
    }).collect();
    // An installed harness is updated only by the manager that installed it; an unknown manager
    // recommends nothing and the card falls back to Copy. A new install defaults to npm.
    let pick = if update { detected } else { options.iter().find(|o| o.manager == Manager::Npm && o.available).or_else(|| options.iter().find(|o| o.available)).map(|o| o.manager) };
    for option in &mut options { option.recommended = Some(option.manager) == pick; }
    InstallOptions { update, options }
}

fn display_unavailable(source: &Source, manager: Manager, update: bool) -> Option<String> {
    match manager {
        Manager::Npm => Some(format!("npm {}", npm_args(source).join(" "))),
        Manager::Bun => Some(format!("bun add -g {}@latest", source.package)),
        Manager::Brew => source.brew_cask.map(|cask| format!("brew {} --cask {cask}", if update { "upgrade" } else { "install" })),
        Manager::Native => None,
    }
}

fn installed_executable(store: &Store, id: &str, path: &OsStr) -> Result<Option<PathBuf>, String> {
    let overrides = store.harness_overrides()?;
    Ok(CapabilityRegistry::detect(path, &overrides).into_iter().find(|d| d.capabilities.harness_id == id).map(|d| d.executable_path))
}

/// @adr ADR-0055.D2
#[tauri::command]
pub async fn harness_install_options(store: State<'_, Store>, harness_id: String) -> Result<InstallOptions, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let source = source(&harness_id).ok_or("No install command is known for this harness")?;
        let path = std::env::var_os("PATH").unwrap_or_default();
        let executable = installed_executable(&store, &harness_id, &path)?;
        Ok(options_with(source, executable.as_deref(), &path))
    }).await.map_err(|e| e.to_string())?
}

/// Opens a terminal with the registry command for `manager`. The id and manager are checked against
/// the registry; nothing from the frontend becomes part of the command line.
/// @adr ADR-0055.D2
#[tauri::command]
pub async fn harness_install_run(store: State<'_, Store>, harness_id: String, manager: Manager) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let source = source(&harness_id).ok_or("No install command is known for this harness")?;
        let path = std::env::var_os("PATH").unwrap_or_default();
        let executable = installed_executable(&store, &harness_id, &path)?;
        let plan = plan(source, manager, executable.is_some(), executable.as_deref(), &path).ok_or("That install method is not available for this harness")?;
        let args: Vec<&str> = plan.args.iter().map(String::as_str).collect();
        crate::auth::open_terminal(&plan.program, &args)
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "harness_update_test.rs"]
mod tests;
