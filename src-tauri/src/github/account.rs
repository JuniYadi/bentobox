// @adr ADR-0075.D1
// @adr ADR-0075.D2
//! Runs `gh` as a chosen logged-in account without switching the global account and without
//! exposing a token: each account gets a BentoBox-managed `GH_CONFIG_DIR` whose `hosts.yml` marks
//! that account active. Tokens stay in the OS keyring.

use crate::db::Store;
use rusqlite::OptionalExtension;
use std::path::{Path, PathBuf};

const HOST: &str = "github.com";

/// A GitHub login is 1-39 ASCII alphanumerics or hyphens (also keeps it safe as a folder name).
/// @adr ADR-0075.D1
pub(crate) fn validate_login(login: &str) -> Result<(), String> {
    let ok = !login.is_empty() && login.len() <= 39 && !login.starts_with('-')
        && login.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    if ok { Ok(()) } else { Err(format!("invalid GitHub account: {login}")) }
}

/// Logins listed under `users:` of the github.com block.
/// @adr ADR-0075.D1
pub(crate) fn hosts_users(hosts: &str) -> Vec<String> {
    let mut in_host = false;
    let mut in_users = false;
    let mut users = Vec::new();
    for line in hosts.lines() {
        if !line.starts_with(' ') && !line.trim().is_empty() { in_host = line.trim_end() == format!("{HOST}:"); in_users = false; continue; }
        if !in_host { continue; }
        let indent = line.len() - line.trim_start().len();
        let text = line.trim();
        if indent == 4 { in_users = text == "users:"; continue; }
        if in_users && indent == 8 { if let Some(name) = text.strip_suffix(':').or_else(|| text.split(':').next()) { users.push(name.trim().to_string()); } }
    }
    users
}

/// True when any token is stored inline instead of in the keyring.
/// @adr ADR-0075.D1
pub(crate) fn has_inline_token(hosts: &str) -> bool {
    hosts.lines().any(|line| line.trim_start().starts_with("oauth_token:"))
}

/// Copy of `hosts` with the github.com active `user:` set to `login`.
/// @adr ADR-0075.D1
pub(crate) fn hosts_with_active(hosts: &str, login: &str) -> Result<String, String> {
    validate_login(login)?;
    if has_inline_token(hosts) { return Err("gh stores a token inline in hosts.yml".into()); }
    if !hosts_users(hosts).iter().any(|user| user == login) { return Err(format!("{login} is not logged in to gh")); }
    let mut in_host = false;
    let mut replaced = false;
    let mut out: Vec<String> = hosts.lines().map(|line| {
        if !line.starts_with(' ') && !line.trim().is_empty() { in_host = line.trim_end() == format!("{HOST}:"); }
        if in_host && line.starts_with("    user:") && !replaced { replaced = true; return format!("    user: {login}"); }
        line.to_string()
    }).collect();
    if !replaced { return Err("gh hosts.yml has no active user".into()); }
    out.push(String::new());
    Ok(out.join("\n"))
}

/// The user's real `gh` config folder.
/// @adr ADR-0075.D1
pub(crate) fn gh_source_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("GH_CONFIG_DIR").filter(|v| !v.is_empty()) { return Some(PathBuf::from(dir)); }
    if let Some(dir) = std::env::var_os("XDG_CONFIG_HOME").filter(|v| !v.is_empty()) { return Some(PathBuf::from(dir).join("gh")); }
    std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config").join("gh"))
}

/// (Re)builds `<base>/<login>` from the real config and returns it. No token is ever written.
/// @adr ADR-0075.D1
pub(crate) fn prepare_config_dir(source: &Path, base: &Path, login: &str) -> Result<PathBuf, String> {
    let hosts = std::fs::read_to_string(source.join("hosts.yml")).map_err(|e| e.to_string())?;
    let rewritten = hosts_with_active(&hosts, login)?;
    let dir = base.join(login);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("hosts.yml"), rewritten).map_err(|e| e.to_string())?;
    match std::fs::read(source.join("config.yml")) {
        Ok(config) => std::fs::write(dir.join("config.yml"), config).map_err(|e| e.to_string())?,
        Err(_) => { let _ = std::fs::remove_file(dir.join("config.yml")); }
    }
    Ok(dir)
}

/// Project account, else the BentoBox default, else `None` (gh keeps its active account).
/// @adr ADR-0075.D1
pub(crate) fn resolve_account(project: Option<&str>, default: Option<&str>) -> Option<String> {
    [project, default].into_iter().flatten().map(str::trim).find(|v| !v.is_empty()).map(String::from)
}

/// Environment (`GH_CONFIG_DIR`, `BENTOBOX_GH_ACCOUNT`) that makes `gh` run as `account`; empty
/// when it cannot be done safely, so `gh` falls back to its active account.
/// @adr ADR-0075.D1
pub(crate) fn account_env(source: Option<&Path>, base: Option<&Path>, account: Option<&str>) -> Vec<(String, String)> {
    let (Some(source), Some(base), Some(account)) = (source, base, account) else { return vec![] };
    match prepare_config_dir(source, &base.join("gh-accounts"), account) {
        Ok(dir) => vec![("GH_CONFIG_DIR".into(), dir.to_string_lossy().into_owned()), ("BENTOBOX_GH_ACCOUNT".into(), account.into())],
        Err(_) => vec![],
    }
}

