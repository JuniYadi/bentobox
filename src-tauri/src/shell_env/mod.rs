// @adr ADR-0023.D1
//! Apps launched from Finder, the Dock or a desktop launcher inherit a minimal `PATH`, so harness
//! binaries installed in `~/.local/bin`, Homebrew or nvm are not found. Importing the login shell's
//! `PATH` once at startup fixes harness detection, auth checks and the runner together, because all
//! three read the process `PATH`.

use std::{
    ffi::{OsStr, OsString},
    io::Read,
    path::PathBuf,
    process::{Command, Stdio},
    sync::mpsc,
    time::Duration,
};

const MARK: &str = "__BENTOBOX_PATH__";
const TIMEOUT: Duration = Duration::from_secs(5);

/// Returns the login shell's `PATH` directories first, then any directory of `current` not already
/// listed. `shell_output` may carry rc-file noise; only the text between two markers is used.
pub(crate) fn merge_path(shell_output: &str, current: &OsStr) -> Option<OsString> {
    let login = shell_output.split(MARK).nth(1).filter(|path| !path.is_empty())?;
    let mut dirs: Vec<PathBuf> = std::env::split_paths(login).collect();
    for dir in std::env::split_paths(current) {
        if !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    std::env::join_paths(dirs).ok()
}

/// Replaces the process `PATH` with the login shell's `PATH` merged with the inherited one.
/// Leaves `PATH` untouched when the shell fails, prints no marker or exceeds the timeout.
///
/// Must run before the app starts other threads: `set_var` is not thread-safe.
pub fn import_login_shell_path() {
    let shell = std::env::var_os("SHELL").unwrap_or_else(|| "/bin/zsh".into());
    let Ok(mut child) = Command::new(shell)
        .args(["-ilc", &format!("printf '{MARK}%s{MARK}' \"$PATH\"")])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return;
    };
    let Some(mut stdout) = child.stdout.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return;
    };
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let mut output = String::new();
        let _ = stdout.read_to_string(&mut output);
        let _ = sender.send(output);
    });
    let output = receiver.recv_timeout(TIMEOUT);
    let _ = child.kill();
    let _ = child.wait();
    let Ok(output) = output else { return };
    let current = std::env::var_os("PATH").unwrap_or_default();
    if let Some(merged) = merge_path(&output, &current) {
        // SAFETY: runs first in run(); the only other thread is the short-lived pipe reader above,
        // which never touches the environment.
        unsafe { std::env::set_var("PATH", merged) };
    }
}

#[cfg(test)]
#[path = "shell_env_test.rs"]
mod tests;
