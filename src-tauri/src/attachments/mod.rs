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

const MAX_IMAGE_BYTES: u64 = 10 * 1024 * 1024;

fn image_mime(path: &str) -> Option<&'static str> {
    let ext = std::path::Path::new(path)
        .extension()
        .and_then(|value| value.to_str())?
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "svg" => Some("image/svg+xml"),
        "bmp" => Some("image/bmp"),
        "tif" | "tiff" => Some("image/tiff"),
        "heic" => Some("image/heic"),
        "heif" => Some("image/heif"),
        "avif" => Some("image/avif"),
        _ => None,
    }
}

fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = *chunk.get(1).unwrap_or(&0) as usize;
        let b2 = *chunk.get(2).unwrap_or(&0) as usize;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[(triple >> 18) & 0x3f] as char);
        out.push(TABLE[(triple >> 12) & 0x3f] as char);
        out.push(if chunk.len() > 1 { TABLE[(triple >> 6) & 0x3f] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[triple & 0x3f] as char } else { '=' });
    }
    out
}

pub fn read_image_data_url(path: &str) -> Result<String, String> {
    let mime = image_mime(path).ok_or_else(|| "Unsupported image format".to_string())?;
    let meta = std::fs::metadata(path).map_err(|err| format!("Could not read image: {err}"))?;
    if !meta.is_file() {
        return Err("Image path is not a file".to_string());
    }
    if meta.len() > MAX_IMAGE_BYTES {
        return Err("Image is larger than 10 MB".to_string());
    }
    let bytes = std::fs::read(path).map_err(|err| format!("Could not read image: {err}"))?;
    Ok(format!("data:{mime};base64,{}", encode_base64(&bytes)))
}

#[tauri::command]
pub async fn attachment_read_image(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || read_image_data_url(&path))
        .await
        .map_err(|err| format!("Could not read image: {err}"))?
}

fn save_clipboard_image(png_bytes: &[u8]) -> Result<String, String> {
    if png_bytes.len() as u64 > MAX_IMAGE_BYTES {
        return Err("Image is larger than 10 MB".to_string());
    }
    let path = std::env::temp_dir().join(format!("bentobox-clipboard-{}.png", uuid::Uuid::new_v4()));
    std::fs::write(&path, png_bytes).map_err(|err| format!("Could not save clipboard image: {err}"))?;
    Ok(path.to_string_lossy().into_owned())
}

pub fn read_clipboard_paths() -> Result<Vec<String>, String> {
    use clipboard_rs::{common::RustImage, Clipboard, ClipboardContext};
    let ctx = ClipboardContext::new().map_err(|err| format!("Could not access clipboard: {err}"))?;
    if let Ok(files) = ctx.get_files() {
        let paths: Vec<String> = files.into_iter().filter(|path| !path.trim().is_empty()).collect();
        if !paths.is_empty() {
            return Ok(paths);
        }
    }
    if let Ok(image) = ctx.get_image()
        && !image.is_empty()
    {
        let png = image.to_png().map_err(|err| format!("Could not encode clipboard image: {err}"))?;
        return Ok(vec![save_clipboard_image(png.get_bytes())?]);
    }
    Ok(Vec::new())
}

#[tauri::command]
pub async fn attachment_read_clipboard() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(read_clipboard_paths)
        .await
        .map_err(|err| format!("Could not read clipboard: {err}"))?
}

/// Writes a long paste to `<dir>/paste-<uuid>.txt` (ADR-0096.D2).
pub fn save_paste(dir: &std::path::Path, text: &str) -> Result<String, String> {
    if text.len() as u64 > MAX_PASTE_BYTES {
        return Err("Pasted text is larger than 10 MB".to_string());
    }
    std::fs::create_dir_all(dir).map_err(|err| format!("Could not save pasted text: {err}"))?;
    let path = dir.join(format!("paste-{}.txt", uuid::Uuid::new_v4()));
    std::fs::write(&path, text).map_err(|err| format!("Could not save pasted text: {err}"))?;
    Ok(path.to_string_lossy().into_owned())
}

/// Reads a saved paste for preview; only files inside `dir` are readable (ADR-0096.D3).
pub fn read_paste(dir: &std::path::Path, path: &str) -> Result<String, String> {
    let failed = |err: std::io::Error| format!("Could not read pasted text: {err}");
    let file = std::fs::canonicalize(path).map_err(failed)?;
    if !file.starts_with(std::fs::canonicalize(dir).map_err(failed)?) {
        return Err("Not a saved paste".to_string());
    }
    std::fs::read_to_string(file).map_err(failed)
}

const MAX_PASTE_BYTES: u64 = 10 * 1024 * 1024;

fn paste_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    Ok(app.path().app_data_dir().map_err(|err| err.to_string())?.join("pastes"))
}

#[tauri::command]
pub async fn attachment_save_paste(app: tauri::AppHandle, text: String) -> Result<String, String> {
    let dir = paste_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || save_paste(&dir, &text))
        .await
        .map_err(|err| format!("Could not save pasted text: {err}"))?
}

#[tauri::command]
pub async fn attachment_read_paste(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let dir = paste_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || read_paste(&dir, &path))
        .await
        .map_err(|err| format!("Could not read pasted text: {err}"))?
}

#[cfg(test)]
mod attachments_test;
