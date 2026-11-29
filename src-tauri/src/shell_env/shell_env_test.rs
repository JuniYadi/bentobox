use super::*;

fn wrap(path: &str) -> String {
    format!("{MARK}{path}{MARK}")
}

// [ADR-0023.D1] Login-shell directories come first, inherited-only directories follow, duplicates collapse.
#[test]
fn login_path_first_then_inherited_without_duplicates() {
    let merged = merge_path(&wrap("/home/u/.local/bin:/opt/homebrew/bin:/usr/bin"), OsStr::new("/usr/bin:/bin")).unwrap();
    assert_eq!(merged, OsString::from("/home/u/.local/bin:/opt/homebrew/bin:/usr/bin:/bin"));
}

// [ADR-0023.D1] Output an rc file prints before or after the marked PATH is ignored.
#[test]
fn rc_file_noise_around_the_markers_is_ignored() {
    let output = format!("b505517a3f38\nwelcome back\n{}trailing noise", wrap("/home/u/.nvm/bin"));
    let merged = merge_path(&output, OsStr::new("/usr/bin")).unwrap();
    assert_eq!(merged, OsString::from("/home/u/.nvm/bin:/usr/bin"));
}

// [ADR-0023.D1] A shell that prints no marker or an empty PATH leaves the inherited PATH untouched.
#[test]
fn missing_or_empty_marker_yields_no_change() {
    assert_eq!(merge_path("", OsStr::new("/usr/bin")), None);
    assert_eq!(merge_path("/usr/bin:/bin", OsStr::new("/usr/bin")), None);
    assert_eq!(merge_path(&wrap(""), OsStr::new("/usr/bin")), None);
}
