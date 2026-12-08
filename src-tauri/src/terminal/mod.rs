// @adr ADR-0074.D1 @adr ADR-0074.D2 @adr ADR-0074.D3
//! Interactive terminals for the right panel. Each tab owns one PTY running either the user's
//! login shell in the project directory or the system `ssh` to a host from `~/.ssh/config`.
//! Closing the tab (or quitting the app) kills the child, so no shell or ssh session outlives it.

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter, State};

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

impl Session {
    fn kill(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default, Clone)]
pub struct Terminals(Arc<Mutex<HashMap<String, Session>>>);

impl Terminals {
    /// Kills every open terminal; called when the app exits.
    pub fn shutdown(&self) {
        if let Ok(mut all) = self.0.lock() {
            for (_, mut session) in all.drain() {
                session.kill();
            }
        }
    }
}

/// Host aliases from an ssh config, skipping wildcard and negated patterns. Follows simple
/// `Include` lines relative to `~/.ssh`.
pub(crate) fn parse_hosts(config: &str, base: &Path, depth: u8, out: &mut Vec<String>) {
    for line in config.lines() {
        let line = line.trim();
        let mut parts = line.splitn(2, |c: char| c.is_whitespace() || c == '=');
        let key = parts.next().unwrap_or("").to_ascii_lowercase();
        let value = parts.next().unwrap_or("").trim().trim_start_matches('=').trim();
        if key == "host" {
            for alias in value.split_whitespace() {
                let alias = alias.trim_matches('"');
                if !alias.is_empty()
                    && !alias.contains(['*', '?', '!'])
                    && !out.iter().any(|existing| existing == alias)
                {
                    out.push(alias.to_string());
                }
            }
        } else if key == "include" && depth < 4 {
            for pattern in value.split_whitespace() {
                let pattern = pattern.trim_matches('"');
                let path = if let Some(rest) = pattern.strip_prefix("~/") {
                    dirs_home().map(|home| home.join(rest))
                } else if Path::new(pattern).is_absolute() {
                    Some(PathBuf::from(pattern))
                } else {
                    Some(base.join(pattern))
                };
                let Some(path) = path else { continue };
                let mut files = Vec::new();
                if let Some(name) = path.file_name().and_then(|n| n.to_str()).filter(|n| n.contains('*')) {
                    let prefix = name.split('*').next().unwrap_or("");
                    if let Some(dir) = path.parent() {
                        if let Ok(read) = std::fs::read_dir(dir) {
                            files.extend(read.flatten().map(|e| e.path()).filter(|p| {
                                p.is_file() && p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with(prefix))
                            }));
                        }
                    }
                    files.sort();
                } else {
                    files.push(path);
                }
                for file in files {
                    if let Ok(text) = std::fs::read_to_string(&file) {
                        parse_hosts(&text, base, depth + 1, out);
                    }
                }
            }
        }
    }
}

fn dirs_home() -> Option<PathBuf> {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from)
}

/// Hosts are passed to `ssh` as an argument, so reject anything that could be read as an option.
fn valid_host(host: &str) -> bool {
    !host.is_empty() && !host.starts_with('-') && host.chars().all(|c| c.is_ascii_alphanumeric() || "._-@:".contains(c))
}

#[tauri::command]
pub fn terminal_ssh_hosts() -> Vec<String> {
    let Some(home) = dirs_home() else { return Vec::new() };
    let ssh_dir = home.join(".ssh");
    let mut hosts = Vec::new();
    if let Ok(text) = std::fs::read_to_string(ssh_dir.join("config")) {
        parse_hosts(&text, &ssh_dir, 0, &mut hosts);
    }
    hosts
}

#[tauri::command]
pub fn terminal_open(
    app: AppHandle,
    state: State<'_, Terminals>,
    id: String,
    cwd: Option<String>,
    host: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let pair = native_pty_system()
        .openpty(PtySize { rows: rows.max(1), cols: cols.max(1), pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())?;
    let mut cmd = match host.as_deref() {
        Some(host) => {
            if !valid_host(host) {
                return Err("Invalid SSH host".into());
            }
            let mut cmd = CommandBuilder::new("ssh");
            cmd.arg(host);
            cmd
        }
        None => {
            let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
            let mut cmd = CommandBuilder::new(shell);
            cmd.arg("-l");
            cmd
        }
    };
    cmd.env("TERM", "xterm-256color");
    if let Some(dir) = cwd.filter(|dir| Path::new(dir).is_dir()) {
        cmd.cwd(dir);
    }
    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    // Replace any stale session with the same id (e.g. after a webview reload).
    if let Some(mut old) = state.0.lock().map_err(|e| e.to_string())?.insert(
        id.clone(),
        Session { master: pair.master, writer, child },
    ) {
        old.kill();
    }

    let sessions = state.0.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        let mut pending: Vec<u8> = Vec::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    pending.extend_from_slice(&buf[..n]);
                    let valid = match std::str::from_utf8(&pending) {
                        Ok(_) => pending.len(),
                        Err(e) if e.error_len().is_none() => e.valid_up_to(),
                        Err(_) => pending.len(),
                    };
                    let chunk: Vec<u8> = pending.drain(..valid).collect();
                    let _ = app.emit(&format!("terminal-output:{id}"), String::from_utf8_lossy(&chunk).into_owned());
                }
            }
        }
        // The child ended on its own (exit, ssh dropped): reap it and tell the tab.
        if let Ok(mut all) = sessions.lock() {
            if let Some(mut session) = all.remove(&id) {
                session.kill();
            }
        }
        let _ = app.emit(&format!("terminal-exit:{id}"), ());
    });
    Ok(())
}

#[tauri::command]
pub fn terminal_write(state: State<'_, Terminals>, id: String, data: String) -> Result<(), String> {
    let mut all = state.0.lock().map_err(|e| e.to_string())?;
    let session = all.get_mut(&id).ok_or("Terminal is closed")?;
    session.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
    session.writer.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn terminal_resize(state: State<'_, Terminals>, id: String, cols: u16, rows: u16) -> Result<(), String> {
    let all = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(session) = all.get(&id) {
        session
            .master
            .resize(PtySize { rows: rows.max(1), cols: cols.max(1), pixel_width: 0, pixel_height: 0 })
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn terminal_close(state: State<'_, Terminals>, id: String) {
    if let Ok(mut all) = state.0.lock() {
        if let Some(mut session) = all.remove(&id) {
            session.kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_concrete_hosts_only() {
        let mut hosts = Vec::new();
        parse_hosts("Host *\n  User x\nHost prod staging !bad\nHost web-?\nhost=db\n", Path::new("/nonexistent"), 0, &mut hosts);
        assert_eq!(hosts, vec!["prod", "staging", "db"]);
    }

    #[test]
    fn rejects_option_like_hosts() {
        assert!(!valid_host("-oProxyCommand=x"));
        assert!(!valid_host("a b"));
        assert!(valid_host("user@host.example:22"));
    }
}
