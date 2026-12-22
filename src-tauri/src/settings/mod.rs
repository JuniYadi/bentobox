// @adr ADR-0016.D5
// @adr ADR-0012.D1
// @adr ADR-0030.D3
// @adr ADR-0038.D3
// @adr ADR-0030.D4
// @adr ADR-0027.D2
// @adr ADR-0028.D4
// @adr ADR-0013.D6
// @adr ADR-0045.D4
use crate::db::Store;
use rusqlite::{params, OptionalExtension};
use serde_json::Value;
use std::collections::BTreeMap;
use tauri::State;

#[derive(Clone, Copy)]
enum SettingType { Boolean, String }

struct SettingDef { key: &'static str, value_type: SettingType }

const REGISTRY: &[SettingDef] = &[
    SettingDef { key: "routing.default_effort", value_type: SettingType::String },
    SettingDef { key: "routing.unavailable_action", value_type: SettingType::String },
    SettingDef { key: "chat.show_activity", value_type: SettingType::Boolean },
    SettingDef { key: "settings.section", value_type: SettingType::String },
    SettingDef { key: "layout.left_width", value_type: SettingType::String },
    SettingDef { key: "layout.right_width", value_type: SettingType::String },
    SettingDef { key: "layout.left_collapsed", value_type: SettingType::Boolean },
    SettingDef { key: "layout.right_collapsed", value_type: SettingType::Boolean },
    SettingDef { key: "general.theme", value_type: SettingType::String },
    SettingDef { key: "general.editor", value_type: SettingType::String },
    SettingDef { key: "worktrees.default_opt_in", value_type: SettingType::Boolean },
    SettingDef { key: "keyboard.bindings", value_type: SettingType::String },
    SettingDef { key: "github.default_state", value_type: SettingType::String },
    SettingDef { key: "github.assigned_to_me", value_type: SettingType::Boolean },
    SettingDef { key: "github.default_repository", value_type: SettingType::String },
    SettingDef { key: "github.default_account", value_type: SettingType::String },
    SettingDef { key: "github.auto_archive_on_merge", value_type: SettingType::Boolean },
    SettingDef { key: "atlassian.deployment_type", value_type: SettingType::String },
    SettingDef { key: "atlassian.site_url", value_type: SettingType::String },
    SettingDef { key: "atlassian.email", value_type: SettingType::String },
    SettingDef { key: "atlassian.account_name", value_type: SettingType::String },
    SettingDef { key: "atlassian.last_verified_at", value_type: SettingType::String },
    SettingDef { key: "atlassian.default_project", value_type: SettingType::String },
    SettingDef { key: "atlassian.default_status", value_type: SettingType::String },
    SettingDef { key: "atlassian.default_jql", value_type: SettingType::String },
    SettingDef { key: "atlassian.cached_statuses", value_type: SettingType::String },
    SettingDef { key: "atlassian.assigned_to_me", value_type: SettingType::Boolean },
    SettingDef { key: "atlassian.include_comments", value_type: SettingType::Boolean },
    SettingDef { key: "atlassian.warn_adf_simplified", value_type: SettingType::Boolean },
    SettingDef { key: "harness.claude.enabled", value_type: SettingType::Boolean },
    SettingDef { key: "harness.codex.enabled", value_type: SettingType::Boolean },
    SettingDef { key: "harness.omp.enabled", value_type: SettingType::Boolean },
    SettingDef { key: "harness.opencode.enabled", value_type: SettingType::Boolean },
    SettingDef { key: "harness.pi.enabled", value_type: SettingType::Boolean },
    SettingDef { key: "harness.agy.enabled", value_type: SettingType::Boolean },
    SettingDef { key: "general.font_size", value_type: SettingType::String },
    SettingDef { key: "general.project_folder", value_type: SettingType::String },
    SettingDef { key: "general.telemetry", value_type: SettingType::Boolean },
    SettingDef { key: "harness.claude.effort", value_type: SettingType::String },
    SettingDef { key: "harness.codex.effort", value_type: SettingType::String },
    SettingDef { key: "harness.omp.effort", value_type: SettingType::String },
    SettingDef { key: "harness.opencode.effort", value_type: SettingType::String },
    SettingDef { key: "harness.pi.effort", value_type: SettingType::String },
    SettingDef { key: "harness.agy.effort", value_type: SettingType::String },
    SettingDef { key: "routing.auto_approve", value_type: SettingType::Boolean },
    SettingDef { key: "routing.auto_approve_max_tasks", value_type: SettingType::String },
    SettingDef { key: "routing.auto_approve_max_files", value_type: SettingType::String },
    SettingDef { key: "general.update_channel", value_type: SettingType::String },
    SettingDef { key: "general.auto_check_updates", value_type: SettingType::Boolean },
    SettingDef { key: "general.update_last_check", value_type: SettingType::String },
    SettingDef { key: "general.update_skipped_version", value_type: SettingType::String },
    // @adr ADR-0084.D2
    SettingDef { key: "pricing.auto_refresh", value_type: SettingType::Boolean },
    SettingDef { key: "pricing.meta", value_type: SettingType::String },
    SettingDef { key: "pricing.state", value_type: SettingType::String },
    SettingDef { key: "harness.claude.concurrency", value_type: SettingType::String },
    SettingDef { key: "harness.codex.concurrency", value_type: SettingType::String },
    SettingDef { key: "harness.omp.concurrency", value_type: SettingType::String },
    SettingDef { key: "harness.opencode.concurrency", value_type: SettingType::String },
    SettingDef { key: "harness.pi.concurrency", value_type: SettingType::String },
    SettingDef { key: "harness.agy.concurrency", value_type: SettingType::String },
    SettingDef { key: "worktrees.base_directory", value_type: SettingType::String },
    SettingDef { key: "worktrees.max_parallel", value_type: SettingType::String },
    SettingDef { key: "harness.custom", value_type: SettingType::String },
    SettingDef { key: "harness.model_efforts", value_type: SettingType::String },
    SettingDef { key: "harness.update_check", value_type: SettingType::Boolean },
    SettingDef { key: "permissions.allow_shell_operators", value_type: SettingType::Boolean },
];

fn validate<'a>(registry: &'a [SettingDef], key: &str, value: Option<&Value>) -> Result<&'a SettingDef, String> {
    let def = registry.iter().find(|def| def.key == key).ok_or_else(|| format!("unknown setting: {key}"))?;
    if let Some(value) = value {
        let valid = match def.value_type { SettingType::Boolean => value.is_boolean(), SettingType::String => value.is_string() };
        if !valid { return Err(format!("wrong type for setting: {key}")); }
    }
    Ok(def)
}

