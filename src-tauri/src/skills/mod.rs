// @adr ADR-0085.D5
//! Skills library: SKILL.md folders in `<app_data_dir>/skills/` and `<project>/.bentobox/skills/`.

use crate::db::Store;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};
use tauri::State;

#[derive(Debug, Clone)]
pub struct SkillLibrary {
    pub data_dir: PathBuf,
}

impl SkillLibrary {
    pub fn new(data_dir: PathBuf) -> Self {
        Self { data_dir }
    }

    pub fn user_skills_dir(&self) -> PathBuf {
        self.data_dir.join("skills")
    }

    pub fn project_skills_dir(project_root: &Path) -> PathBuf {
        project_root.join(".bentobox").join("skills")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SkillSummary {
    pub name: String,
    pub description: String,
    pub scope: String,
    pub folder_name: String,
    pub overrides_user: bool,
    pub files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SkillDetail {
    pub name: String,
    pub description: String,
    pub scope: String,
    pub folder_name: String,
    pub body: String,
    pub raw_markdown: String,
    pub files: Vec<String>,
}

#[derive(Debug, Clone)]
struct LoadedSkill {
    summary: SkillSummary,
    folder_path: PathBuf,
    body: String,
    raw_markdown: String,
}

/// Parses YAML frontmatter (`--- ... ---`) for `name` and `description` and returns `(name, description, body)`.
pub fn parse_skill_markdown(raw: &str, fallback_name: &str) -> (String, String, String) {
    let normalized = raw.replace("\r\n", "\n");
    if let Some(after_open) = normalized.strip_prefix("---\n") {
        if let Some(end_idx) = after_open.find("\n---\n").or_else(|| after_open.find("\n---")) {
            let frontmatter = &after_open[..end_idx];
            let rest = &after_open[end_idx + 4..];
            let body = rest.strip_prefix('\n').unwrap_or(rest).to_string();
            let mut name = String::new();
            let mut description = String::new();
            for line in frontmatter.lines() {
                if let Some((k, v)) = line.split_once(':') {
                    let key = k.trim();
                    let val = v.trim().trim_matches('"').trim_matches('\'').to_string();
                    match key {
                        "name" if !val.is_empty() => name = val,
                        "description" => description = val,
                        _ => {}
                    }
                }
            }
            if name.is_empty() {
                name = fallback_name.to_string();
            }
            return (name, description, body);
        }
    }
    (fallback_name.to_string(), String::new(), normalized)
}

fn collect_skill_files(dir: &Path, base: &Path, out: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_skill_files(&path, base, out);
        } else if path.is_file() {
            if let Ok(rel) = path.strip_prefix(base) {
                let s = rel.to_string_lossy().replace('\\', "/");
                if s != "SKILL.md" {
                    out.push(s);
                }
            }
        }
    }
}

fn scan_skills_dir(dir: &Path, scope: &str) -> Vec<LoadedSkill> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let folder_path = entry.path();
        if !folder_path.is_dir() {
            continue;
        }
        let skill_md = folder_path.join("SKILL.md");
        if !skill_md.is_file() {
            continue;
        }
        let Ok(raw_markdown) = std::fs::read_to_string(&skill_md) else {
            continue;
        };
        let folder_name = folder_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("skill")
            .to_string();
        let (name, description, body) = parse_skill_markdown(&raw_markdown, &folder_name);
        let mut files = Vec::new();
        collect_skill_files(&folder_path, &folder_path, &mut files);
        files.sort();
        out.push(LoadedSkill {
            summary: SkillSummary {
                name,
                description,
                scope: scope.to_string(),
                folder_name,
                overrides_user: false,
                files,
            },
            folder_path,
            body,
            raw_markdown,
        });
    }
    out
}

fn resolve_skills_map(data_dir: &Path, project_root: Option<&Path>) -> BTreeMap<String, LoadedSkill> {
    let mut map = BTreeMap::new();
    let user_dir = data_dir.join("skills");
    for skill in scan_skills_dir(&user_dir, "user") {
        map.insert(skill.summary.name.clone(), skill);
    }
    if let Some(root) = project_root {
        let proj_dir = SkillLibrary::project_skills_dir(root);
        for mut skill in scan_skills_dir(&proj_dir, "project") {
            if map.contains_key(&skill.summary.name) {
                skill.summary.overrides_user = true;
            }
            map.insert(skill.summary.name.clone(), skill);
        }
    }
    map
}

