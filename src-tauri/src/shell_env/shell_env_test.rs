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

// [ADR-0023.D1] An unset or empty inherited PATH must not add an empty entry, which Unix reads as the current directory.
#[test]
fn empty_inherited_path_adds_no_empty_entry() {
    let merged = merge_path(&wrap("/home/u/.local/bin"), OsStr::new("")).unwrap();
    assert_eq!(merged, OsString::from("/home/u/.local/bin"));
}

// [ADR-0023.D1] Reading stops at the closing marker, so a daemon holding the pipe open cannot stall startup.
#[test]
fn reading_stops_at_the_closing_marker_without_waiting_for_eof() {
    struct MarkedThenForbidden(Option<Vec<u8>>);
    impl Read for MarkedThenForbidden {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            let data = self.0.take().expect("read again after the closing marker, would block on a held-open pipe");
            buf[..data.len()].copy_from_slice(&data);
            Ok(data.len())
        }
    }
    let output = read_until_closing_marker(MarkedThenForbidden(Some(wrap("/home/u/.local/bin").into_bytes())));
    assert_eq!(merge_path(&output, OsStr::new("")).unwrap(), OsString::from("/home/u/.local/bin"));
}