impl Store {
    fn data_dir(&self) -> Option<PathBuf> {
        let conn = self.connection().ok()?;
        conn.path().and_then(|p| Path::new(p).parent().map(Path::to_path_buf))
    }

    fn default_github_account(&self) -> Option<String> {
        self.setting_value("github.default_account").ok().flatten().and_then(|v| v.as_str().map(String::from))
    }

    fn project_github_account(&self, project_id: i64) -> Option<String> {
        let conn = self.connection().ok()?;
        conn.query_row("SELECT github_account FROM project_settings WHERE project_id = ?1", [project_id], |row| row.get::<_, Option<String>>(0)).optional().ok().flatten().flatten()
    }

    /// `gh` environment for a project id (None = no project, default account only).
    /// @adr ADR-0075.D1
    pub(crate) fn gh_env_for_project(&self, project_id: Option<i64>) -> Vec<(String, String)> {
        let project = project_id.and_then(|id| self.project_github_account(id));
        let account = resolve_account(project.as_deref(), self.default_github_account().as_deref());
        account_env(gh_source_dir().as_deref(), self.data_dir().as_deref(), account.as_deref())
    }

    /// `gh` environment for the project that owns a session.
    /// @adr ADR-0075.D1
    pub(crate) fn gh_env_for_session(&self, session_id: i64) -> Vec<(String, String)> {
        let project = self.connection().ok().and_then(|conn| conn.query_row("SELECT project_id FROM sessions WHERE id = ?1", [session_id], |row| row.get::<_, Option<i64>>(0)).optional().ok().flatten().flatten());
        self.gh_env_for_project(project)
    }

    /// `gh` environment for a project root (or a path inside the registered root).
    /// @adr ADR-0075.D1
    pub(crate) fn gh_env_for_path(&self, path: Option<&str>) -> Vec<(String, String)> {
        let project = path.and_then(|path| {
            let conn = self.connection().ok()?;
            conn.query_row("SELECT id FROM projects WHERE root_path = ?1 OR ?1 LIKE root_path || '/%' ORDER BY length(root_path) DESC LIMIT 1", [path], |row| row.get::<_, i64>(0)).optional().ok().flatten()
        });
        self.gh_env_for_project(project)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOSTS: &str = "github.com:\n    git_protocol: https\n    users:\n        JuniYadi:\n        work-acct:\n    user: JuniYadi\n";

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("bentobox-gh-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn adr_0075_d1_resolution_order_is_project_then_default_then_none() {
        assert_eq!(resolve_account(Some("a"), Some("b")).as_deref(), Some("a"));
        assert_eq!(resolve_account(None, Some("b")).as_deref(), Some("b"));
        assert_eq!(resolve_account(Some(" "), Some("b")).as_deref(), Some("b"));
        assert_eq!(resolve_account(None, None), None);
    }

    #[test]
    fn adr_0075_d1_only_the_active_user_line_changes() {
        assert_eq!(hosts_users(HOSTS), vec!["JuniYadi", "work-acct"]);
        let out = hosts_with_active(HOSTS, "work-acct").unwrap();
        assert_eq!(out, HOSTS.replace("    user: JuniYadi", "    user: work-acct"));
        assert!(hosts_with_active(HOSTS, "stranger").is_err());
    }

    #[test]
    fn adr_0075_d1_inline_token_is_refused() {
        let hosts = "github.com:\n    users:\n        a:\n            oauth_token: secret\n    user: a\n";
        assert!(has_inline_token(hosts));
        assert!(hosts_with_active(hosts, "a").is_err());
    }

    #[test]
    fn adr_0075_d1_generated_files_and_env_hold_no_token() {
        let (src, base) = (temp("src"), temp("base"));
        std::fs::write(src.join("hosts.yml"), HOSTS).unwrap();
        std::fs::write(src.join("config.yml"), "editor: vim\n").unwrap();
        let env = account_env(Some(&src), Some(&base), Some("work-acct"));
        assert_eq!(env.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>(), vec!["GH_CONFIG_DIR", "BENTOBOX_GH_ACCOUNT"]);
        let dir = PathBuf::from(&env[0].1);
        assert!(std::fs::read_to_string(dir.join("hosts.yml")).unwrap().contains("user: work-acct"));
        assert_eq!(std::fs::read_to_string(dir.join("config.yml")).unwrap(), "editor: vim\n");
        assert!(env.iter().all(|(k, _)| k != "GH_TOKEN" && k != "GITHUB_TOKEN"));
    }

    #[test]
    fn adr_0075_d1_unknown_account_or_inline_token_falls_back_to_empty_env() {
        let (src, base) = (temp("src2"), temp("base2"));
        std::fs::write(src.join("hosts.yml"), HOSTS).unwrap();
        assert!(account_env(Some(&src), Some(&base), Some("stranger")).is_empty());
        assert!(account_env(Some(&src), Some(&base), None).is_empty());
        assert!(validate_login("../evil").is_err());
    }
}