pub fn list_skills(data_dir: &Path, project_root: Option<&Path>) -> Vec<SkillSummary> {
    resolve_skills_map(data_dir, project_root)
        .into_values()
        .map(|s| s.summary)
        .collect()
}

pub fn read_skill_file(
    data_dir: &Path,
    project_root: Option<&Path>,
    name: &str,
    file: Option<&str>,
) -> Result<String, String> {
    let map = resolve_skills_map(data_dir, project_root);
    let skill = map
        .get(name)
        .ok_or_else(|| format!("skill '{name}' not found"))?;
    match file.map(str::trim).filter(|f| !f.is_empty()) {
        None | Some("SKILL.md") => Ok(skill.body.clone()),
        Some(rel) => {
            let rel_path = Path::new(rel);
            if rel_path.is_absolute()
                || rel_path
                    .components()
                    .any(|c| matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_)))
            {
                return Err("invalid skill file path".to_string());
            }
            let target = skill.folder_path.join(rel_path);
            let canonical_folder = skill
                .folder_path
                .canonicalize()
                .map_err(|e| e.to_string())?;
            let canonical_target = target
                .canonicalize()
                .map_err(|_| format!("file '{rel}' not found in skill '{name}'"))?;
            if !canonical_target.starts_with(&canonical_folder) {
                return Err("invalid skill file path".to_string());
            }
            std::fs::read_to_string(&canonical_target).map_err(|e| e.to_string())
        }
    }
}

pub fn get_skill_detail(
    data_dir: &Path,
    project_root: Option<&Path>,
    name: &str,
) -> Result<SkillDetail, String> {
    let map = resolve_skills_map(data_dir, project_root);
    let skill = map
        .get(name)
        .ok_or_else(|| format!("skill '{name}' not found"))?;
    Ok(SkillDetail {
        name: skill.summary.name.clone(),
        description: skill.summary.description.clone(),
        scope: skill.summary.scope.clone(),
        folder_name: skill.summary.folder_name.clone(),
        body: skill.body.clone(),
        raw_markdown: skill.raw_markdown.clone(),
        files: skill.summary.files.clone(),
    })
}

fn sanitize_folder_name(name: &str) -> Result<String, String> {
    let folder: String = name
        .trim()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let trimmed = folder.trim_matches('-').to_string();
    if trimmed.is_empty() {
        return Err("skill name must contain alphanumeric characters".to_string());
    }
    Ok(trimmed)
}

pub fn save_skill(
    data_dir: &Path,
    project_root: Option<&Path>,
    scope: &str,
    name: &str,
    description: &str,
    body: &str,
) -> Result<SkillSummary, String> {
    let trimmed_name = name.trim();
    if trimmed_name.is_empty() {
        return Err("skill name is required".to_string());
    }
    let base_dir = match scope {
        "user" => data_dir.join("skills"),
        "project" => {
            let root = project_root.ok_or_else(|| "project root is required for project skills".to_string())?;
            SkillLibrary::project_skills_dir(root)
        }
        other => return Err(format!("unknown skill scope '{other}'")),
    };
    let folder_name = sanitize_folder_name(trimmed_name)?;
    let skill_dir = base_dir.join(&folder_name);
    std::fs::create_dir_all(&skill_dir).map_err(|e| e.to_string())?;
    let content = format!(
        "---\nname: {trimmed_name}\ndescription: {}\n---\n\n{}",
        description.trim(),
        body.trim_start_matches('\n')
    );
    std::fs::write(skill_dir.join("SKILL.md"), content).map_err(|e| e.to_string())?;

    list_skills(data_dir, project_root)
        .into_iter()
        .find(|s| s.name == trimmed_name)
        .ok_or_else(|| "failed to reload saved skill".into())
}

