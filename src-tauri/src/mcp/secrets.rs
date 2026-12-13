// @adr ADR-0085.D4
//! OS keychain storage for MCP server secrets. SQLite stores only key names, never secret values.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

const SERVICE_NAME: &str = "com.bentobox.mcp";

pub trait SecretStore: Send + Sync {
    fn get(&self, server_id: &str, key: &str) -> Result<Option<String>, String>;
    fn set(&self, server_id: &str, key: &str, value: &str) -> Result<(), String>;
    fn delete(&self, server_id: &str, key: &str) -> Result<(), String>;
}

fn account_name(server_id: &str, key: &str) -> String {
    format!("{server_id}:{key}")
}

/// OS keychain implementation using platform-native CLI tools without extra crate dependencies.
#[derive(Debug, Default)]
pub struct KeychainSecretStore;

impl SecretStore for KeychainSecretStore {
    fn get(&self, server_id: &str, key: &str) -> Result<Option<String>, String> {
        let account = account_name(server_id, key);
        #[cfg(target_os = "macos")]
        {
            let output = crate::background_command("security")
                .args(["find-generic-password", "-s", SERVICE_NAME, "-a", &account, "-w"])
                .output()
                .map_err(|e| format!("keychain lookup failed: {e}"))?;
            if output.status.success() {
                let value = String::from_utf8_lossy(&output.stdout).trim_end_matches(['\r', '\n']).to_string();
                return Ok(Some(value));
            }
            // Exit code 44 is errSecItemNotFound on macOS `security`.
            if output.status.code() == Some(44) {
                return Ok(None);
            }
            let stderr = String::from_utf8_lossy(&output.stderr);
            if stderr.contains("could not be found") {
                return Ok(None);
            }
            Err(format!("keychain lookup failed: {}", crate::db::sanitize_log_text(stderr.trim())))
        }
        #[cfg(target_os = "linux")]
        {
            let output = crate::background_command("secret-tool")
                .args(["lookup", "service", SERVICE_NAME, "account", &account])
                .output()
                .map_err(|e| format!("keychain lookup failed: {e}"))?;
            if output.status.success() {
                let value = String::from_utf8_lossy(&output.stdout).trim_end_matches(['\r', '\n']).to_string();
                return Ok(if value.is_empty() { None } else { Some(value) });
            }
            Ok(None)
        }
        #[cfg(not(any(target_os = "macos", target_os = "linux")))]
        {
            let _ = account;
            Err("OS keychain is not supported on this platform".to_string())
        }
    }

    fn set(&self, server_id: &str, key: &str, value: &str) -> Result<(), String> {
        let account = account_name(server_id, key);
        #[cfg(target_os = "macos")]
        {
            let output = crate::background_command("security")
                .args(["add-generic-password", "-U", "-s", SERVICE_NAME, "-a", &account, "-w", value])
                .output()
                .map_err(|e| format!("keychain write failed: {e}"))?;
            if output.status.success() {
                return Ok(());
            }
            let stderr = String::from_utf8_lossy(&output.stderr);
            Err(format!("keychain write failed: {}", crate::db::sanitize_log_text(stderr.trim())))
        }
        #[cfg(target_os = "linux")]
        {
            use std::io::Write;
            let mut child = crate::background_command("secret-tool")
                .args(["store", "--label", "BentoBox MCP Secret", "service", SERVICE_NAME, "account", &account])
                .stdin(std::process::Stdio::piped())
                .spawn()
                .map_err(|e| format!("keychain write failed: {e}"))?;
            if let Some(mut stdin) = child.stdin.take() {
                stdin.write_all(value.as_bytes()).map_err(|e| e.to_string())?;
            }
            let status = child.wait().map_err(|e| e.to_string())?;
            if status.success() { Ok(()) } else { Err("keychain write failed".into()) }
        }
        #[cfg(not(any(target_os = "macos", target_os = "linux")))]
        {
            let _ = (account, value);
            Err("OS keychain is not supported on this platform".to_string())
        }
    }

    fn delete(&self, server_id: &str, key: &str) -> Result<(), String> {
        let account = account_name(server_id, key);
        #[cfg(target_os = "macos")]
        {
            let output = crate::background_command("security")
                .args(["delete-generic-password", "-s", SERVICE_NAME, "-a", &account])
                .output()
                .map_err(|e| format!("keychain delete failed: {e}"))?;
            if output.status.success() || output.status.code() == Some(44) {
                return Ok(());
            }
            let stderr = String::from_utf8_lossy(&output.stderr);
            if stderr.contains("could not be found") {
                return Ok(());
            }
            Err(format!("keychain delete failed: {}", crate::db::sanitize_log_text(stderr.trim())))
        }
        #[cfg(target_os = "linux")]
        {
            let _ = crate::background_command("secret-tool")
                .args(["clear", "service", SERVICE_NAME, "account", &account])
                .output()
                .map_err(|e| format!("keychain delete failed: {e}"))?;
            Ok(())
        }
        #[cfg(not(any(target_os = "macos", target_os = "linux")))]
        {
            let _ = account;
            Ok(())
        }
    }
}

/// In-memory secret store for tests so unit/integration tests never touch the OS keychain.
#[derive(Debug, Default, Clone)]
pub struct MemorySecretStore {
    entries: Arc<Mutex<HashMap<String, String>>>,
}

impl SecretStore for MemorySecretStore {
    fn get(&self, server_id: &str, key: &str) -> Result<Option<String>, String> {
        let map = self.entries.lock().map_err(|_| "secret store lock poisoned")?;
        Ok(map.get(&account_name(server_id, key)).cloned())
    }

    fn set(&self, server_id: &str, key: &str, value: &str) -> Result<(), String> {
        let mut map = self.entries.lock().map_err(|_| "secret store lock poisoned")?;
        map.insert(account_name(server_id, key), value.to_string());
        Ok(())
    }

    fn delete(&self, server_id: &str, key: &str) -> Result<(), String> {
        let mut map = self.entries.lock().map_err(|_| "secret store lock poisoned")?;
        map.remove(&account_name(server_id, key));
        Ok(())
    }
}

/// Masks any known secret values in text before logging or recording events.
pub fn mask_secrets(text: &str, secrets: &[String]) -> String {
    let mut masked = crate::db::sanitize_log_text(text);
    for secret in secrets {
        if !secret.is_empty() && masked.contains(secret.as_str()) {
            masked = masked.replace(secret.as_str(), "[REDACTED]");
        }
    }
    masked
}
