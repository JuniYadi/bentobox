use super::*;

// [ADR-0026.D1] GitHub commands are non-interactive and time out rather than hanging.
#[cfg(unix)]
#[test]
fn github_commands_are_noninteractive_and_bounded() {
    let output = run_bounded(Command::new("sh").args(["-c", "printf %s \"$GH_PROMPT_DISABLED\""]), Duration::from_secs(1)).unwrap();
    assert_eq!(output.stdout, b"1");
    let started = Instant::now();
    let result = run_bounded(Command::new("sh").args(["-c", "exec sleep 5"]), Duration::from_millis(50));
    assert!(result.unwrap_err().contains("timed out"));
    assert!(started.elapsed() < Duration::from_secs(2));
}

// [ADR-0036.D4] Commands timing out beyond deadline abort cleanly without hanging Tokio workers.
#[cfg(unix)]
#[test]
fn gh_timeout_aborts_cleanly() {
    let started = Instant::now();
    let result = run_bounded(Command::new("sh").args(["-c", "exec sleep 10"]), Duration::from_millis(100));
    assert!(result.is_err());
    assert!(result.unwrap_err().contains("timed out"));
    assert!(started.elapsed() < Duration::from_secs(2));
}

// [ADR-0036.D4] Oversized output is drained and reported rather than parsed as truncated JSON.
#[test]
fn gh_output_limit_reports_error() {
    let output = vec![b'x'; 8 * 1024 * 1024 + 1];
    assert!(read_bounded(output.as_slice()).unwrap_err().contains("exceeded"));
    assert_eq!(read_bounded(&b"ok"[..]).unwrap(), b"ok");
}

// [ADR-0036.D1] list arguments preserve the selected filters.
#[test]
fn gh_list_items_handles_arguments() {
    for kind in ["issue", "pr"] {
        let args = list_args(&ListDefaults { repository: None, state: None, assigned: false }, kind, false, Some("some query".into()), Some("closed".into()), Some(true));
        assert_eq!(&args[..2], [kind, "list"]);
        assert!(args.windows(2).any(|pair| pair == ["--search", "some query"]));
        assert!(args.windows(2).any(|pair| pair == ["--state", "closed"]));
        assert!(args.windows(2).any(|pair| pair == ["--assignee", "@me"]));
        assert!(args.windows(2).any(|pair| pair == ["--jq", "map(.comments |= length)"]));
    }
}

// [ADR-0027.D4] Unsupported actions fail fast with informative error
#[test]
fn gh_unsupported_action_rejected() {
    let rt = tokio::runtime::Runtime::new().unwrap();
    let res = rt.block_on(gh_item_action("/tmp".into(), "issue".into(), 1, "invalid_action".into()));
    assert!(res.is_err());
    assert!(res.unwrap_err().contains("Unsupported GitHub action"));
}

#[test]
fn saved_github_defaults_are_used_for_issue_and_pr_lists() { // [ADR-0036.D1]
    let store = Store::open(":memory:").unwrap();
    let defaults = list_defaults(&store).unwrap();
    let args = list_args(&defaults, "issue", false, None, None, None);
    assert!(args.windows(2).any(|pair| pair == ["--state", "open"]));
    assert!(!args.contains(&"--repo".to_string()) && !args.contains(&"--assignee".to_string()));
    let conn = store.connection().unwrap();
    for (key, value_type, value) in [("github.default_repository", "string", "\"owner/repository\""), ("github.default_state", "string", "\"closed\""), ("github.assigned_to_me", "boolean", "true")] {
        conn.execute("INSERT INTO settings (key, value_type, value) VALUES (?1, ?2, ?3)", rusqlite::params![key, value_type, value]).unwrap();
    }
    drop(conn);
    let defaults = list_defaults(&store).unwrap();
    for kind in ["issue", "pr"] {
        let args = list_args(&defaults, kind, false, None, None, None);
        assert!(args.windows(2).any(|pair| pair == ["--repo", "owner/repository"]), "no project: the saved repository applies");
        assert!(args.windows(2).any(|pair| pair == ["--state", "closed"]));
        assert!(args.windows(2).any(|pair| pair == ["--assignee", "@me"]));
        // An explicit caller choice wins over the saved default.
        let args = list_args(&defaults, kind, false, None, Some("all".into()), Some(false));
        assert!(args.windows(2).any(|pair| pair == ["--state", "all"]));
        assert!(!args.contains(&"--assignee".to_string()));
        // A project's own repository is never overridden by the saved one; the other defaults still apply.
        let args = list_args(&defaults, kind, true, None, None, None);
        assert!(!args.contains(&"--repo".to_string()), "project list must not pass --repo");
        assert!(args.windows(2).any(|pair| pair == ["--state", "closed"]));
        assert!(args.windows(2).any(|pair| pair == ["--assignee", "@me"]));
    }
}