/// Actions the frontend registers in `ShortcutAction`; a stored binding set names exactly these.
const SHORTCUT_ACTIONS: [&str; 6] = ["left", "right", "search", "new-session", "settings", "shortcuts"];

const BINDING_MODIFIERS: [&str; 4] = ["Meta", "Ctrl", "Alt", "Shift"];

/// Splits a binding such as `Meta+Alt+KeyB` into its modifiers and key code; `None` when it is not in that format.
fn parse_binding(binding: &str) -> Option<(Vec<&str>, &str)> {
    let mut parts: Vec<&str> = binding.split('+').collect();
    let code = parts.pop().filter(|code| !code.is_empty() && !BINDING_MODIFIERS.contains(code))?;
    let distinct = parts.iter().collect::<std::collections::HashSet<_>>().len() == parts.len();
    (distinct && parts.iter().all(|part| BINDING_MODIFIERS.contains(part))).then_some((parts, code))
}

/// Combinations the operating system keeps for itself; the capture UI rejects the same set.
fn reserved_binding(modifiers: &[&str], code: &str, mac: bool) -> bool {
    let has = |modifier: &str| modifiers.contains(&modifier);
    if mac { has("Meta") && matches!(code, "KeyQ" | "KeyW" | "KeyH" | "KeyM" | "Tab") }
    else { (has("Alt") && matches!(code, "F4" | "Tab")) || (has("Ctrl") && has("Alt") && code == "Delete") }
}

/// A usable binding has a Meta, Ctrl or Alt modifier (Shift alone would fire while typing) and is not OS-reserved.
fn valid_binding(binding: &str, mac: bool) -> bool {
    binding.len() <= 128 && parse_binding(binding).is_some_and(|(modifiers, code)| {
        ["Meta", "Ctrl", "Alt"].iter().any(|modifier| modifiers.contains(modifier)) && !reserved_binding(&modifiers, code, mac)
    })
}

