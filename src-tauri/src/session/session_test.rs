use super::*;
use std::time::{SystemTime, UNIX_EPOCH};

static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn store() -> (Store, std::path::PathBuf) {
    let unique = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let count = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let root = std::env::temp_dir().join(format!("bentobox-plan-{}-{unique}-{count}", std::process::id()));
    std::fs::create_dir_all(&root).unwrap();
    let store = Store::open(root.join("db.sqlite")).unwrap();
    (store, root)
}
fn task(id: &str, dependencies: &[&str]) -> PlanTask {
    PlanTask { id: id.into(), title: id.into(), team: "team".into(), harness: "harness".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: dependencies.iter().map(|s| (*s).into()).collect(), estimated_tokens: Some(100), status: String::new(), pinned: false, prompt: None, base_branch: None, start_commit: None }
}
fn cleanup(root: &std::path::Path) { std::fs::remove_dir_all(root).unwrap(); }

// [ADR-0037.D5] Projects, sessions and message bodies remain searchable as data changes.
#[test]
fn full_text_search_indexes_project_session_and_message() {
    let (store, root) = store();
    let id = store.create_session("active").unwrap();
    {
        let conn = store.connection().unwrap();
        conn.execute("INSERT INTO projects (name, root_path) VALUES ('Orchid garden', '/search-test')", []).unwrap();
        conn.execute("UPDATE sessions SET title = 'Investigate regression', project_id = 1 WHERE id = ?1", [id]).unwrap();
        conn.execute("INSERT INTO events (session_id, kind, payload) VALUES (?1, 'agent_message', '{\"text\":\"Permission request details\"}')", [id]).unwrap();
    }
    assert_eq!(search(&store, "orch").unwrap()[0].kind, "project");
    assert_eq!(search(&store, "regression").unwrap()[0].session_id, Some(id));
    assert_eq!(search(&store, "permission").unwrap()[0].kind, "message");
    assert!(search(&store, "\" OR *").unwrap().is_empty());
    store.connection().unwrap().execute("UPDATE sessions SET archived = 1 WHERE id = ?1", [id]).unwrap();
    assert!(search(&store, "permission").unwrap().is_empty());
    drop(store);
    cleanup(&root);
}

// [ADR-0037.D5] Literal user queries support Unicode and cannot inject FTS operators.
#[test]
fn full_text_search_handles_unicode_and_literal_punctuation() {
    let (store, root) = store();
    let id = store.create_session("active").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET title = 'naïve 東京 alpha' WHERE id = ?1", [id]).unwrap();
    assert_eq!(search(&store, "naive").unwrap()[0].session_id, Some(id));
    assert_eq!(search(&store, "東京").unwrap()[0].session_id, Some(id));
    for query in ["\"", "*", "-", "💥", "(", "alpha OR missing"] {
        assert!(search(&store, query).unwrap().is_empty(), "query should not broaden results: {query}");
    }
    drop(store);
    cleanup(&root);
}

// [ADR-0037.D5] Search tracks edits and removals without retaining stale matches.
#[test]
fn search_index_tracks_project_session_and_event_mutations() {
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    {
        let conn = store.connection().unwrap();
        conn.execute("INSERT INTO projects (name, root_path) VALUES ('oldproject', '/index-test')", []).unwrap();
        conn.execute("UPDATE sessions SET title = 'oldsession', project_id = 1 WHERE id = ?1", [session]).unwrap();
        conn.execute("INSERT INTO events (session_id, kind, payload) VALUES (?1, 'agent_message', '{\"text\":\"oldmessage\"}')", [session]).unwrap();
    }
    assert_eq!(search(&store, "oldproject").unwrap().len(), 1);
    assert_eq!(search(&store, "oldsession").unwrap().len(), 1);
    assert_eq!(search(&store, "oldmessage").unwrap().len(), 1);
    {
        let conn = store.connection().unwrap();
        conn.execute("UPDATE projects SET name = 'newproject' WHERE id = 1", []).unwrap();
        conn.execute("UPDATE sessions SET title = 'newsession' WHERE id = ?1", [session]).unwrap();
        conn.execute("UPDATE events SET payload = '{\"text\":\"newmessage\"}' WHERE session_id = ?1", [session]).unwrap();
    }
    for stale in ["oldproject", "oldsession", "oldmessage"] { assert!(search(&store, stale).unwrap().is_empty()); }
    assert_eq!(search(&store, "newproject").unwrap()[0].kind, "project");
    assert_eq!(search(&store, "newsession").unwrap()[0].session_id, Some(session));
    assert_eq!(search(&store, "newmessage").unwrap()[0].session_id, Some(session));
    {
        let conn = store.connection().unwrap();
        conn.execute("DELETE FROM events WHERE session_id = ?1", [session]).unwrap();
        conn.execute("DELETE FROM projects WHERE id = 1", []).unwrap();
    }
    assert!(search(&store, "newproject").unwrap().is_empty());
    assert!(search(&store, "newmessage").unwrap().is_empty());
    assert_eq!(search(&store, "newsession").unwrap()[0].session_id, Some(session));
    drop(store);
    cleanup(&root);
}

