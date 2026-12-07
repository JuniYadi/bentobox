use super::*;
use std::process::Command;

fn run(dir: &Path, args: &[&str]) -> String {
    let output = Command::new("git").current_dir(dir).args(args).output().unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    String::from_utf8(output.stdout).unwrap().trim().to_owned()
}

fn temp(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("bentobox-source-{name}-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn commit(repo: &Path, file: &str, body: &str) {
    std::fs::write(repo.join(file), body).unwrap();
    run(repo, &["add", file]);
    run(repo, &["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-m", body]);
}

/// A clone of an origin whose main moves ahead after the clone, with the clone left on a local feature branch.
fn cloned(name: &str) -> (std::path::PathBuf, std::path::PathBuf) {
    let root = temp(name);
    let upstream = root.join("upstream"); let local = root.join("local");
    std::fs::create_dir_all(&upstream).unwrap();
    run(&upstream, &["init", "-b", "main"]);
    commit(&upstream, "a", "one");
    run(&root, &["clone", upstream.to_str().unwrap(), "local"]);
    run(&local, &["checkout", "-b", "feature"]);
    commit(&local, "b", "feature work");
    commit(&upstream, "c", "two");
    (upstream, local)
}

#[test]
fn default_source_is_fetched_origin_main_not_the_checked_out_branch() { // [ADR-0065.D1]
    let (upstream, local) = cloned("default");
    let resolved = resolve_source(&local, None, true).unwrap();
    assert_eq!(resolved.reference, "origin/main");
    assert_eq!(resolved.commit, run(&upstream, &["rev-parse", "main"]));
    assert_ne!(resolved.commit, run(&local, &["rev-parse", "HEAD"]));
    assert!(resolved.fetched);
    assert_eq!(resolved.warning, None);
}

#[test]
fn configured_source_wins_and_a_missing_one_falls_back_with_a_warning() { // [ADR-0065.D1]
    let (_upstream, local) = cloned("configured");
    assert_eq!(resolve_source(&local, Some("feature"), true).unwrap().reference, "feature");
    let missing = resolve_source(&local, Some("origin/nope"), true).unwrap();
    assert_eq!(missing.reference, "origin/main");
    assert!(missing.warning.unwrap().contains("origin/nope"));
    assert!(resolve_source(&local, Some("--evil"), true).is_err());
}

#[test]
fn failed_fetch_falls_back_to_the_local_ref_and_never_errors() { // [ADR-0065.D1]
    let (upstream, local) = cloned("offline");
    run(&local, &["remote", "set-url", "origin", "/nonexistent/remote"]);
    let resolved = resolve_source(&local, None, true).unwrap();
    assert_eq!(resolved.reference, "origin/main");
    assert!(!resolved.fetched);
    assert!(resolved.warning.unwrap().contains("Could not fetch origin"));
    assert_ne!(resolved.commit, run(&upstream, &["rev-parse", "main"]));
}

#[test]
fn repository_without_origin_uses_head() { // [ADR-0065.D1]
    let repo = temp("noorigin");
    run(&repo, &["init", "-b", "trunk"]);
    commit(&repo, "a", "one");
    let resolved = resolve_source(&repo, None, true).unwrap();
    assert_eq!(resolved.reference, "HEAD");
    assert_eq!(resolved.commit, run(&repo, &["rev-parse", "HEAD"]));
}

#[test]
fn dirty_checkout_is_counted_and_never_blocks_resolution() { // [ADR-0065.D2]
    let (_upstream, local) = cloned("dirty");
    assert_eq!(resolve_source(&local, None, false).unwrap().dirty_files, 0);
    std::fs::write(local.join("a"), "changed").unwrap();
    std::fs::write(local.join("untracked"), "new").unwrap();
    let resolved = resolve_source(&local, None, false).unwrap();
    assert_eq!(resolved.dirty_files, 2);
    assert_eq!(resolved.reference, "origin/main");
}