fn valid_keybindings(raw: &str, mac: bool) -> bool {
    let Ok(bindings) = serde_json::from_str::<serde_json::Map<String, Value>>(raw) else { return false };
    bindings.len() == SHORTCUT_ACTIONS.len()
        && SHORTCUT_ACTIONS.iter().all(|action| bindings.get(*action).and_then(Value::as_str).is_some_and(|binding| valid_binding(binding, mac)))
        && bindings.values().filter_map(Value::as_str).collect::<std::collections::HashSet<_>>().len() == SHORTCUT_ACTIONS.len()
}

fn custom_verified_key(id: &str) -> String { format!("custom_harness_verified:{id}") }

impl Store {
    pub(crate) fn setting_value(&self, key: &str) -> Result<Option<Value>, String> {
        self.setting_get_with(REGISTRY, key)
    }
    pub(crate) fn setting_set(&self, key: &str, value: &Value) -> Result<(), String> {
        self.setting_set_with(REGISTRY, key, value)
    }
    /// Custom harnesses whose command passed `--version` verification when it was saved. Detection and launch read only these,
    /// so a value that reached the store any other way is never executed.
    pub(crate) fn verified_custom_harnesses(&self) -> Result<Vec<crate::agent::CustomHarness>, String> {
        let stored: Vec<crate::agent::CustomHarness> = self.setting_value("harness.custom")?.and_then(|v| v.as_str().map(str::to_owned)).map(|s| serde_json::from_str(&s).map_err(|e| e.to_string())).transpose()?.unwrap_or_default();
        let mut verified = Vec::with_capacity(stored.len());
        for item in stored {
            if self.custom_harness_verified(&item.id)?.as_deref() == Some(item.command.as_str()) { verified.push(item); }
        }
        Ok(verified)
    }
    fn custom_harness_verified(&self, id: &str) -> Result<Option<String>, String> {
        Ok(self.capability(&custom_verified_key(id))?.and_then(|v| v.as_str().map(str::to_owned)))
    }

    pub(crate) fn worktree_config(&self) -> Result<(Option<std::path::PathBuf>, usize, Vec<std::path::PathBuf>), String> {
        let base = self.setting_value("worktrees.base_directory")?.and_then(|v| v.as_str().filter(|s| !s.is_empty()).map(std::path::PathBuf::from));
        let limit = self.setting_value("worktrees.max_parallel")?.and_then(|v| v.as_str().and_then(|s| s.parse::<usize>().ok())).filter(|n| *n > 0).unwrap_or(3);
        let projects = self.list_projects()?.into_iter().filter(|project| project.is_git).map(|project| std::path::PathBuf::from(project.root_path)).collect();
        Ok((base, limit, projects))
    }


    /// Effort values the last model probe recorded for a harness, read from its cached catalogs.
    /// An empty list means no probe has been stored, so only the base values can be validated.
    fn advertised_efforts(&self, harness: &str) -> Vec<String> {
        let Ok(conn) = self.connection() else { return Vec::new() };
        let prefix = format!("acp_models_v2:{harness}:");
        let Ok(mut statement) = conn.prepare("SELECT value FROM capability_cache WHERE substr(key, 1, length(?1)) = ?1") else { return Vec::new() };
        let Ok(rows) = statement.query_map([&prefix], |row| row.get::<_, String>(0)) else { return Vec::new() };
        let mut values: Vec<String> = Vec::new();
        for raw in rows.flatten() {
            let Ok(catalog) = serde_json::from_str::<crate::agent::ModelCatalog>(&raw) else { continue };
            if let Some(effort) = catalog.effort {
                for option in effort.options {
                    if !values.contains(&option.id) { values.push(option.id); }
                }
            }
        }
        values
    }

    /// An effort is storable when the harness advertises it; before any probe only the base values are known.
    fn effort_allowed(&self, harness: &str, effort: &str) -> bool {
        if effort == "default" { return true; }
        let advertised = self.advertised_efforts(harness);
        if advertised.is_empty() { matches!(effort, "low" | "medium" | "high") } else { advertised.iter().any(|id| id == effort) }
    }

    pub(crate) fn harness_enabled(&self, id: &str) -> Result<bool, String> {
        if id.starts_with("custom-") { return Ok(true); }
        let key = format!("harness.{id}.enabled");
        Ok(self.setting_get_with(REGISTRY, &key)?.and_then(|value| value.as_bool()).unwrap_or(true))
    }
    pub(crate) fn get_setting(&self, key: &str) -> Result<Option<Value>, String> {
        self.setting_get_with(REGISTRY, key)
    }