// [ADR-0037.D5] Empty searches list the most recently active unarchived sessions first.
#[test]
fn empty_search_orders_sessions_by_recent_activity() {
    let (store, root) = store();
    let older = store.create_session("active").unwrap();
    let newer = store.create_session("active").unwrap();
    let archived = store.create_session("active").unwrap();
    {
        let conn = store.connection().unwrap();
        conn.execute("UPDATE sessions SET created_at = '2026-01-01T00:00:00Z' WHERE id = ?1", [older]).unwrap();
        conn.execute("UPDATE sessions SET created_at = '2026-01-02T00:00:00Z' WHERE id = ?1", [newer]).unwrap();
        conn.execute("INSERT INTO events (session_id, kind, payload, created_at) VALUES (?1, 'agent_message', '{\"text\":\"recent\"}', '2026-01-03T00:00:00Z')", [older]).unwrap();
    }
    archive(&store, archived, true).unwrap();
    let ids: Vec<_> = search(&store, "").unwrap().into_iter().map(|result| result.session_id.unwrap()).collect();
    assert_eq!(ids, vec![older, newer]);
    drop(store);
    cleanup(&root);
}

// [ADR-0037.D6] Renames persist, archived sessions can be restored, and deletion rejects active work.
#[test]
fn session_management_preserves_and_removes_data() {
    let (store, root) = store();
    let id = store.create_session("active").unwrap();
    rename(&store, id, "  Named session  ").unwrap();
    assert!(!store.update_generated_title(id, "Generated").unwrap());
    assert_eq!(store.list_sessions().unwrap()[0].title, "Named session");
    archive(&store, id, true).unwrap();
    assert!(search(&store, "Named").unwrap().is_empty());
    archive(&store, id, false).unwrap();
    assert_eq!(search(&store, "Named").unwrap().len(), 1);
    store.create_task(id, "active", "running").unwrap();
    assert!(delete(&store, id).is_err());
    store.connection().unwrap().execute("UPDATE tasks SET state = 'completed' WHERE session_id = ?1", [id]).unwrap();
    delete(&store, id).unwrap();
    assert!(store.list_sessions().unwrap().is_empty());
    drop(store);
    cleanup(&root);
}

// [ADR-0037.D6] Review work blocks deletion; deleting an inactive session removes only its own indexed events.
#[test]
fn session_deletion_preserves_active_and_unrelated_work() {
    let (store, root) = store();
    let target = store.create_session("active").unwrap();
    let other = store.create_session("active").unwrap();
    {
        let conn = store.connection().unwrap();
        conn.execute("INSERT INTO session_plans (session_id, plan) VALUES (?1, '{\"tasks\":[{\"status\":\"review\"}]}')", [target]).unwrap();
        conn.execute("INSERT INTO events (session_id, kind, payload) VALUES (?1, 'agent_message', '{\"text\":\"targetunique\"}')", [target]).unwrap();
        conn.execute("INSERT INTO events (session_id, kind, payload) VALUES (?1, 'agent_message', '{\"text\":\"otherunique\"}')", [other]).unwrap();
    }
    assert!(delete(&store, target).is_err());
    assert_eq!(search(&store, "targetunique").unwrap()[0].session_id, Some(target));
    store.connection().unwrap().execute("UPDATE session_plans SET plan = '{\"tasks\":[{\"status\":\"completed\"}]}' WHERE session_id = ?1", [target]).unwrap();
    delete(&store, target).unwrap();
    assert!(search(&store, "targetunique").unwrap().is_empty());
    assert_eq!(search(&store, "otherunique").unwrap()[0].session_id, Some(other));
    assert!(delete(&store, target).is_err());
    drop(store);
    cleanup(&root);
}

// [ADR-0037.D6] Archiving closes sessions and unarchiving restores their prior state, including after repeated requests.
#[test]
fn archive_closes_and_restores_original_state() {
    let (store, root) = store();
    let active = store.create_session("active").unwrap();
    let closed = store.create_session("closed").unwrap();
    archive(&store, active, true).unwrap();
    archive(&store, active, true).unwrap();
    archive(&store, closed, true).unwrap();
    {
        let conn = store.connection().unwrap();
        assert_eq!(conn.query_row("SELECT state FROM sessions WHERE id = ?1", [active], |row| row.get::<_, String>(0)).unwrap(), "closed");
        assert_eq!(conn.query_row("SELECT state FROM sessions WHERE id = ?1", [closed], |row| row.get::<_, String>(0)).unwrap(), "closed");
    }
    drop(store);
    let store = Store::open(root.join("db.sqlite")).unwrap();
    archive(&store, active, false).unwrap();
    archive(&store, active, false).unwrap();
    archive(&store, closed, false).unwrap();
    {
        let conn = store.connection().unwrap();
        assert_eq!(conn.query_row("SELECT state FROM sessions WHERE id = ?1", [active], |row| row.get::<_, String>(0)).unwrap(), "active");
        assert_eq!(conn.query_row("SELECT state FROM sessions WHERE id = ?1", [closed], |row| row.get::<_, String>(0)).unwrap(), "closed");
    }
    drop(store);
    cleanup(&root);
}

// [ADR-0022.D1] Session effort persists across reopen and unknown sessions are rejected.
#[test]
fn session_effort_persists() {
    let (store, root) = store();
    let id = store.create_session("active").unwrap();
    store.set_session_effort(id, Some("extra")).unwrap();
    assert!(store.set_session_effort(id + 1, None).is_err());
    drop(store);
    let store = Store::open(root.join("db.sqlite")).unwrap();
    assert_eq!(store.session_effort(id).unwrap().as_deref(), Some("extra"));
    store.set_session_effort(id, None).unwrap();
    assert_eq!(store.session_effort(id).unwrap(), None);
    drop(store);
    cleanup(&root);
}

