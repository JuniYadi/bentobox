use super::*;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

fn temp() -> std::path::PathBuf {
    let root = std::env::temp_dir().join(format!("bentobox-project-{}-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos(), NEXT_TEMP.fetch_add(1, Ordering::Relaxed)));
    std::fs::create_dir_all(&root).unwrap();
    root
}
/// A complete persisted plan; `statuses` creates one task per entry.
fn plan_json(session_id: i64, phase: &str, statuses: &[&str]) -> String {
    let tasks: Vec<_> = statuses.iter().enumerate().map(|(i, status)| serde_json::json!({
        "id": format!("t{i}"), "title": "t", "team": "dev", "harness": "claude", "worktree": false,
        "dependencies": [], "estimated_tokens": null, "status": status,
    })).collect();
    serde_json::json!({"session_id": session_id, "revision": 1, "phase": phase, "approved": true, "tasks": tasks}).to_string()
}
fn repo(path: &Path) {
    std::fs::create_dir_all(path).unwrap();
    assert!(std::process::Command::new("git").args(["init", "-q"]).current_dir(path).status().unwrap().success());
}

// [ADR-0019.D2] Non-git directories register directly; Git subdirectories resolve to their repository root.
#[test]
fn add_non_git_and_resolve_git_subdirectory() {
    let root = temp();
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let non_repo = root.join("plain");
    std::fs::create_dir_all(&non_repo).unwrap();
    let (plain_root, plain_name) = project_directory(&non_repo, true).unwrap();
    assert_eq!(Path::new(&plain_root), non_repo.canonicalize().unwrap());
    let plain = store.add_project(&plain_name, &plain_root).unwrap();
    assert!(!plain.is_git);
    let repository = root.join("repository");
    repo(&repository);
    let sub = repository.join("src");
    std::fs::create_dir_all(&sub).unwrap();
    let (canonical, _) = repository_root(&repository).unwrap();
    let (sub_root, name) = project_directory(&sub, true).unwrap();
    assert_eq!(canonical, sub_root);
    let git_project = store.add_project(&name, &sub_root).unwrap();
    assert!(git_project.is_git);
    assert_eq!(store.add_project(&name, &canonical).unwrap(), git_project);
    let listed = store.list_projects().unwrap();
    assert_eq!(listed, vec![plain.clone(), git_project.clone()]);
    let tree = store.project_tree().unwrap();
    assert_eq!(tree.iter().map(|entry| &entry.project).collect::<Vec<_>>(), vec![&plain, &git_project]);
    assert_eq!(serde_json::to_value(&plain).unwrap()["isGit"], false);
    assert_eq!(serde_json::to_value(&git_project).unwrap()["isGit"], true);
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0019.D2] Listing and tree reflect repository changes after registration.
#[test]
fn project_git_status_is_recomputed_when_listed() {
    let root = temp();
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let directory = root.join("project");
    std::fs::create_dir_all(&directory).unwrap();
    let (path, name) = project_directory(&directory, true).unwrap();
    assert!(!store.add_project(&name, &path).unwrap().is_git);
    repo(&directory);
    assert!(store.list_projects().unwrap()[0].is_git);
    assert!(store.project_tree().unwrap()[0].project.is_git);
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0019.D2] A leading dash in a directory name is never interpreted as a Git option.
#[test]
fn project_name_starting_with_dash_is_a_git_directory() {
    let root = temp();
    let directory = root.join("-repository");
    repo(&directory);
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let (path, name) = project_directory(&directory, true).unwrap();
    assert_eq!(name, "-repository");
    assert!(store.add_project(&name, &path).unwrap().is_git);
    assert!(store.list_projects().unwrap()[0].is_git);
    assert!(store.project_tree().unwrap()[0].project.is_git);
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0019.D1] Untrusted selected paths must exist and be directories.
#[test]
fn selected_path_must_exist_and_be_a_directory() {
    let root = temp();
    assert!(project_directory(&root.join("missing"), true).is_err());
    let file = root.join("file");
    std::fs::write(&file, "test").unwrap();
    assert!(project_directory(&file, true).unwrap_err().contains("directory"));
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0019.D1] Canonicalization prevents a symlink from hiding a managed worktree path.
#[cfg(unix)]
#[test]
fn selected_symlink_into_managed_worktree_is_rejected() {
    let root = temp();
    let managed = root.join(".bentobox-worktrees").join("task");
    std::fs::create_dir_all(&managed).unwrap();
    let link = root.join("selected");
    std::os::unix::fs::symlink(&managed, &link).unwrap();
    assert!(project_directory(&link, true).unwrap_err().contains(".bentobox-worktrees"));
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0016.D2] Non-terminal plan phase or running task blocks removal unless forced; no-plan and terminal plans are removable.
#[test]
fn remove_protects_nonterminal_plan_or_running_task_and_permits_terminal_or_empty() {
    let root = temp();
    let db = root.join("db.sqlite");
    let repository = root.join("repository");
    repo(&repository);
    let marker = repository.join("keep.txt");
    std::fs::write(&marker, "keep").unwrap();
    let (root_path, name) = repository_root(&repository).unwrap();

    // 1. Session with no plan can be removed without force
    let store = Store::open(&db).unwrap();
    let project = store.add_project(&name, &root_path).unwrap();
    let session_empty = store.create_named_session("empty", project.id, &root_path, false).unwrap();
    assert!(store.remove_project(project.id, false).is_ok());
    assert!(store.list_projects().unwrap().is_empty());

    // 2. Active non-terminal plan blocks removal unless forced
    let project = store.add_project(&name, &root_path).unwrap();
    let session_active = store.create_named_session("active", project.id, &root_path, false).unwrap();
    store.mutate_plan(session_active.id, |_| Ok((plan_json(session_active.id, "Plan", &[]), ()))).unwrap();
    assert!(store.remove_project(project.id, false).unwrap_err().contains("sessions that are not closed or tasks that are running"));
    store.remove_project(project.id, true).unwrap();
    assert_eq!(std::fs::read_to_string(&marker).unwrap(), "keep");

    // 3. Running task in tasks table blocks removal
    let project = store.add_project(&name, &root_path).unwrap();
    let session_task = store.create_named_session("task", project.id, &root_path, false).unwrap();
    store.create_task(session_task.id, "run", "running").unwrap();
    assert!(store.remove_project(project.id, false).unwrap_err().contains("sessions that are not closed or tasks that are running"));
    store.remove_project(project.id, true).unwrap();

    // 4. Terminal plan phases permit removal without force
    for terminal_phase in ["Closed", "Accepted", "Rejected", "Cancelled"] {
        let project = store.add_project(&name, &root_path).unwrap();
        let session_terminal = store.create_named_session("term", project.id, &root_path, false).unwrap();
        store.mutate_plan(session_terminal.id, |_| Ok((plan_json(session_terminal.id, terminal_phase, &[]), ()))).unwrap();
        assert!(store.remove_project(project.id, false).is_ok());
    }

    drop(session_empty);
    drop(store);
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0037.D6] Projects with tasks in review remain registered until those tasks finish.
#[test]
fn removal_rejects_review_tasks_in_persisted_plans_and_task_rows() {
    let root = temp();
    let repository = root.join("repository");
    repo(&repository);
    let marker = repository.join("keep.txt");
    std::fs::write(&marker, "keep").unwrap();
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let (root_path, name) = repository_root(&repository).unwrap();
    let project = store.add_project(&name, &root_path).unwrap();
    let session = store.create_named_session("review", project.id, &root_path, false).unwrap();
    store.mutate_plan(session.id, |_| Ok((plan_json(session.id, "Closed", &["review"]), ()))).unwrap();
    assert!(store.remove_project(project.id, false).is_err());
    assert_eq!(std::fs::read_to_string(&marker).unwrap(), "keep");
    store.mutate_plan(session.id, |_| Ok((plan_json(session.id, "Closed", &["completed"]), ()))).unwrap();
    let task = store.create_task(session.id, "review", "review").unwrap();
    assert!(store.remove_project(project.id, false).is_err());
    store.connection().unwrap().execute("UPDATE tasks SET state = 'completed' WHERE id = ?1", [task]).unwrap();
    store.remove_project(project.id, false).unwrap();
    assert_eq!(std::fs::read_to_string(&marker).unwrap(), "keep");
    drop(store);
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0016.D2] Project sessions expose persisted plan phase and task status.
#[test]
fn project_sessions_round_trip_plan_state() {
    let root = temp();
    let repository = root.join("repo");
    repo(&repository);
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let (root_path, name) = repository_root(&repository).unwrap();
    let project = store.add_project(&name, &root_path).unwrap();
    let session = store.create_named_session("plan", project.id, &root_path, false).unwrap();
    store.mutate_plan(session.id, |_| Ok((plan_json(session.id, "Build", &["running"]), ()))).unwrap();
    let item = store.project_sessions(project.id).unwrap().pop().unwrap();
    assert_eq!(item.id, session.id);
    assert_eq!(item.title, "plan");
    assert_eq!(item.phase.as_deref(), Some("Build"));
    assert_eq!(item.task_statuses, vec!["running"]);
    assert_eq!(item.state, "active");
    std::fs::remove_dir_all(root).unwrap();
}
// [ADR-0016.D2] Version two sessions are grouped by canonical repository root; invalid paths remain unlinked.
#[test]
fn v2_migration_groups_sessions_and_leaves_unresolvable_paths_unlinked() {
    let root = temp();
    let repository = root.join("repo");
    repo(&repository);
    let sub = repository.join("nested");
    std::fs::create_dir_all(&sub).unwrap();
    let invalid = root.join("not-git");
    std::fs::create_dir_all(&invalid).unwrap();
    let path = root.join("db.sqlite");
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute_batch("CREATE TABLE sessions (id INTEGER PRIMARY KEY, state TEXT NOT NULL, title TEXT NOT NULL, workspace_path TEXT NOT NULL, opt_in_worktree INTEGER NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE tasks (id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES sessions(id), title TEXT NOT NULL, state TEXT NOT NULL, UNIQUE(id, session_id));
        CREATE TABLE task_dependencies (session_id INTEGER NOT NULL, task_id INTEGER NOT NULL, depends_on_id INTEGER NOT NULL, PRIMARY KEY(task_id, depends_on_id), FOREIGN KEY(task_id, session_id) REFERENCES tasks(id, session_id), FOREIGN KEY(depends_on_id, session_id) REFERENCES tasks(id, session_id), CHECK(task_id != depends_on_id));
        CREATE TABLE events (id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES sessions(id), task_id INTEGER, kind TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), FOREIGN KEY(task_id, session_id) REFERENCES tasks(id, session_id));
        CREATE INDEX events_session_id_id ON events(session_id, id);
        CREATE TABLE capability_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE session_plans (session_id INTEGER PRIMARY KEY REFERENCES sessions(id), plan TEXT NOT NULL);
        PRAGMA user_version = 2;").unwrap();
    conn.execute("INSERT INTO sessions VALUES (1,'active','one',?1,0,'now')", [repository.to_str().unwrap()]).unwrap();
    conn.execute("INSERT INTO sessions VALUES (2,'active','two',?1,0,'now')", [sub.to_str().unwrap()]).unwrap();
    conn.execute("INSERT INTO sessions VALUES (3,'active','orphan',?1,0,'now')", [invalid.to_str().unwrap()]).unwrap();
    conn.execute("INSERT INTO events (session_id, kind, payload) VALUES (1, 'user_message', '{\"text\":\"historical event\"}')", []).unwrap();
    drop(conn);
    let store = Store::open(&path).unwrap();
    let conn = store.connection().unwrap();
    let projects: i64 = conn.query_row("SELECT count(*) FROM projects", [], |row| row.get(0)).unwrap();
    let linked: i64 = conn.query_row("SELECT count(DISTINCT project_id) FROM sessions WHERE id IN (1,2)", [], |row| row.get(0)).unwrap();
    let unlinked: Option<i64> = conn.query_row("SELECT project_id FROM sessions WHERE id=3", [], |row| row.get(0)).unwrap();
    let event_count: i64 = conn.query_row("SELECT count(*) FROM events WHERE session_id = 1 AND json_extract(payload, '$.text') = 'historical event'", [], |row| row.get(0)).unwrap();
    let indexed_count: i64 = conn.query_row("SELECT count(*) FROM search_index WHERE search_index MATCH 'historical'", [], |row| row.get(0)).unwrap();
    assert_eq!(event_count, 1);
    assert_eq!(indexed_count, 1);
    assert_eq!(projects, 1);
    assert_eq!(linked, 1);
    assert_eq!(unlinked, None);
    drop(conn);
    drop(store);
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0016.D2] Unassigned sessions are returned by unassigned_sessions and tree groups projects and sessions in one call.
#[test]
fn project_tree_and_unassigned_sessions() {
    let root = temp();
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let repo1 = root.join("repo1");
    let repo2 = root.join("repo2");
    repo(&repo1);
    repo(&repo2);
    let (root1, name1) = repository_root(&repo1).unwrap();
    let (root2, name2) = repository_root(&repo2).unwrap();
    let p1 = store.add_project(&name1, &root1).unwrap();
    let p2 = store.add_project(&name2, &root2).unwrap();

    let s1 = store.create_named_session("s1", p1.id, &root1, false).unwrap();
    let orphan = {
        let conn = store.connection().unwrap();
        conn.execute("INSERT INTO sessions (state, title, project_id, workspace_path, opt_in_worktree, created_at) VALUES ('active', 'orphan-session', NULL, ?1, 0, 'now')", [&root1]).unwrap();
        conn.last_insert_rowid()
    };

    let unassigned = store.unassigned_sessions().unwrap();
    assert_eq!(unassigned.len(), 1);
    assert_eq!(unassigned[0].id, orphan);
    assert_eq!(unassigned[0].title, "orphan-session");

    let tree = store.project_tree().unwrap();
    assert_eq!(tree.len(), 2);
    let entry1 = tree.iter().find(|e| e.project.id == p1.id).unwrap();
    assert_eq!(entry1.sessions.len(), 1);
    assert_eq!(entry1.sessions[0].id, s1.id);
    let entry2 = tree.iter().find(|e| e.project.id == p2.id).unwrap();
    assert!(entry2.sessions.is_empty());

    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0016.D2] Path normalization expands leading ~ and rejects .bentobox-worktrees paths.
#[test]
fn repository_root_path_expansion_and_worktree_rejection() {
    let root = temp();
    let home_dir = std::path::PathBuf::from(std::env::var_os("HOME").unwrap()).join(root.file_name().unwrap());
    let repo_dir = home_dir.join("my-repo");
    repo(&repo_dir);

    let tilde_path = Path::new("~").join(root.file_name().unwrap()).join("my-repo");
    let (canonical, name) = repository_root(&tilde_path).unwrap();
    assert_eq!(name, "my-repo");
    assert_eq!(canonical, repo_dir.canonicalize().unwrap().to_str().unwrap());

    let worktree_repo = root.join(".bentobox-worktrees").join("child-repo");
    repo(&worktree_repo);
    assert!(repository_root(&worktree_repo).unwrap_err().contains(".bentobox-worktrees"));
    // [ADR-0019.D1] The folder-picker path cannot bypass managed-worktree rejection.
    assert!(project_directory(&worktree_repo, true).unwrap_err().contains(".bentobox-worktrees"));

    std::fs::remove_dir_all(home_dir).unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0016.D2] A project whose plans ended in Review with no live task can be removed without force.
#[test]
fn removal_allows_review_plans_with_settled_tasks() {
    let root = temp();
    let repository = root.join("repository");
    repo(&repository);
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let (root_path, name) = repository_root(&repository).unwrap();
    let project = store.add_project(&name, &root_path).unwrap();
    let session = store.create_named_session("failed", project.id, &root_path, false).unwrap();
    let task = crate::session::PlanTask { id: "a".into(), title: "a".into(), team: String::new(), harness: "h".into(), model: None, effort: None, worktree: false, files: vec![], dependencies: vec![], estimated_tokens: None, status: String::new(), pinned: false, prompt: None, base_branch: None, start_commit: None };
    crate::session::propose(&store, session.id, vec![task]).unwrap();
    crate::session::approve(&store, session.id, 1).unwrap();
    crate::session::transition(&store, session.id, "a", "running").unwrap();
    assert_eq!(crate::session::transition(&store, session.id, "a", "failed").unwrap().phase, "Review");
    store.remove_project(project.id, false).unwrap();
    drop(store);
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0016.D2] A multi-task plan in Review still awaits acceptance, so it keeps its project registered.
#[test]
fn removal_rejects_multi_task_review_plan_awaiting_acceptance() {
    let root = temp();
    let repository = root.join("repository");
    repo(&repository);
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let (root_path, name) = repository_root(&repository).unwrap();
    let project = store.add_project(&name, &root_path).unwrap();
    let session = store.create_named_session("multi", project.id, &root_path, false).unwrap();
    let task = |id: &str| crate::session::PlanTask { id: id.into(), title: id.into(), team: String::new(), harness: "h".into(), model: None, effort: None, worktree: false, files: vec![], dependencies: vec![], estimated_tokens: None, status: String::new(), pinned: false, prompt: None, base_branch: None, start_commit: None };
    crate::session::propose(&store, session.id, vec![task("a"), task("b")]).unwrap();
    crate::session::approve(&store, session.id, 1).unwrap();
    let mut last = None;
    for id in ["a", "b"] {
        for next in ["running", "review", "completed"] { last = Some(crate::session::transition(&store, session.id, id, next).unwrap()); }
    }
    assert_eq!(last.unwrap().phase, "Review");
    assert!(store.remove_project(project.id, false).is_err());
    drop(store);
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0012.D3] A settled direct run with finished sub-agents no longer keeps its project registered.
#[test]
fn removal_allows_settled_direct_run_with_finished_sub_agents() {
    let root = temp();
    let repository = root.join("repository");
    repo(&repository);
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let (root_path, name) = repository_root(&repository).unwrap();
    let project = store.add_project(&name, &root_path).unwrap();
    let session = store.create_named_session("chat", project.id, &root_path, false).unwrap();
    let task = |id: &str| crate::session::PlanTask { id: id.into(), title: id.into(), team: String::new(), harness: "h".into(), model: None, effort: None, worktree: false, files: vec![], dependencies: vec![], estimated_tokens: None, status: String::new(), pinned: true, prompt: None, base_branch: None, start_commit: None };
    crate::session::propose(&store, session.id, vec![task("main")]).unwrap();
    crate::session::approve(&store, session.id, 1).unwrap();
    crate::session::transition(&store, session.id, "main", "running").unwrap();
    crate::session::spawn_subagent(&store, session.id, task("sub-1")).unwrap();
    crate::session::transition(&store, session.id, "sub-1", "running").unwrap();
    assert!(crate::session::transition(&store, session.id, "main", "completed").is_err());
    crate::session::transition(&store, session.id, "main", "review").unwrap();
    assert_eq!(crate::session::transition(&store, session.id, "main", "completed").unwrap().phase, "Build");
    assert!(store.remove_project(project.id, false).is_err());
    assert_eq!(crate::session::transition(&store, session.id, "sub-1", "failed").unwrap().phase, "Review");
    store.remove_project(project.id, false).unwrap();
    drop(store);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn reorder_projects_persists_custom_order() {
    let root = temp();
    let p1_dir = root.join("zeta");
    let p2_dir = root.join("alpha");
    let p3_dir = root.join("middle");
    std::fs::create_dir_all(&p1_dir).unwrap();
    std::fs::create_dir_all(&p2_dir).unwrap();
    std::fs::create_dir_all(&p3_dir).unwrap();
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let p1 = store.add_project("zeta", p1_dir.to_str().unwrap()).unwrap();
    let p2 = store.add_project("alpha", p2_dir.to_str().unwrap()).unwrap();
    let p3 = store.add_project("middle", p3_dir.to_str().unwrap()).unwrap();
    assert_eq!(store.list_projects().unwrap().iter().map(|p| p.id).collect::<Vec<_>>(), vec![p1.id, p2.id, p3.id]);
    store.reorder_projects(&[p3.id, p1.id, p2.id]).unwrap();
    assert_eq!(store.list_projects().unwrap().iter().map(|p| p.id).collect::<Vec<_>>(), vec![p3.id, p1.id, p2.id]);
    assert_eq!(store.project_tree().unwrap().iter().map(|e| e.project.id).collect::<Vec<_>>(), vec![p3.id, p1.id, p2.id]);
    drop(store);
    std::fs::remove_dir_all(root).unwrap();
}

// [ADR-0016.D2] Sessions inside each project and unassigned list sort by latest activity without changing project order.
#[test]
fn sessions_sort_by_last_activity_without_reordering_projects() {
    let root = temp();
    let p1_dir = root.join("first");
    let p2_dir = root.join("second");
    std::fs::create_dir_all(&p1_dir).unwrap();
    std::fs::create_dir_all(&p2_dir).unwrap();
    let store = Store::open(root.join("db.sqlite")).unwrap();
    let p1 = store.add_project("first", p1_dir.to_str().unwrap()).unwrap();
    let p2 = store.add_project("second", p2_dir.to_str().unwrap()).unwrap();

    let s1_old = store.create_named_session("s1-old", p1.id, p1_dir.to_str().unwrap(), false).unwrap();
    let s1_new = store.create_named_session("s1-new", p1.id, p1_dir.to_str().unwrap(), false).unwrap();
    let s2_old = store.create_named_session("s2-old", p2.id, p2_dir.to_str().unwrap(), false).unwrap();
    let s2_new = store.create_named_session("s2-new", p2.id, p2_dir.to_str().unwrap(), false).unwrap();

    let (u_old, u_new) = {
        let conn = store.connection().unwrap();
        conn.execute("UPDATE sessions SET created_at = '2026-01-01T00:00:00.000Z' WHERE id IN (?1, ?2)", params![s1_old.id, s2_old.id]).unwrap();
        conn.execute("UPDATE sessions SET created_at = '2026-01-02T00:00:00.000Z' WHERE id IN (?1, ?2)", params![s1_new.id, s2_new.id]).unwrap();
        conn.execute("INSERT INTO events (session_id, kind, payload, created_at) VALUES (?1, 'user_message', '{\"text\":\"ping\"}', '2026-01-03T00:00:00.000Z')", [s1_old.id]).unwrap();
        conn.execute("INSERT INTO events (session_id, kind, payload, created_at) VALUES (?1, 'user_message', '{\"text\":\"newer\"}', '2026-01-05T00:00:00.000Z')", [s2_old.id]).unwrap();

        conn.execute("INSERT INTO sessions (state, title, project_id, workspace_path, opt_in_worktree, created_at) VALUES ('active', 'u-old', NULL, ?1, 0, '2026-01-01T00:00:00.000Z')", [p1_dir.to_str().unwrap()]).unwrap();
        let u_old = conn.last_insert_rowid();
        conn.execute("INSERT INTO sessions (state, title, project_id, workspace_path, opt_in_worktree, created_at) VALUES ('active', 'u-new', NULL, ?1, 0, '2026-01-02T00:00:00.000Z')", [p1_dir.to_str().unwrap()]).unwrap();
        let u_new = conn.last_insert_rowid();
        conn.execute("INSERT INTO events (session_id, kind, payload, created_at) VALUES (?1, 'user_message', '{\"text\":\"bump\"}', '2026-01-04T00:00:00.000Z')", [u_old]).unwrap();
        (u_old, u_new)
    };

    let tree = store.project_tree().unwrap();
    assert_eq!(tree.iter().map(|e| e.project.id).collect::<Vec<_>>(), vec![p1.id, p2.id]);
    assert_eq!(tree[0].sessions.iter().map(|s| s.id).collect::<Vec<_>>(), vec![s1_old.id, s1_new.id]);
    assert_eq!(tree[1].sessions.iter().map(|s| s.id).collect::<Vec<_>>(), vec![s2_old.id, s2_new.id]);
    assert_eq!(store.project_sessions(p1.id).unwrap().iter().map(|s| s.id).collect::<Vec<_>>(), vec![s1_old.id, s1_new.id]);
    assert_eq!(store.unassigned_sessions().unwrap().iter().map(|s| s.id).collect::<Vec<_>>(), vec![u_old, u_new]);

    drop(store);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn project_tree_lists_tracked_pull_requests() { // [ADR-0052.D9]
    let store = Store::open(std::env::temp_dir().join(format!("bentobox-sidebar-prs-{}-{}.sqlite", std::process::id(), uuid::Uuid::new_v4()))).unwrap();
    let id = store.create_session("idle").unwrap();
    for number in [9, 3] {
        store.record_session_pr(id, &crate::github::pr_tracking::ParsedPrUrl { url: format!("https://github.com/o/r/pull/{number}"), repo: "o/r".into(), number }, None).unwrap();
    }
    let sessions = store.unassigned_sessions().unwrap();
    let numbers: Vec<u64> = sessions[0].pull_requests.iter().map(|pr| pr.number).collect();
    assert_eq!(numbers, vec![3, 9]);
}
