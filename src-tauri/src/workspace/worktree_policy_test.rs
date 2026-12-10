use super::*;
use std::process::Command;

#[test]
fn custom_location_is_reused_cleaned_and_subject_to_limit() { // [ADR-0003.D1]
    let temp = std::env::temp_dir().join(format!("bentobox-worktree-policy-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
    let repo = temp.join("repo"); let base = temp.join("custom");
    std::fs::create_dir_all(&repo).unwrap(); std::fs::create_dir_all(&base).unwrap();
    let git = |args: &[&str]| { let output = Command::new("git").current_dir(&repo).args(args).output().unwrap(); assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr)); };
    git(&["init", "-b", "main"]); git(&["config", "user.name", "test"]); git(&["config", "user.email", "test@example.invalid"]);
    std::fs::write(repo.join("file"), "base").unwrap(); git(&["add", "file"]); git(&["commit", "-m", "initial"]);
    let claim = uuid::Uuid::new_v4().to_string();
    let created = create_claimed(&repo, "task", "main", Some(&base), 1, &[], &claim).unwrap().unwrap();
    assert!(Path::new(&created.worktree.path).starts_with(base.canonicalize().unwrap()));
    let second_repo = temp.join("second"); std::fs::create_dir_all(&second_repo).unwrap();
    let git_second = |args: &[&str]| { let output = Command::new("git").current_dir(&second_repo).args(args).output().unwrap(); assert!(output.status.success()); };
    git_second(&["init", "-b", "main"]); git_second(&["config", "user.name", "test"]); git_second(&["config", "user.email", "test@example.invalid"]);
    std::fs::write(second_repo.join("file"), "base").unwrap(); git_second(&["add", "file"]); git_second(&["commit", "-m", "initial"]);
    assert!(create_configured(&second_repo, "other", "main", true, None, 1, std::slice::from_ref(&repo)).is_err());
    assert!(create_configured(&repo, "other", "main", true, None, 1, &[]).is_err());
    assert_eq!(create_claimed(&repo, "task", "main", None, 1, &[], &claim).unwrap().unwrap().worktree.path, created.worktree.path);
    assert!(create_claimed(&repo, "task", "main", None, 1, &[], &uuid::Uuid::new_v4().to_string()).is_err());
    assert_eq!(list(&repo, true).unwrap().len(), 1);
    cleanup(&repo, "task", &temp, false).unwrap();
    assert!(!Path::new(&created.worktree.path).exists());
    std::fs::remove_dir_all(temp).unwrap();
}

#[test]
fn existing_unowned_directory_is_never_claimed() { // [ADR-0003.D1]
    let temp = std::env::temp_dir().join(format!("bentobox-worktree-unowned-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
    let repo = temp.join("repo"); let base = temp.join("custom"); let occupied = base.join(".bentobox-worktrees/repo");
    std::fs::create_dir_all(&repo).unwrap(); std::fs::create_dir_all(&occupied).unwrap();
    let git = |args: &[&str]| { let output = Command::new("git").current_dir(&repo).args(args).output().unwrap(); assert!(output.status.success()); };
    git(&["init", "-b", "main"]); git(&["config", "user.name", "test"]); git(&["config", "user.email", "test@example.invalid"]);
    std::fs::write(repo.join("file"), "base").unwrap(); git(&["add", "file"]); git(&["commit", "-m", "initial"]);
    std::fs::write(occupied.join("user-file"), "keep").unwrap();
    assert!(create_configured(&repo, "task", "main", true, Some(&base), 3, &[]).is_err());
    assert_eq!(std::fs::read_to_string(occupied.join("user-file")).unwrap(), "keep");
    assert!(!occupied.join(".bentobox-owner").exists());
    std::fs::remove_dir_all(temp).unwrap();
}