// [ADR-0022.D1] Routed task effort survives plan persistence and approval.
#[test]
fn routed_effort_survives_plan_reopen() {
    let (store, root) = store();
    let id = store.create_session("active").unwrap();
    let mut routed = task("routed", &[]);
    routed.effort = Some("xhigh".into());
    let plan = propose(&store, id, vec![routed]).unwrap();
    approve(&store, id, plan.revision).unwrap();
    drop(store);
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let plan: Plan = serde_json::from_str(&store.load_plan(id).unwrap().unwrap()).unwrap();
    assert_eq!(plan.tasks[0].effort.as_deref(), Some("xhigh"));
    drop(store);
    cleanup(&root);
}

#[test]
fn legacy_plan_without_files_deserializes() {
    // [ADR-0016.D3] Stored plans created before file lists remain readable.
    let raw = r#"{"session_id":1,"revision":1,"phase":"Plan","approved":false,"estimated_tokens":null,"tasks_started":false,"tasks":[{"id":"a","title":"Task","team":"team","harness":"harness","worktree":true,"dependencies":[],"estimated_tokens":null,"status":"queued"}]}"#;
    let plan: Plan = serde_json::from_str(raw).unwrap();
    assert!(plan.tasks[0].files.is_empty());
}

// [ADR-0010.D1] Plan task JSON without pinned deserializes to pinned = false.
#[test]
fn legacy_plan_without_pinned_deserializes() {
    let json = r#"{"id":"t1","title":"Task 1","team":"","harness":"h1","worktree":false,"files":[],"dependencies":[],"status":"queued"}"#;
    let task: PlanTask = serde_json::from_str(json).unwrap();
    assert!(!task.pinned);
}

#[test]
fn direct_harness_plan_does_not_require_a_team() {
    // [ADR-0010.D1] A composer plan can target a harness without a team.
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    let mut direct = task("direct", &[]);
    direct.team.clear();
    assert_eq!(propose(&store, session, vec![direct]).unwrap().tasks[0].team, "");
    cleanup(&root);
}

#[test]
fn approval_gate_and_revision_reset_persist() {
    // [ADR-0010.D1] Unapproved tasks cannot run; revisions invalidate approval across persistence.
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    propose(&store, session, vec![task("a", &[])]).unwrap();
    assert!(transition(&store, session, "a", "running").is_err());
    approve(&store, session, 1).unwrap();
    drop(store);
    let store = Store::open(root.join("db.sqlite")).unwrap();
    assert!(transition(&store, session, "a", "running").is_ok());
    assert!(propose(&store, session, vec![task("a", &[])]).unwrap_err().contains("cancel"));
    cancel(&store, session).unwrap();
    let revised = propose(&store, session, vec![task("a", &[])]).unwrap();
    assert_eq!(revised.revision, 2);
    assert!(!revised.approved);
    assert!(transition(&store, session, "a", "running").is_err());
    cleanup(&root);
}

#[test]
fn invalid_transitions_and_dependencies_are_rejected() {
    // [ADR-0010.D1] Tasks transition legally and dependents wait for completed prerequisites.
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    propose(&store, session, vec![task("a", &[]), task("b", &["a"])]).unwrap();
    assert!(transition(&store, session, "a", "completed").is_err());
    approve(&store, session, 1).unwrap();
    assert!(transition(&store, session, "b", "running").is_err());
    transition(&store, session, "a", "running").unwrap();
    transition(&store, session, "a", "review").unwrap();
    transition(&store, session, "a", "completed").unwrap();
    transition(&store, session, "b", "running").unwrap();
    cleanup(&root);
}


#[test]
fn plan_round_trips_after_store_reopen() {
    // [ADR-0010.D1] Persisted plan metadata and current approval state survive reopening.
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    let expected = propose(&store, session, vec![task("a", &[])]).unwrap();
    approve(&store, session, 1).unwrap();
    drop(store);
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let actual: Plan = serde_json::from_str(&store.load_plan(session).unwrap().unwrap()).unwrap();
    assert_eq!(actual.revision, expected.revision);
    assert!(actual.approved);
    assert_eq!(actual.tasks[0].harness, "harness");
    cleanup(&root);
}

#[test]
fn stale_approval_and_concurrent_revision_are_atomic() {
    // [ADR-0010.D1] Approval must never attach to a revision other than the one accepted.
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    propose(&store, session, vec![task("a", &[])]).unwrap();
    propose(&store, session, vec![task("a", &[])]).unwrap();
    assert!(approve(&store, session, 1).unwrap_err().contains("revision"));
    for _ in 0..32 {
        let before: Plan = serde_json::from_str(&store.load_plan(session).unwrap().unwrap()).unwrap();
        let left = store.clone();
        let right = store.clone();
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
        let other = barrier.clone();
        let approving = std::thread::spawn(move || { other.wait(); approve(&left, session, before.revision) });
        let revising = std::thread::spawn(move || { barrier.wait(); propose(&right, session, vec![task("a", &[])]) });
        let approval = approving.join().unwrap();
        revising.join().unwrap().unwrap();
        let final_plan: Plan = serde_json::from_str(&store.load_plan(session).unwrap().unwrap()).unwrap();
        if let Ok(approved) = approval { assert!(!final_plan.approved || final_plan.revision == approved.revision); }
        assert!(!final_plan.approved);
    }
    cleanup(&root);
}