pub fn delete_skill(
    data_dir: &Path,
    project_root: Option<&Path>,
    scope: &str,
    folder_name: &str,
) -> Result<(), String> {
    let safe_folder = sanitize_folder_name(folder_name)?;
    let base_dir = match scope {
        "user" => data_dir.join("skills"),
        "project" => {
            let root = project_root.ok_or_else(|| "project root is required for project skills".to_string())?;
            SkillLibrary::project_skills_dir(root)
        }
        other => return Err(format!("unknown skill scope '{other}'")),
    };
    let target = base_dir.join(safe_folder);
    if target.exists() {
        std::fs::remove_dir_all(target).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SkillCatalogEntry {
    pub package_ref: String,
    pub skill_name: String,
    pub source: String,
    pub installs: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SkillHarnessStatus {
    pub harness: String,
    pub display_name: String,
    pub supported: Option<bool>,
    pub reason: String,
}

fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for next in chars.by_ref() {
                    if next.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Parses output from `npx skills find <query>` into structured catalog entries.
pub fn parse_npx_skills_find_output(raw: &str) -> Vec<SkillCatalogEntry> {
    let clean = strip_ansi(raw);
    let mut entries = Vec::new();
    let mut current: Option<SkillCatalogEntry> = None;

    for line in clean.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("Install with ") {
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix('└').or_else(|| trimmed.strip_prefix("|-")) {
            let url = rest.trim().to_string();
            if let Some(mut entry) = current.take() {
                entry.url = url;
                entries.push(entry);
            }
            continue;
        }
        // Format: `owner/repo@skill 985.3K installs`
        if let Some((pkg_part, installs_part)) = trimmed.split_once(char::is_whitespace) {
            if let Some((source, skill_name)) = pkg_part.split_once('@') {
                if let Some(prev) = current.take() {
                    entries.push(prev);
                }
                current = Some(SkillCatalogEntry {
                    package_ref: pkg_part.to_string(),
                    skill_name: skill_name.to_string(),
                    source: source.to_string(),
                    installs: installs_part.trim().to_string(),
                    url: String::new(),
                });
            }
        } else if let Some((source, skill_name)) = trimmed.split_once('@') {
            if let Some(prev) = current.take() {
                entries.push(prev);
            }
            current = Some(SkillCatalogEntry {
                package_ref: trimmed.to_string(),
                skill_name: skill_name.to_string(),
                source: source.to_string(),
                installs: String::new(),
                url: String::new(),
            });
        }
    }
    if let Some(prev) = current.take() {
        entries.push(prev);
    }
    entries
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in std::fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let target = dst.join(entry.file_name());
        if path.is_dir() {
            copy_dir_recursive(&path, &target)?;
        } else if path.is_file() {
            std::fs::copy(&path, &target).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn find_skill_folders(root: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if path.join("SKILL.md").is_file() {
                out.push(path);
            } else {
                find_skill_folders(&path, out);
            }
        }
    }
}

pub fn check_harness_compatibility(store: &Store) -> Result<Vec<SkillHarnessStatus>, String> {
    let overrides = store.harness_overrides()?;
    let path = std::env::var_os("PATH").unwrap_or_default();
    let detected = crate::agent::CapabilityRegistry::detect(&path, &overrides);
    let mut out = Vec::with_capacity(detected.len());
    for item in detected {
        let cap = store.capability(&format!("acp:{}", item.capabilities.harness_id))?;
        let http_cap = cap.as_ref().and_then(|val| {
            val.get("mcpCapabilities")
                .and_then(|m| m.get("http"))
                .and_then(serde_json::Value::as_bool)
                .or_else(|| {
                    val.get("mcp_capabilities")
                        .and_then(|m| m.get("http"))
                        .and_then(serde_json::Value::as_bool)
                })
        });
        let reason = match http_cap {
            Some(true) => "Supported (advertises mcpCapabilities.http)".to_string(),
            Some(false) => "Unavailable (does not advertise mcpCapabilities.http)".to_string(),
            None => "Not yet probed (start a session with this harness to check)".to_string(),
        };
        out.push(SkillHarnessStatus {
            harness: item.capabilities.harness_id,
            display_name: item.capabilities.display_name,
            supported: http_cap,
            reason,
        });
    }
    Ok(out)
}

// --- Tauri Commands ---

#[tauri::command]
pub async fn skills_catalog_search(query: String) -> Result<Vec<SkillCatalogEntry>, String> {
    let q = query.trim().to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = crate::background_command("npx");
        cmd.args(["-y", "skills", "find"]);
        if !q.is_empty() {
            cmd.arg(&q);
        }
        cmd.env("NO_COLOR", "1");
        let output = cmd
            .output()
            .map_err(|e| format!("failed to run 'npx skills find': {e}"))?;
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        if !output.status.success() && stdout.trim().is_empty() {
            return Err(format!("skills search failed: {}", crate::db::sanitize_log_text(stderr.trim())));
        }
        Ok(parse_npx_skills_find_output(&stdout))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn skills_catalog_install(
    library: State<'_, SkillLibrary>,
    scope: String,
    project_path: Option<String>,
    package_ref: String,
) -> Result<Vec<SkillSummary>, String> {
    let data_dir = library.data_dir.clone();
    let pkg = package_ref.trim().to_string();
    if pkg.is_empty() {
        return Err("package reference is required".to_string());
    }
    let dest_base = match scope.as_str() {
        "user" => data_dir.join("skills"),
        "project" => {
            let root = project_path
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .map(Path::new)
                .ok_or_else(|| "project path is required for project skills".to_string())?;
            SkillLibrary::project_skills_dir(root)
        }
        other => return Err(format!("unknown skill scope '{other}'")),
    };

    tauri::async_runtime::spawn_blocking(move || {
        let tmp = std::env::temp_dir().join(format!("bentobox-skill-install-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
        let output = crate::background_command("npx")
            .args(["-y", "skills", "add", &pkg, "-y"])
            .env("NO_COLOR", "1")
            .current_dir(&tmp)
            .output()
            .map_err(|e| format!("failed to run 'npx skills add': {e}"))?;

        let mut found = Vec::new();
        find_skill_folders(&tmp, &mut found);
        if found.is_empty() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let _ = std::fs::remove_dir_all(&tmp);
            return Err(format!(
                "no SKILL.md found after installing '{pkg}': {}",
                crate::db::sanitize_log_text(stderr.trim())
            ));
        }

        std::fs::create_dir_all(&dest_base).map_err(|e| e.to_string())?;
        for folder in found {
            if let Some(name) = folder.file_name() {
                copy_dir_recursive(&folder, &dest_base.join(name))?;
            }
        }
        let _ = std::fs::remove_dir_all(&tmp);
        let proj = project_path.as_deref().filter(|s| !s.trim().is_empty()).map(Path::new);
        Ok(list_skills(&data_dir, proj))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn skills_harness_compatibility(store: State<'_, Store>) -> Result<Vec<SkillHarnessStatus>, String> {
    check_harness_compatibility(store.inner())
}

#[tauri::command]
pub fn skills_list(library: State<'_, SkillLibrary>, project_path: Option<String>) -> Vec<SkillSummary> {
    let proj = project_path.as_deref().filter(|s| !s.trim().is_empty()).map(Path::new);
    list_skills(&library.data_dir, proj)
}

#[tauri::command]
pub fn skills_get(
    library: State<'_, SkillLibrary>,
    project_path: Option<String>,
    name: String,
) -> Result<SkillDetail, String> {
    let proj = project_path.as_deref().filter(|s| !s.trim().is_empty()).map(Path::new);
    get_skill_detail(&library.data_dir, proj, &name)
}

#[tauri::command]
pub fn skills_save(
    library: State<'_, SkillLibrary>,
    project_path: Option<String>,
    scope: String,
    name: String,
    description: String,
    body: String,
) -> Result<SkillSummary, String> {
    let proj = project_path.as_deref().filter(|s| !s.trim().is_empty()).map(Path::new);
    save_skill(&library.data_dir, proj, &scope, &name, &description, &body)
}

#[tauri::command]
pub fn skills_delete(
    library: State<'_, SkillLibrary>,
    project_path: Option<String>,
    scope: String,
    folder_name: String,
) -> Result<(), String> {
    let proj = project_path.as_deref().filter(|s| !s.trim().is_empty()).map(Path::new);
    delete_skill(&library.data_dir, proj, &scope, &folder_name)
}

#[cfg(test)]
#[path = "skills_test.rs"]
mod tests;