// [ADR-0036.D1] A list for a project never receives the saved default repository, so the project's own repository is listed.
#[test]
fn project_lists_do_not_override_the_project_repository() {
    let defaults = ListDefaults { repository: Some("owner/default".into()), state: None, assigned: false };
    for kind in ["issue", "pr"] {
        assert!(!list_args(&defaults, kind, true, None, None, None).contains(&"--repo".to_string()));
        assert!(list_args(&defaults, kind, false, None, None, None).windows(2).any(|pair| pair == ["--repo", "owner/default"]));
    }
}

// [ADR-0043.D1] Each merge method maps to exactly one flag; anything else is rejected before gh runs.
#[test]
fn merge_args_map_each_method_to_one_flag() {
    for (method, flag) in [("merge", "--merge"), ("squash", "--squash"), ("rebase", "--rebase")] {
        assert_eq!(merge_args(7, method).unwrap(), ["pr", "merge", "7", flag]);
    }
    for bad in ["", "Squash", "squash --admin", "--delete-branch"] {
        assert_eq!(merge_args(7, bad).unwrap_err(), "Unsupported merge method");
    }
}

#[test]
fn gh_merge_pr_rejects_unknown_method() {
    let rt = tokio::runtime::Runtime::new().unwrap();
    let res = rt.block_on(gh_merge_pr("/tmp".into(), 1, "fast-forward".into()));
    assert_eq!(res.unwrap_err(), "Unsupported merge method");
}

// [ADR-0072.D2] A multi-file diff splits into one entry per file, keyed by the "b/" path.
#[test]
fn split_pr_diff_separates_each_file() {
    let raw = "diff --git a/src/x.rs b/src/x.rs\nindex 123..456 100644\n--- a/src/x.rs\n+++ b/src/x.rs\n@@ -1 +1 @@\n-old\n+new\ndiff --git a/src/y.rs b/src/y.rs\nindex 789..abc 100644\n--- a/src/y.rs\n+++ b/src/y.rs\n@@ -1 +1 @@\n-foo\n+bar\n";
    let files = split_pr_diff(raw);
    assert_eq!(files.len(), 2);
    assert_eq!(files[0].path, "src/x.rs");
    assert!(!files[0].unavailable);
    assert!(files[0].diff.contains("-old"));
    assert!(files[0].diff.contains("+new"));
    assert_eq!(files[1].path, "src/y.rs");
    assert!(files[1].diff.contains("-foo"));
    assert!(files[1].diff.contains("+bar"));
}

// [ADR-0072.D2] A binary file's diff is reported unavailable with no diff text.
#[test]
fn split_pr_diff_marks_binary_files_unavailable() {
    let raw = "diff --git a/img.png b/img.png\nindex 111..222 100644\nBinary files a/img.png and b/img.png differ\n";
    let files = split_pr_diff(raw);
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].path, "img.png");
    assert!(files[0].unavailable);
    assert_eq!(files[0].diff, "");
}

// [ADR-0072.D2] A diff larger than the per-file limit is reported unavailable rather than rendered in full.
#[test]
fn split_pr_diff_marks_oversized_files_unavailable() {
    let huge = "+line\n".repeat(GH_FILE_DIFF_LIMIT / 6 + 10);
    let raw = format!("diff --git a/big.txt b/big.txt\nindex 111..222 100644\n--- a/big.txt\n+++ b/big.txt\n{huge}");
    let files = split_pr_diff(&raw);
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].path, "big.txt");
    assert!(files[0].unavailable);
    assert_eq!(files[0].diff, "");
}