#[test]
fn tool_policy_enforces_actor_and_running_approved_task() {
    // [ADR-0010.D1] Mutations are denied to the orchestrator and gated for sub-agents.
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    let plan = propose(&store, session, vec![task("a", &[])]).unwrap();
    for tool in [Tool::WriteFile, Tool::EditFile, Tool::MutatingShell, Tool::GitCommit] {
        assert_eq!(ToolPolicy::authorize(Actor::Orchestrator, tool), Err(PolicyError::Denied));
        assert_eq!(ToolPolicy::authorize(Actor::SubAgent { plan: &plan, task_id: "a" }, tool), Err(PolicyError::Denied));
    }
    assert!(ToolPolicy::authorize(Actor::Orchestrator, Tool::ReadFile).is_ok());
    let approved = approve(&store, session, 1).unwrap();
    assert!(ToolPolicy::authorize(Actor::SubAgent { plan: &approved, task_id: "a" }, Tool::WriteFile).is_err());
    let running = transition(&store, session, "a", "running").unwrap();
    assert!(ToolPolicy::authorize(Actor::SubAgent { plan: &running, task_id: "a" }, Tool::WriteFile).is_ok());
    assert!(ToolPolicy::authorize(Actor::SubAgent { plan: &running, task_id: "missing" }, Tool::MutatingShell).is_err());
    cleanup(&root);
}

#[test]
fn lifecycle_retry_cancel_and_accept() {
    // [ADR-0010.D1] Approval, build, review, retry, acceptance and cancellation respect their phases.
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    propose(&store, session, vec![task("a", &[])]).unwrap();
    assert!(accept(&store, session).is_err());
    assert!(cancel(&store, session).is_err());
    assert_eq!(approve(&store, session, 1).unwrap().phase, "Approve");
    assert_eq!(transition(&store, session, "a", "running").unwrap().phase, "Build");
    assert_eq!(transition(&store, session, "a", "failed").unwrap().phase, "Review");
    assert_eq!(transition(&store, session, "a", "queued").unwrap().phase, "Build");
    assert!(propose(&store, session, vec![task("a", &[])]).unwrap_err().contains("cancel"));
    transition(&store, session, "a", "running").unwrap();
    transition(&store, session, "a", "review").unwrap();
    assert_eq!(transition(&store, session, "a", "completed").unwrap().phase, "Review");
    assert_eq!(accept(&store, session).unwrap().phase, "Closed");
    assert!(transition(&store, session, "a", "running").is_err());
    assert!(cancel(&store, session).is_err());
    let second = store.create_session("active").unwrap();
    propose(&store, second, vec![task("b", &[])]).unwrap();
    approve(&store, second, 1).unwrap();
    let cancelled = cancel(&store, second).unwrap();
    assert_eq!(cancelled.phase, "Cancelled");
    assert_eq!(cancelled.tasks[0].status, "cancelled");
    assert!(transition(&store, second, "b", "running").is_err());
    assert_eq!(propose(&store, second, vec![task("b", &[])]).unwrap().revision, 2);
    cleanup(&root);
}

#[test]
fn token_estimates_are_summed_only_when_known() {
    // [ADR-0010.D1] Unknown or zero estimates never masquerade as a zero total.
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    assert_eq!(propose(&store, session, vec![task("a", &[]), task("b", &[])]).unwrap().estimated_tokens, Some(200));
    let mut unknown = task("a", &[]); unknown.estimated_tokens = None;
    assert_eq!(propose(&store, session, vec![unknown]).unwrap().estimated_tokens, None);
    let mut zero = task("a", &[]); zero.estimated_tokens = Some(0);
    assert_eq!(propose(&store, session, vec![zero]).unwrap().estimated_tokens, None);
    let mut zero_with_known = task("zero", &[]); zero_with_known.estimated_tokens = Some(0);
    assert_eq!(propose(&store, session, vec![zero_with_known, task("known", &[])]).unwrap().estimated_tokens, Some(100));
    cleanup(&root);
}

#[test]
fn sessions_persist_metadata_and_are_listed_newest_first() {
    // [ADR-0010.D1] Session identity and workspace preferences survive reopening.
    let (store, root) = store();
    let repo = root.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    std::process::Command::new("git").args(["init", "-q"]).current_dir(&repo).status().unwrap();
    let (repo_root, name) = crate::project::repository_root(&repo).unwrap();
    let project = store.add_project(&name, &repo_root).unwrap();
    let first = store.create_named_session("First", project.id, "/one", false).unwrap();
    let second = store.create_named_session("Second", project.id, "/two", true).unwrap();
    assert!(!first.created_at.is_empty());
    assert_eq!(store.set_session_worktree(first.id, true).unwrap().opt_in_worktree, true);
    assert!(store.set_session_worktree(-1, true).is_err());
    drop(store);
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let sessions = store.list_sessions().unwrap();
    assert_eq!(sessions.len(), 2);
    assert_eq!(sessions[0], second);
    assert_eq!(sessions[1].title, "First");
    assert_eq!(sessions[1].workspace_path, "/one");
    assert!(sessions[1].opt_in_worktree);
    cleanup(&root);
}

