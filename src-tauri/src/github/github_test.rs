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
        let args = list_args(kind, Some("some query".into()), Some("closed".into()), Some(true));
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
