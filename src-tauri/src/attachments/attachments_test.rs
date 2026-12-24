#![cfg(test)]
use super::*;
use std::{fs, path::PathBuf, sync::atomic::{AtomicU64, Ordering}};

static NEXT: AtomicU64 = AtomicU64::new(0);

fn temp_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("bentobox-attachments-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn attachment_stats_reports_size_and_file_kind() {
    let dir = temp_dir();
    let file = dir.join("spec.pdf");
    fs::write(&file, b"12345").unwrap();
    let stats = stats(&[file.to_string_lossy().into_owned(), dir.to_string_lossy().into_owned()]);
    assert_eq!(stats[0].size, Some(5));
    assert!(stats[0].file);
    assert_eq!(stats[1].size, None);
    assert!(!stats[1].file);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn attachment_stats_tolerates_a_missing_path() {
    let missing = std::env::temp_dir().join(format!("bentobox-attachments-missing-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    let stats = stats(&[missing.to_string_lossy().into_owned()]);
    assert_eq!(stats.len(), 1);
    assert_eq!(stats[0].size, None);
    assert!(!stats[0].file);
}

#[test]
fn read_image_data_url_encodes_png_and_rejects_non_images() {
    let dir = temp_dir();
    let png = dir.join("shot.png");
    let txt = dir.join("notes.txt");
    fs::write(&png, b"\x89PNG\r\n\x1a\n").unwrap();
    fs::write(&txt, b"hello").unwrap();

    let encoded = read_image_data_url(png.to_str().unwrap()).unwrap();
    assert_eq!(encoded, "data:image/png;base64,iVBORw0KGgo=");
    assert!(read_image_data_url(txt.to_str().unwrap()).is_err());

    let _ = fs::remove_dir_all(dir);
}

#[test]
fn save_clipboard_image_writes_png_and_enforces_size_limit() {
    let bytes = b"\x89PNG\r\n\x1a\n";
    let path = save_clipboard_image(bytes).unwrap();
    assert!(path.ends_with(".png"));
    assert_eq!(fs::read(&path).unwrap(), bytes);
    let _ = fs::remove_file(path);

    let oversized = vec![0u8; (MAX_IMAGE_BYTES as usize) + 1];
    assert!(save_clipboard_image(&oversized).is_err());
}

#[test]
fn adr_0096_d2_saved_paste_reads_back_and_nothing_outside_does() {
    let root = std::env::temp_dir().join(format!("bentobox-paste-{}", uuid::Uuid::new_v4()));
    let dir = root.join("pastes");
    let path = super::save_paste(&dir, "hello").unwrap();
    assert_eq!(super::read_paste(&dir, &path).unwrap(), "hello");
    let outside = root.join("secret.txt");
    std::fs::write(&outside, "no").unwrap();
    assert!(super::read_paste(&dir, &outside.to_string_lossy()).is_err());
    std::fs::remove_dir_all(root).unwrap();
}