#[test]
fn reject_and_invalid_phase_transitions() {
    // [ADR-0010.D1] Rejection blocks approval until a new revision is proposed.
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    propose(&store, session, vec![task("a", &[])]).unwrap();
    assert_eq!(reject(&store, session).unwrap().phase, "Rejected");
    assert!(reject(&store, session).is_err());
    assert!(approve(&store, session, 1).is_err());
    let revised = propose(&store, session, vec![task("a", &[])]).unwrap();
    assert_eq!(revised.revision, 2);
    approve(&store, session, 2).unwrap();
    assert!(reject(&store, session).is_err());
    cleanup(&root);
}

#[test]
fn completed_transition_succeeds_even_when_runner_start_fails() {
    // [ADR-0010.D1] A start failure after completion must not fail the transition command.
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    let t = task("task-1", &[]);
    propose(&store, session, vec![t]).unwrap();
    approve(&store, session, 1).unwrap();
    transition(&store, session, "task-1", "running").unwrap();
    transition(&store, session, "task-1", "review").unwrap();
    let runner = crate::runner::Runner::with_emitter(store.clone(), std::sync::Arc::new(|_, _| {}));
    let res = tauri::async_runtime::block_on(session_task_transition_with(store, &runner, session, "task-1".into(), "completed".into()));
    assert!(res.is_ok());
    let plan = res.unwrap();
    assert_eq!(plan.tasks[0].status, "completed");
    cleanup(&root);
}

#[test]
fn non_git_project_rejects_worktree_opt_in() {
    // [ADR-0019.D2] Non-git project rejects opt_in_worktree on session creation and update
    let (store, root) = store();
    let nongit = root.join("nongit-folder");
    std::fs::create_dir_all(&nongit).unwrap();
    let proj = store.add_project("nongit", nongit.to_str().unwrap()).unwrap();

    let check = || {
        let proj_root = store.project_root(proj.id)?;
        if !crate::project::is_git_repo(std::path::Path::new(&proj_root)) {
            return Err("Not a git repository: worktree isolation is unavailable".to_string());
        }
        store.create_named_session("Session", proj.id, &proj_root, true)
    };
    assert!(check().unwrap_err().contains("Not a git repository: worktree isolation is unavailable"));

    let session = store.create_named_session("Session", proj.id, nongit.to_str().unwrap(), false).unwrap();
    let set_worktree = || {
        let proj_root: String = store.connection()?.query_row(
            "SELECT projects.root_path FROM sessions JOIN projects ON projects.id = sessions.project_id WHERE sessions.id = ?1",
            [session.id],
            |row| row.get(0),
        ).map_err(|e| e.to_string())?;
        if !crate::project::is_git_repo(std::path::Path::new(&proj_root)) {
            return Err("Not a git repository: worktree isolation is unavailable".to_string());
        }
        store.set_session_worktree(session.id, true)
    };
    assert!(set_worktree().unwrap_err().contains("Not a git repository: worktree isolation is unavailable"));
    cleanup(&root);
}

#[test]
fn adr0020_concise_setting_persists_across_reopen_and_validates_session_id() {
    // [ADR-0020.D2] the setting persists across a Store reopen; session_set_concise with an unknown id errors
    let (store, root) = store();
    let repo = root.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    std::process::Command::new("git").args(["init", "-q"]).current_dir(&repo).status().unwrap();
    let (repo_root, name) = crate::project::repository_root(&repo).unwrap();
    let project = store.add_project(&name, &repo_root).unwrap();
    let session = store.create_named_session("Chat", project.id, "/repo", false).unwrap();

    // [ADR-0066.D1] a new session starts with concise replies on
    assert!(session.concise_replies);
    assert!(store.session_concise(session.id).unwrap());
    store.set_session_concise(session.id, false).unwrap();
    assert!(!store.session_concise(session.id).unwrap());

    // Error on unknown id
    assert_eq!(store.set_session_concise(-999, true).unwrap_err(), "unknown session");
    assert_eq!(store.session_concise(-999).unwrap_err(), "unknown session");

    // Enable concise replies
    store.set_session_concise(session.id, true).unwrap();
    assert!(store.session_concise(session.id).unwrap());

    // Survives reopen
    drop(store);
    let store = Store::open(root.join("db.sqlite")).unwrap();
    assert!(store.session_concise(session.id).unwrap());
    let listed = store.list_sessions().unwrap();
    assert_eq!(listed.len(), 1);
    assert!(listed[0].concise_replies);

    cleanup(&root);
}

// [ADR-0021.D2] Model setting persists across reopen, allows clearing, and errors on unknown session id.
#[test]
fn adr0021_model_setting_persists_across_reopen_and_validates_session_id() {
    let (store, root) = store();
    let repo = root.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    std::process::Command::new("git").args(["init", "-q"]).current_dir(&repo).status().unwrap();
    let (repo_root, name) = crate::project::repository_root(&repo).unwrap();
    let project = store.add_project(&name, &repo_root).unwrap();
    let summary = store.create_named_session("Test Session", project.id, "/workspace", false).unwrap();
    assert_eq!(summary.model, None);
    assert_eq!(store.session_model(summary.id).unwrap(), None);

    store.set_session_model(summary.id, Some("claude-sonnet-4-6")).unwrap();
    assert_eq!(store.session_model(summary.id).unwrap(), Some("claude-sonnet-4-6".into()));

    let list = store.list_sessions().unwrap();
    let listed = list.iter().find(|s| s.id == summary.id).unwrap();
    assert_eq!(listed.model, Some("claude-sonnet-4-6".into()));

    drop(store);
    let reopened = Store::open(root.join("db.sqlite")).unwrap();
    assert_eq!(reopened.session_model(summary.id).unwrap(), Some("claude-sonnet-4-6".into()));

    reopened.set_session_model(summary.id, None).unwrap();
    assert_eq!(reopened.session_model(summary.id).unwrap(), None);
    assert!(reopened.set_session_model(99999, Some("claude-sonnet-4-6")).is_err());
    assert!(reopened.session_model(99999).is_err());
    cleanup(&root);
}