    fn setting_get_with(&self, registry: &[SettingDef], key: &str) -> Result<Option<Value>, String> {
        let def = validate(registry, key, None)?;
        let conn = self.connection()?;
        let row: Option<(String, String)> = conn.query_row("SELECT value_type, value FROM settings WHERE key = ?1", [key], |row| Ok((row.get(0)?, row.get(1)?))).optional().map_err(|e| e.to_string())?;
        row.map(|(kind, raw)| {
            if kind != def.value_type.name() { return Err(format!("wrong stored type for setting: {key}")); }
            let value: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
            validate(registry, key, Some(&value))?;
            Ok(value)
        }).transpose()
    }

    fn settings_get_all_with(&self, registry: &[SettingDef]) -> Result<BTreeMap<String, Value>, String> {
        let mut result = BTreeMap::new();
        for def in registry {
            if let Some(value) = self.setting_get_with(registry, def.key)? { result.insert(def.key.to_string(), value); }
        }
        Ok(result)
    }

    fn setting_set_with(&self, registry: &[SettingDef], key: &str, value: &Value) -> Result<(), String> {
        let def = validate(registry, key, Some(value))?;
        let allowed = match key {
            "routing.default_effort" => matches!(value.as_str(), Some("low" | "medium" | "high")),
            "routing.unavailable_action" => matches!(value.as_str(), Some("ask" | "fallback")),
            "settings.section" => matches!(value.as_str(), Some("General" | "Harnesses" | "Teams" | "Updates" | "GitHub" | "Worktrees" | "Keybindings" | "Routing" | "Usage")),
            "keyboard.bindings" => value.as_str().is_some_and(|raw| valid_keybindings(raw, cfg!(target_os = "macos"))),
            "general.theme" => matches!(
                value.as_str(),
                Some(
                    "system"
                        | "dark"
                        | "light"
                        | "tokyo-night"
                        | "catppuccin-mocha"
                        | "catppuccin-latte"
                        | "rose-pine-dawn"
                        | "tokyo-day"
                        | "gruvbox-light"
                        | "nord"
                        | "rose-pine"
                        | "gruvbox"
                )
            ),
            "github.default_state" => matches!(value.as_str(), Some("open" | "closed" | "all")),
            "github.default_repository" => value.as_str().is_some_and(|s| s.is_empty() || s.len() <= 160 && s.split_once('/').is_some_and(|(owner, repo)| owner.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric) && !repo.is_empty() && !matches!(repo, "." | "..") && owner.bytes().chain(repo.bytes()).all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.')))),
            "github.default_account" => value.as_str().is_some_and(|s| s.is_empty() || crate::github::account::validate_login(s).is_ok()),
            "general.font_size" => matches!(value.as_str(), Some("small" | "medium" | "large")),
            "general.project_folder" => value.as_str().is_some_and(|s| !s.contains('\0') && s.len() <= 4096),
            key if key.starts_with("harness.") && key.ends_with(".effort") => {
                let harness = &key[8..key.len() - 7];
                value.as_str().is_some_and(|effort| self.effort_allowed(harness, effort))
            }
            "general.telemetry" => value.as_bool() == Some(false),
            "general.editor" => value.as_str().is_some_and(crate::workspace::valid_editor_setting),
            "routing.auto_approve_max_tasks" | "routing.auto_approve_max_files" => value.as_str().and_then(|s| s.parse::<u32>().ok()).is_some_and(|n| n > 0),
            "general.update_channel" => matches!(value.as_str(), Some("stable" | "beta")),
            "general.update_last_check" => value.as_str().is_some_and(|s| s.len() <= 64 && (s.parse::<u64>().is_ok() || regex::Regex::new(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$").unwrap().is_match(s))),
            "general.update_skipped_version" => value.as_str().is_some_and(|s| s.len() <= 64 && (s.is_empty() || regex::Regex::new(r"^[vV]?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$").unwrap().is_match(s))),
            key if key.starts_with("harness.") && key.ends_with(".concurrency") => value.as_str().and_then(|s| s.parse::<u32>().ok()).is_some_and(|n| n > 0),
            "worktrees.base_directory" => value.as_str().is_some_and(|s| !s.contains('\0') && s.len() <= 4096 && (s.is_empty() || std::path::Path::new(s).is_absolute())),
            "worktrees.max_parallel" => value.as_str().and_then(|s| s.parse::<u32>().ok()).is_some_and(|n| n > 0),
            "harness.model_efforts" => value.as_str().filter(|s| s.len() <= 131_072).and_then(|s| serde_json::from_str::<serde_json::Map<String, Value>>(s).ok()).is_some_and(|harnesses| {
                harnesses.len() <= 32 && harnesses.iter().all(|(harness, models)| {
                    !harness.is_empty() && harness.len() <= 128 && !matches!(harness.as_str(), "__proto__" | "constructor" | "prototype") && models.as_object().is_some_and(|models| {
                        models.len() <= 256 && models.iter().all(|(model, effort)| !model.trim().is_empty() && model.len() <= 256 && !matches!(model.as_str(), "__proto__" | "constructor" | "prototype") && effort.as_str().is_some_and(|effort| self.effort_allowed(harness, effort)))
                    })
                })
            }),
            "harness.custom" => value.as_str().and_then(|s| serde_json::from_str::<Vec<crate::agent::CustomHarness>>(s).ok()).is_some_and(|items| {
                let ids: std::collections::HashSet<_> = items.iter().map(|item| &item.id).collect();
                items.len() <= 32 && ids.len() == items.len() && items.iter().all(|item| item.valid())
            }),
            _ => true,
        };
        if !allowed { return Err(format!("invalid value for setting: {key}")); }
        let raw = serde_json::to_string(value).map_err(|e| e.to_string())?;
        let query = "INSERT INTO settings (key, value_type, value) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value_type = excluded.value_type, value = excluded.value, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
        if key != "harness.custom" {
            self.connection()?.execute(query, params![key, def.value_type.name(), raw]).map_err(|e| e.to_string())?;
            return Ok(());
        }
        let items: Vec<crate::agent::CustomHarness> = serde_json::from_str(value.as_str().ok_or("Invalid custom harness configuration")?).map_err(|e| e.to_string())?;
        // A command becomes launchable only by passing the same check as a harness path override, before anything is stored.
        // Entries whose command was already verified are not run again, so removing one entry never depends on the others still working.
        for item in &items {
            if self.custom_harness_verified(&item.id)?.as_deref() == Some(item.command.as_str()) { continue; }
            crate::harness_paths::validate_path(std::path::Path::new(&item.command), crate::harness_paths::PathKind::Executable).map_err(|e| format!("custom harness {}: {e}", item.name))?;
        }
        let mut conn = self.connection()?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        {
            let previous: Option<String> = tx.query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| row.get(0)).optional().map_err(|e| e.to_string())?;
            let mut ids = std::collections::HashSet::new();
            if let Some(previous) = previous {
                let stored: String = serde_json::from_str(&previous).map_err(|e| e.to_string())?;
                let old: Vec<crate::agent::CustomHarness> = serde_json::from_str(&stored).map_err(|e| e.to_string())?;
                ids.extend(old.into_iter().map(|item| item.id));
            }
            ids.extend(items.iter().map(|item| item.id.clone()));
            for id in &ids {
                tx.execute("DELETE FROM capability_cache WHERE key = ?1", [custom_verified_key(id)]).map_err(|e| e.to_string())?;
                crate::harness_paths::invalidate_catalog(&tx, id)?;
            }
            for item in &items {
                tx.execute("INSERT INTO capability_cache (key, value) VALUES (?1, ?2)", params![custom_verified_key(&item.id), serde_json::to_string(&item.command).map_err(|e| e.to_string())?]).map_err(|e| e.to_string())?;
            }
        }
        tx.execute(query, params![key, def.value_type.name(), raw]).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }
}

impl SettingType {
    fn name(self) -> &'static str { match self { Self::Boolean => "boolean", Self::String => "string" } }
}

/// @adr ADR-0016.D5
#[tauri::command]
pub async fn settings_get_all(store: State<'_, Store>) -> Result<BTreeMap<String, Value>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.settings_get_all_with(REGISTRY)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0016.D5
#[tauri::command]
pub async fn settings_get(store: State<'_, Store>, key: String) -> Result<Option<Value>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.setting_get_with(REGISTRY, &key)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0016.D5
#[tauri::command]
pub async fn settings_set(store: State<'_, Store>, key: String, value: Value) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.setting_set(&key, &value)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0038.D3
#[derive(Clone, Debug, Default, serde::Deserialize, serde::Serialize)]
pub struct ProjectSettings {
    pub harness: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub team: Option<String>,
    pub worktree: bool,
    /// Branch new task worktrees start from; `None` means origin/main. @adr ADR-0065.D1
    #[serde(default)]
    pub source_branch: Option<String>,
    /// Logged-in `gh` account this project runs as; `None` uses the BentoBox default. @adr ADR-0075.D1
    #[serde(default)]
    pub github_account: Option<String>,
}

impl Store {
    fn project_settings_get(&self, project_id: i64) -> Result<Option<ProjectSettings>, String> {
        let conn = self.connection()?;
        let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1)", [project_id], |row| row.get(0)).map_err(|e| e.to_string())?;
        if !exists { return Err("project not found".into()); }
        conn.query_row("SELECT harness, model, effort, team, worktree, source_branch, github_account FROM project_settings WHERE project_id = ?1", [project_id], |row| Ok(ProjectSettings { harness: row.get(0)?, model: row.get(1)?, effort: row.get(2)?, team: row.get(3)?, worktree: row.get(4)?, source_branch: row.get(5)?, github_account: row.get(6)? })).optional().map_err(|e| e.to_string())
    }

    /// The project's configured worktree Source branch, if any.
    /// @adr ADR-0065.D1
    pub(crate) fn project_source_branch(&self, project_id: i64) -> Result<Option<String>, String> {
        Ok(self.project_settings_get(project_id)?.and_then(|settings| settings.source_branch))
    }

    /// The Source branch configured for the project that owns a session.
    /// @adr ADR-0065.D1
    pub(crate) fn session_source_branch(&self, session_id: i64) -> Result<Option<String>, String> {
        let project: Option<i64> = self.connection()?.query_row("SELECT project_id FROM sessions WHERE id = ?1", [session_id], |row| row.get(0)).optional().map_err(|e| e.to_string())?.flatten();
        match project { Some(id) => self.project_source_branch(id), None => Ok(None) }
    }

    fn project_settings_set(&self, project_id: i64, settings: &ProjectSettings) -> Result<(), String> {
        let conn = self.connection()?;
        let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1)", [project_id], |row| row.get(0)).map_err(|e| e.to_string())?;
        if !exists { return Err("project not found".into()); }
        if settings.effort.as_deref().is_some_and(|value| !matches!(value, "low" | "medium" | "high")) { return Err("invalid project effort".into()); }
        if let Some(harness) = &settings.harness {
            if harness.trim().is_empty() { return Err("invalid project harness: cannot be empty".into()); }
            if crate::agent::CapabilityRegistry::get(harness).is_none() { return Err(format!("unknown harness: {harness}")); }
        }
        if let Some(model) = &settings.model {
            if model.trim().is_empty() { return Err("invalid project model: cannot be empty".into()); }
        }
        if let Some(team) = &settings.team {
            if team.trim().is_empty() { return Err("invalid project team: cannot be empty".into()); }
            let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM teams WHERE id = ?1)", [team], |row| row.get(0)).map_err(|e| e.to_string())?;
            if !exists { return Err(format!("unknown team: {team}")); }
        }
        let source_branch = settings.source_branch.as_deref().map(str::trim).filter(|value| !value.is_empty());
        if let Some(branch) = source_branch { crate::workspace::validate_source_branch(branch)?; }
        let github_account = settings.github_account.as_deref().map(str::trim).filter(|value| !value.is_empty());
        if let Some(login) = github_account { crate::github::account::validate_login(login)?; }
        conn.execute("INSERT INTO project_settings (project_id, harness, model, effort, team, worktree, source_branch, github_account) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT(project_id) DO UPDATE SET harness=excluded.harness, model=excluded.model, effort=excluded.effort, team=excluded.team, worktree=excluded.worktree, source_branch=excluded.source_branch, github_account=excluded.github_account", params![project_id, settings.harness, settings.model, settings.effort, settings.team, settings.worktree, source_branch, github_account]).map_err(|e| e.to_string())?;
        Ok(())
    }
}

/// @adr ADR-0038.D3
#[tauri::command]
pub async fn project_settings_get(store: State<'_, Store>, project_id: i64) -> Result<Option<ProjectSettings>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.project_settings_get(project_id)).await.map_err(|e| e.to_string())?
}

/// @adr ADR-0038.D3
#[tauri::command]
pub async fn project_settings_set(store: State<'_, Store>, project_id: i64, settings: ProjectSettings) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || store.project_settings_set(project_id, &settings)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "settings_test.rs"]
mod tests;

#[cfg(test)]
#[path = "harness_enablement_test.rs"]
mod harness_enablement_tests;
