use super::*;

fn setup(enabled: bool, max_tasks: &str, max_files: &str) -> (Store, i64) {
    let store = Store::open(":memory:").unwrap();
    let id = store.create_session("approval policy").unwrap();
    let conn = store.connection().unwrap();
    for (key, kind, value) in [
        ("routing.auto_approve", "boolean", enabled.to_string()),
        ("routing.auto_approve_max_tasks", "string", serde_json::to_string(max_tasks).unwrap()),
        ("routing.auto_approve_max_files", "string", serde_json::to_string(max_files).unwrap()),
    ] { conn.execute("INSERT INTO settings (key,value_type,value) VALUES (?1,?2,?3)", rusqlite::params![key,kind,value]).unwrap(); }
    drop(conn);
    (store, id)
}

fn task(id: &str, files: &[&str]) -> PlanTask {
    PlanTask { id: id.into(), title: id.into(), team: String::new(), harness: "claude".into(), model: None, effort: None, worktree: false, files: files.iter().map(|f| (*f).to_string()).collect(), dependencies: Vec::new(), estimated_tokens: None, pinned: false, prompt: None, base_branch: None, start_commit: None, status: "queued".into() }
}

fn evaluate(store: &Store, session: i64, tasks: Vec<PlanTask>) -> Plan {
    auto_approve_small_plan(store, propose(store, session, tasks).unwrap()).unwrap()
}

#[test]
fn disabled_policy_keeps_plan_unapproved() { // [ADR-0010.D1]
    let (store, session) = setup(false, "3", "3");
    assert!(!evaluate(&store, session, vec![task("a", &["a"]), task("b", &["b"])]).approved);
}
#[test]
fn eligible_multi_task_plan_is_approved() { // [ADR-0010.D1]
    let (store, session) = setup(true, "3", "2");
    let plan = evaluate(&store, session, vec![task("a", &["same"]), task("b", &["same", "other"])]);
    assert!(plan.approved); assert_eq!(plan.revision, 1); assert_eq!(plan.phase, "Approve");
}
#[test]
fn plans_over_task_or_file_limits_are_not_approved() { // [ADR-0010.D1]
    let (store, session) = setup(true, "2", "1");
    assert!(!evaluate(&store, session, vec![task("a", &["a"]), task("b", &["b"])]).approved);
    let (store, session) = setup(true, "2", "10");
    assert!(!evaluate(&store, session, vec![task("a", &["a"]), task("b", &["b"]), task("c", &["c"])]).approved);
}
#[test]
fn unknown_files_do_not_auto_approve() { // [ADR-0010.D1]
    let (store, session) = setup(true, "3", "3");
    assert!(!evaluate(&store, session, vec![task("a", &[]), task("b", &["b"])]).approved);
    let (store, session) = setup(true, "3", "3");
    assert!(!evaluate(&store, session, vec![task("a", &["src/*"]), task("b", &["b"])]).approved);
}
#[test]
fn direct_single_task_is_never_auto_approved() { // [ADR-0010.D1]
    let (store, session) = setup(true, "3", "3");
    assert!(!evaluate(&store, session, vec![task("a", &["a"])]).approved);
}