// [ADR-0011.D1] Session team setting persists across reopen, allows clearing, and rejects unknown sessions or teams.
#[test]
fn adr0011_session_team_persists_across_reopen_and_validates() {
    let (store, root) = store();
    let repo = root.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    std::process::Command::new("git").args(["init", "-q"]).current_dir(&repo).status().unwrap();
    let (repo_root, name) = crate::project::repository_root(&repo).unwrap();
    let project = store.add_project(&name, &repo_root).unwrap();
    let summary = store.create_named_session("Test Session", project.id, "/workspace", false).unwrap();
    assert_eq!(summary.team, None);
    assert_eq!(store.session_team(summary.id).unwrap(), None);

    // Insert a valid team into the database for testing
    {
        let conn = store.connection().unwrap();
        conn.execute("INSERT INTO teams (id, name, role, is_default) VALUES ('team-1', 'Alpha', 'orchestrator', 1)", []).unwrap();
    }

    // Unknown team is rejected
    assert!(store.set_session_team(summary.id, Some("nonexistent")).is_err());

    // Valid team succeeds and is returned in session_team and list_sessions
    store.set_session_team(summary.id, Some("team-1")).unwrap();
    assert_eq!(store.session_team(summary.id).unwrap(), Some("team-1".into()));

    let list = store.list_sessions().unwrap();
    let listed = list.iter().find(|s| s.id == summary.id).unwrap();
    assert_eq!(listed.team, Some("team-1".into()));

    drop(store);
    let reopened = Store::open(root.join("db.sqlite")).unwrap();
    assert_eq!(reopened.session_team(summary.id).unwrap(), Some("team-1".into()));

    // Clearing team to None
    reopened.set_session_team(summary.id, None).unwrap();
    assert_eq!(reopened.session_team(summary.id).unwrap(), None);

    // Unknown session error
    assert!(reopened.set_session_team(99999, Some("team-1")).is_err());
    assert!(reopened.session_team(99999).is_err());
    cleanup(&root);
}

#[test]
fn session_harness_is_scoped_and_persists_across_reopen() { // [ADR-0038.D3]
    let (store, root) = store();
    let first = store.create_session("active").unwrap();
    let second = store.create_session("active").unwrap();
    store.set_session_harness(first, Some("omp")).unwrap();
    store.set_session_harness(second, Some("codex")).unwrap();
    assert!(store.set_session_harness(first, Some("Claude Code")).is_err());
    assert!(store.set_session_harness(99999, Some("omp")).is_err());
    drop(store);
    let reopened = Store::open(root.join("db.sqlite")).unwrap();
    let sessions = reopened.list_sessions().unwrap();
    assert_eq!(sessions.iter().find(|s| s.id == first).unwrap().harness.as_deref(), Some("omp"));
    assert_eq!(sessions.iter().find(|s| s.id == second).unwrap().harness.as_deref(), Some("codex"));
    drop(reopened);
    cleanup(&root);
}

#[test]
fn revision_guard_rejects_stale_revision_and_keeps_plan() {
    // [ADR-0028.D2] A failed revision leaves the previous plan visible.
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    propose_with(&store, session, vec![task("a", &[])], ProposeGuard::Fresh, Some("Ship it".into())).unwrap();
    propose(&store, session, vec![task("a", &[]), task("b", &[])]).unwrap();
    let error = propose_with(&store, session, vec![task("c", &[])], ProposeGuard::Revision(1), None).unwrap_err();
    assert!(error.contains("revision mismatch"), "{error}");
    let current: Plan = serde_json::from_str(&store.load_plan(session).unwrap().unwrap()).unwrap();
    assert_eq!(current.revision, 2);
    assert_eq!(current.tasks.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), ["a", "b"]);
    let revised = propose_with(&store, session, vec![task("c", &[])], ProposeGuard::Revision(2), None).unwrap();
    assert_eq!(revised.revision, 3);
    cleanup(&root);
}

#[test]
fn revision_guard_rejects_an_approved_plan() {
    // [ADR-0028.D3] A revision that finishes after approval must not un-approve the plan.
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    propose_with(&store, session, vec![task("a", &[])], ProposeGuard::Fresh, Some("Goal".into())).unwrap();
    approve(&store, session, 1).unwrap();
    let error = propose_with(&store, session, vec![task("b", &[])], ProposeGuard::Revision(1), None).unwrap_err();
    assert!(error.contains("before approval"), "{error}");
    let current: Plan = serde_json::from_str(&store.load_plan(session).unwrap().unwrap()).unwrap();
    assert!(current.approved);
    assert_eq!(current.phase, "Approve");
    assert_eq!(current.goal.as_deref(), Some("Goal"));
    cleanup(&root);
}

