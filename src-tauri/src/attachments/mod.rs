// @adr ADR-0048.D1
use serde::Serialize;

/// Filesystem facts for one picked path; the extension policy stays in attachments.ts.
#[derive(Clone, Debug, Serialize)]
pub struct AttachmentStat {
    pub path: String,
    pub size: Option<u64>,
    pub file: bool,
}

/// Reports size and file kind for each path; a path that cannot be stat'ed is reported, never an error.
pub fn stats(paths: &[String]) -> Vec<AttachmentStat> {
    paths
        .iter()
        .map(|path| match std::fs::metadata(path) {
            Ok(metadata) => AttachmentStat {
                path: path.clone(),
                size: metadata.is_file().then(|| metadata.len()),
                file: metadata.is_file(),
            },
            Err(_) => AttachmentStat { path: path.clone(), size: None, file: false },
        })
        .collect()
}

#[tauri::command]
pub async fn attachment_stats(paths: Vec<String>) -> Vec<AttachmentStat> {
    tauri::async_runtime::spawn_blocking(move || stats(&paths))
        .await
        .unwrap_or_default()
}

#[cfg(test)]
mod attachments_test;
