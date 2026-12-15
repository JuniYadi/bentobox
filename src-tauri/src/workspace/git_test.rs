use super::git::*;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

fn init_temp_repo(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "bentobox-git-test-{name}-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let run = |args: &[&str]| {
        let status = Command::new("git")
            .current_dir(&dir)
            .args(args)
            .status()
            .unwrap();
        assert!(status.success(), "git {:?} failed", args);
    };
    run(&["init", "-b", "main"]);
    run(&["config", "user.email", "test@bentobox.local"]);
    run(&["config", "user.name", "Bentobox Test"]);
    fs::write(dir.join("README.md"), "hello\nworld\n").unwrap();
    run(&["add", "README.md"]);
    run(&["commit", "-m", "initial commit"]);
    dir
}

#[test]
fn parses_porcelain_v2_branch_and_changes() {
    let raw = concat!(
        "# branch.oid abc1234\0",
        "# branch.head feat/git-ui\0",
        "# branch.upstream origin/feat/git-ui\0",
        "# branch.ab +2 -1\0",
        "1 M. N... 100644 100644 100644 111 222 src/staged.ts\0",
        "1 .M N... 100644 100644 100644 111 222 src/unstaged.ts\0",
        "1 MM N... 100644 100644 100644 111 222 src/both.ts\0",
        "2 R. N... 100644 100644 100644 111 222 R100 src/new.ts\0src/old.ts\0",
        "? notes.tmp\0",
        "u UU N... 100644 100644 100644 100644 111 222 333 src/conflict.ts\0",
    );
    let parsed = parse_porcelain_v2(raw);
    assert_eq!(parsed.branch.as_deref(), Some("feat/git-ui"));
    assert_eq!(parsed.upstream.as_deref(), Some("origin/feat/git-ui"));
    assert_eq!(parsed.ahead, 2);
    assert_eq!(parsed.behind, 1);
    assert_eq!(parsed.staged.len(), 3);
    assert_eq!(parsed.staged[2].orig_path.as_deref(), Some("src/old.ts"));
    assert_eq!(parsed.unstaged.len(), 2);
    assert_eq!(parsed.untracked.len(), 1);
    assert_eq!(parsed.untracked[0].path, "notes.tmp");
    assert_eq!(parsed.conflicted.len(), 1);
    assert_eq!(parsed.conflicted[0].path, "src/conflict.ts");
}

// [ADR-0060.D2] git_status lists staged, unstaged and untracked changes as the working directory changes.
#[test]
fn stage_commit_undo_and_discard_work() {
    let repo = init_temp_repo("stage-commit");
    fs::write(repo.join("a.txt"), "one\n").unwrap();
    fs::write(repo.join("b.txt"), "two\n").unwrap();

    let s1 = git_status(&repo).unwrap();
    assert_eq!(s1.untracked.len(), 2);
    assert_eq!(s1.staged.len(), 0);

    // Manual selective stage of only a.txt
    git_stage_file(&repo, "a.txt").unwrap();
    let s2 = git_status(&repo).unwrap();
    assert_eq!(s2.staged.len(), 1);
    assert_eq!(s2.staged[0].path, "a.txt");
    assert_eq!(s2.untracked.len(), 1);
    assert_eq!(s2.untracked[0].path, "b.txt");

    // Commit only staged a.txt
    git_commit(&repo, "add a.txt", "", false, true, false).unwrap();
    let s3 = git_status(&repo).unwrap();
    assert_eq!(s3.staged.len(), 0);
    assert_eq!(s3.untracked.len(), 1);
    assert!(s3.can_undo_commit);
    assert_eq!(s3.last_commit_subject.as_deref(), Some("add a.txt"));

    // Undo last commit keeps a.txt staged
    git_undo_last_commit(&repo).unwrap();
    let s4 = git_status(&repo).unwrap();
    assert_eq!(s4.staged.len(), 1);
    assert_eq!(s4.staged[0].path, "a.txt");

    // Unstage and discard untracked
    git_unstage_file(&repo, "a.txt").unwrap();
    git_discard_file(&repo, "a.txt", true).unwrap();
    assert!(!repo.join("a.txt").exists());

    let _ = fs::remove_dir_all(&repo);
}

#[test]
fn branches_and_graph_work() {
    let repo = init_temp_repo("branches-graph");
    git_create_branch(&repo, "feat/ui", None).unwrap();
    fs::write(repo.join("README.md"), "hello\nupdated\n").unwrap();
    git_stage_file(&repo, "README.md").unwrap();
    git_commit(&repo, "update readme", "", false, true, false).unwrap();

    let branches = git_list_branches(&repo).unwrap();
    assert!(branches.iter().any(|b| b.name == "feat/ui" && b.is_current));
    assert!(branches.iter().any(|b| b.name == "main" && !b.is_current));

    let graph = git_log_graph(&repo, true, 20).unwrap();
    assert!(graph.len() >= 2);
    assert_eq!(graph[0].subject, "update readme");

    let detail = git_commit_detail(&repo, &graph[0].hash).unwrap();
    assert_eq!(detail.files.len(), 1);
    assert_eq!(detail.files[0].path, "README.md");

    git_checkout_branch(&repo, "main", false).unwrap();
    let s = git_status(&repo).unwrap();
    assert_eq!(s.branch.as_deref(), Some("main"));

    let _ = fs::remove_dir_all(&repo);
}