#[test]
fn closed_plan_can_be_replaced_by_a_fresh_plan() {
    // [ADR-0010.D1] A session whose plan was accepted can take the next goal.
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    propose(&store, session, vec![task("a", &[])]).unwrap();
    approve(&store, session, 1).unwrap();
    assert!(propose_with(&store, session, vec![task("b", &[])], ProposeGuard::Fresh, None).unwrap_err().contains("in progress"));
    transition(&store, session, "a", "running").unwrap();
    transition(&store, session, "a", "review").unwrap();
    transition(&store, session, "a", "completed").unwrap();
    accept(&store, session).unwrap();
    let next = propose_with(&store, session, vec![task("b", &[])], ProposeGuard::Fresh, Some("Next".into())).unwrap();
    assert_eq!((next.revision, next.phase.as_str(), next.approved), (2, "Plan", false));
    assert_eq!(next.tasks[0].status, "queued");
    assert_eq!(next.goal.as_deref(), Some("Next"));
    assert_eq!(propose(&store, session, vec![task("c", &[])]).unwrap().revision, 3);
    cleanup(&root);
}
// [ADR-0010.D1] Client-supplied start_commit is cleared at propose and persisted on actual first start.
#[test]
fn start_commit_cleared_at_propose_and_recorded_once() {
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    let mut injected = task("t1", &[]);
    injected.start_commit = Some("0123456789abcdef0123456789abcdef01234567".into());
    let plan = propose(&store, session, vec![injected]).unwrap();
    assert_eq!(plan.tasks[0].start_commit, None, "client-provided start_commit must be cleared");
    approve(&store, session, plan.revision).unwrap();
    transition(&store, session, "t1", "running").unwrap();

    let recorded = record_start_commit(&store, session, "t1", plan.revision, "1111111111111111111111111111111111111111").unwrap();
    assert_eq!(recorded.tasks[0].start_commit.as_deref(), Some("1111111111111111111111111111111111111111"));

    // Subsequent attempts (retries or team fallback) must not overwrite the initial baseline
    let retried = record_start_commit(&store, session, "t1", plan.revision, "2222222222222222222222222222222222222222").unwrap();
    assert_eq!(retried.tasks[0].start_commit.as_deref(), Some("1111111111111111111111111111111111111111"));

    // Stale revision must be rejected
    assert!(record_start_commit(&store, session, "t1", plan.revision + 1, "3333333333333333333333333333333333333333").is_err());

    drop(store);
    cleanup(&root);
}

// [ADR-0010.D1] start_commit survives database close and reopening.
#[test]
fn start_commit_survives_reopening_store() {
    let (store, root) = store();
    let session = store.create_session("active").unwrap();
    let plan = propose(&store, session, vec![task("t1", &[])]).unwrap();
    approve(&store, session, plan.revision).unwrap();
    transition(&store, session, "t1", "running").unwrap();
    record_start_commit(&store, session, "t1", plan.revision, "commit-sha-val").unwrap();
    drop(store);

    let reopened = Store::open(root.join("db.sqlite")).unwrap();
    let loaded: Plan = serde_json::from_str(&reopened.load_plan(session).unwrap().unwrap()).unwrap();
    assert_eq!(loaded.tasks[0].start_commit.as_deref(), Some("commit-sha-val"));
    drop(reopened);
    cleanup(&root);
}

// [ADR-0018.D1] A direct run whose only task failed leaves the plan in Review; the next message starts a new run.
#[test]
fn settled_one_task_review_plan_is_replaced_by_next_direct_run() {
    let (store, root) = store();
    let session = store.create_session("chat").unwrap();
    propose(&store, session, vec![task("a", &[])]).unwrap();
    let plan = approve(&store, session, 1).unwrap();
    transition(&store, session, "a", "running").unwrap();
    let failed = transition(&store, session, "a", "failed").unwrap();
    assert_eq!((failed.phase.as_str(), plan.revision), ("Review", 1));
    let next = propose(&store, session, vec![task("b", &[])]).unwrap();
    assert_eq!(next.phase, "Plan");
    cleanup(&root);
}

fn sub_task(id: &str) -> PlanTask {
    PlanTask { id: id.into(), title: "question".into(), team: String::new(), harness: "codex".into(), model: Some("gpt-6-luna".into()), effort: None, worktree: false, files: vec![], dependencies: vec![], estimated_tokens: None, status: "running".into(), pinned: true, prompt: Some("question".into()), base_branch: None, start_commit: None }
}

// [ADR-0012.D3] A routed message adds a queued sub-agent beside the running main task without a new revision.
#[test]
fn spawn_subagent_appends_queued_task_to_build_plan() {
    let (store, root) = store();
    let session = store.create_session("chat").unwrap();
    propose(&store, session, vec![task("main", &[])]).unwrap();
    approve(&store, session, 1).unwrap();
    transition(&store, session, "main", "running").unwrap();
    let plan = spawn_subagent(&store, session, sub_task("sub-1")).unwrap();
    assert_eq!((plan.revision, plan.phase.as_str(), plan.tasks_started), (1, "Build", true));
    assert_eq!(plan.tasks.iter().map(|task| (task.id.as_str(), task.status.as_str())).collect::<Vec<_>>(), [("main", "running"), ("sub-1", "queued")]);
    assert_eq!(plan.tasks[1].prompt.as_deref(), Some("question"));
    drop(store);
    let reopened = Store::open(root.join("db.sqlite")).unwrap();
    assert_eq!(reopened.load_plan(session).unwrap().map(|raw| serde_json::from_str::<Plan>(&raw).unwrap()), Some(plan));
    cleanup(&root);
}

