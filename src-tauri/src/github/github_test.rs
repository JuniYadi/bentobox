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