// [ADR-0012.D3] A sub-agent can branch from a settled direct run, reopening the plan for building.
#[test]
fn spawn_subagent_reopens_settled_direct_run() {
    let (store, root) = store();
    let session = store.create_session("chat").unwrap();
    propose(&store, session, vec![task("main", &[])]).unwrap();
    approve(&store, session, 1).unwrap();
    transition(&store, session, "main", "running").unwrap();
    transition(&store, session, "main", "review").unwrap();
    assert_eq!(transition(&store, session, "main", "completed").unwrap().phase, "Review");
    let plan = spawn_subagent(&store, session, sub_task("sub-1")).unwrap();
    assert_eq!((plan.revision, plan.phase.as_str(), plan.tasks.len()), (1, "Build", 2));
    cleanup(&root);
}

// [ADR-0012.D3] Invalid sub-agent requests leave the stored plan unchanged.
#[test]
fn spawn_subagent_rejects_invalid_requests() {
    let (store, root) = store();
    let session = store.create_session("chat").unwrap();
    assert!(spawn_subagent(&store, session, sub_task("sub-1")).unwrap_err().contains("does not exist"));
    let proposed = propose(&store, session, vec![task("main", &[])]).unwrap();
    assert!(spawn_subagent(&store, session, sub_task("sub-1")).unwrap_err().contains("not approved"));
    approve(&store, session, 1).unwrap();
    assert!(spawn_subagent(&store, session, sub_task("main-2")).unwrap_err().contains("sub-"));
    let mut no_harness = sub_task("sub-1");
    no_harness.harness = " ".into();
    assert!(spawn_subagent(&store, session, no_harness).unwrap_err().contains("harness"));
    let mut dependent = sub_task("sub-1");
    dependent.dependencies = vec!["main".into()];
    assert!(spawn_subagent(&store, session, dependent).unwrap_err().contains("dependencies"));
    let spawned = spawn_subagent(&store, session, sub_task("sub-1")).unwrap();
    assert!(spawn_subagent(&store, session, sub_task("sub-1")).unwrap_err().contains("already exists"));
    assert_eq!(store.load_plan(session).unwrap().map(|raw| serde_json::from_str::<Plan>(&raw).unwrap()), Some(spawned));
    assert_eq!(proposed.tasks.len(), 1);
    cleanup(&root);
}

// [ADR-0012.D3] A direct run stays live while any sub-agent works, and settles once every task ends.
#[test]
fn settled_direct_run_counts_only_primary_tasks() {
    let (store, root) = store();
    let session = store.create_session("chat").unwrap();
    propose(&store, session, vec![task("main", &[])]).unwrap();
    approve(&store, session, 1).unwrap();
    transition(&store, session, "main", "running").unwrap();
    spawn_subagent(&store, session, sub_task("sub-1")).unwrap();
    transition(&store, session, "sub-1", "running").unwrap();
    transition(&store, session, "main", "review").unwrap();
    let main_done = transition(&store, session, "main", "completed").unwrap();
    assert_eq!(main_done.phase, "Build");
    assert!(!settled_direct_run(&main_done));
    let all_done = transition(&store, session, "sub-1", "failed").unwrap();
    assert_eq!(all_done.phase, "Review");
    assert!(settled_direct_run(&all_done));
    assert_eq!(propose_with(&store, session, vec![task("next", &[])], ProposeGuard::Fresh, None).unwrap().phase, "Plan");
    cleanup(&root);
}

// [ADR-0010.D1] A failed main task with a sub-agent idle in review is settled, so the next run replaces the plan instead of locking the session.
#[test]
fn failed_main_with_idle_subagent_does_not_lock_the_session() {
    let (store, root) = store();
    let session = store.create_session("chat").unwrap();
    propose(&store, session, vec![task("main", &[])]).unwrap();
    approve(&store, session, 1).unwrap();
    transition(&store, session, "main", "running").unwrap();
    spawn_subagent(&store, session, sub_task("sub-1")).unwrap();
    transition(&store, session, "sub-1", "running").unwrap();
    transition(&store, session, "main", "failed").unwrap();
    let locked = transition(&store, session, "sub-1", "review").unwrap();
    assert_eq!(locked.phase, "Build");
    assert!(settled_direct_run(&locked));
    assert_eq!(idle_subagents(&locked), vec!["sub-1".to_string()]);
    assert_eq!(propose_with(&store, session, vec![task("next", &[])], ProposeGuard::Fresh, None).unwrap().phase, "Plan");
    cleanup(&root);
}

// [ADR-0010.D1] A sub-agent that is still running, or a main task that is still live, keeps the plan in progress.
#[test]
fn working_subagent_or_live_main_keeps_the_plan_in_progress() {
    let (store, root) = store();
    let session = store.create_session("chat").unwrap();
    propose(&store, session, vec![task("main", &[])]).unwrap();
    approve(&store, session, 1).unwrap();
    transition(&store, session, "main", "running").unwrap();
    spawn_subagent(&store, session, sub_task("sub-1")).unwrap();
    transition(&store, session, "sub-1", "running").unwrap();
    let live_main = transition(&store, session, "main", "review").unwrap();
    assert!(!settled_direct_run(&live_main));
    let mut working_sub = transition(&store, session, "main", "failed").unwrap();
    assert_eq!(working_sub.tasks[1].status, "running");
    assert!(!settled_direct_run(&working_sub));
    assert!(propose_with(&store, session, vec![task("next", &[])], ProposeGuard::Fresh, None).is_err());
    working_sub.phase = "Plan".into();
    assert!(!settled_direct_run(&working_sub));
    cleanup(&root);
}
