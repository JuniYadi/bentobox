use super::*;
use std::process::Command;

#[test]
fn running_and_review_worktrees_are_never_pruned() { // [ADR-0030.D4]
    let dir = std::env::temp_dir().join(format!("bentobox-prune-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    let repo = dir.join("repo");
    std::fs::create_dir(&repo).unwrap();
    let git = |args: &[&str]| { let output = Command::new("git").current_dir(&repo).args(args).output().unwrap(); assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr)); };
    git(&["init", "-b", "main"]); git(&["config", "user.email", "test@example.invalid"]); git(&["config", "user.name", "test"]);
    std::fs::write(repo.join("file"), "base").unwrap(); git(&["add", "file"]); git(&["commit", "-m", "initial"]);
    let active = workspace::create(&repo, "task", "main", true).unwrap().unwrap();
    let review = workspace::create(&repo, "review", "main", true).unwrap().unwrap();
    let inactive = workspace::create(&repo, "inactive", "main", true).unwrap().unwrap();
    std::fs::write(std::path::Path::new(&inactive.worktree.path).join("unsaved"), "precious").unwrap();
    let store = Store::open(dir.join("store.sqlite")).unwrap();
    let session = store.create_session("test").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_str().unwrap(), session]).unwrap();
    let review_confirmation = vec![workspace::ConfirmedWorktree { path: review.worktree.path.clone(), instance: review.worktree.instance.clone().unwrap() }];
    let review_task = PlanTask { id: "review".into(), title: "Review changes".into(), team: String::new(), harness: "omp".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: vec![], estimated_tokens: None, pinned: false, prompt: None, base_branch: None, start_commit: None, status: "queued".into() };
    let plan = session::propose(&store, session, vec![review_task]).unwrap();
    session::approve(&store, session, plan.revision).unwrap();
    session::transition(&store, session, "review", "running").unwrap();
    session::transition(&store, session, "review", "review").unwrap();
    let runner = Runner::with_emitter(store.clone(), Arc::new(|_, _| {}));
    let (stop, _) = watch::channel(false);
    let control = Arc::new(TaskControl { events: Arc::new(Mutex::new(EventWriter::new(store, session, "task".into(), runner.emit.clone()))), pending: Mutex::new(HashMap::new()), active_session: Mutex::new(None), send_queue: Mutex::new(SendQueue { messages: VecDeque::new(), closed: false }), turn_started: Mutex::new(Some(std::time::Instant::now())), dequeue_hook: Mutex::new(None), prompt_notify: Arc::new(tokio::sync::Notify::new()), abort: Mutex::new(None), preserve_worktree: AtomicBool::new(false), keep_worktree: AtomicBool::new(false), revision: 1, stop });
    runner.registry.lock().unwrap().running.insert((session, "task".into()), control);
    let candidates = runner.prune_candidates(repo.to_str().unwrap()).unwrap();
    assert_eq!(candidates.len(), 1);
    assert_eq!(candidates[0].path, inactive.worktree.path);
    let protected = runner.prune_worktrees(repo.to_str().unwrap(), &review_confirmation).unwrap();
    assert!(protected.removed.is_empty());
    assert_eq!(protected.failures.len(), 1);
    assert!(protected.failures[0].error.contains("active task"));
    assert!(std::path::Path::new(&review.worktree.path).exists());
    let confirmed: Vec<_> = candidates.iter().map(|item| workspace::ConfirmedWorktree { path: item.path.clone(), instance: item.instance.clone().unwrap() }).collect();
    let lease = workspace::lock_task(&repo, "inactive").unwrap();
    let removal_error = workspace::guarded_remove(&runner, &repo, "inactive", std::path::Path::new(&confirmed[0].path), &confirmed[0].instance, true, true).unwrap_err();
    assert!(removal_error.contains("in use"));
    assert!(std::path::Path::new(&inactive.worktree.path).exists());
    let blocked = runner.prune_worktrees(repo.to_str().unwrap(), &confirmed).unwrap();
    assert!(blocked.removed.is_empty());
    assert_eq!(blocked.failures.len(), 1);
    assert!(std::path::Path::new(&inactive.worktree.path).exists());
    drop(lease);
    let pruned = runner.prune_worktrees(repo.to_str().unwrap(), &confirmed).unwrap();
    assert_eq!(pruned.removed, vec![inactive.worktree.path.clone()]);
    assert!(pruned.failures.is_empty());
    assert!(std::path::Path::new(&active.worktree.path).exists());
    assert!(std::path::Path::new(&review.worktree.path).exists());
    assert!(!std::path::Path::new(&inactive.worktree.path).exists());
    assert!(runner.prune_candidates(repo.to_str().unwrap()).unwrap().is_empty());
    let backup = std::fs::read_dir(dir.join("worktree-backups")).unwrap().next().unwrap().unwrap().path();
    assert!(std::fs::read_to_string(backup).unwrap().contains("precious"));
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn prune_continues_past_a_worktree_it_cannot_remove_and_reports_both() { // [ADR-0030.D4]
    let dir = std::env::temp_dir().join(format!("bentobox-prune-mixed-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    let repo = dir.join("repo");
    std::fs::create_dir(&repo).unwrap();
    let git = |args: &[&str]| { let output = Command::new("git").current_dir(&repo).args(args).output().unwrap(); assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr)); };
    git(&["init", "-b", "main"]); git(&["config", "user.email", "test@example.invalid"]); git(&["config", "user.name", "test"]);
    std::fs::write(repo.join(".gitignore"), "*.cache\n").unwrap(); std::fs::write(repo.join("file"), "base").unwrap();
    git(&["add", ".gitignore", "file"]); git(&["commit", "-m", "initial"]);
    // Three inactive worktrees; the middle id sorts between the others so an early abort would skip a removable one either way.
    let first = workspace::create(&repo, "a-first", "main", true).unwrap().unwrap().worktree;
    let blocked = workspace::create(&repo, "b-blocked", "main", true).unwrap().unwrap().worktree;
    let last = workspace::create(&repo, "c-last", "main", true).unwrap().unwrap().worktree;
    std::fs::write(std::path::Path::new(&blocked.path).join("build.cache"), "ignored but not disposable").unwrap();
    let store = Store::open(dir.join("store.sqlite")).unwrap();
    let runner = Runner::with_emitter(store, Arc::new(|_, _| {}));

    let confirmed: Vec<_> = runner.prune_candidates(repo.to_str().unwrap()).unwrap().into_iter().map(|item| workspace::ConfirmedWorktree { path: item.path, instance: item.instance.unwrap() }).collect();
    let pruned = runner.prune_worktrees(repo.to_str().unwrap(), &confirmed).unwrap();

    let mut removed = pruned.removed.clone();
    removed.sort();
    let mut expected = vec![first.path.clone(), last.path.clone()];
    expected.sort();
    assert_eq!(removed, expected, "every removable worktree is removed even though another one failed");
    assert_eq!(pruned.failures.len(), 1);
    assert_eq!(pruned.failures[0].path, blocked.path);
    assert!(pruned.failures[0].error.contains("ignored files"), "{}", pruned.failures[0].error);
    assert!(!std::path::Path::new(&first.path).exists());
    assert!(!std::path::Path::new(&last.path).exists());
    assert!(std::path::Path::new(&blocked.path).join("build.cache").exists(), "the worktree with ignored files is preserved");
    let remaining = runner.prune_candidates(repo.to_str().unwrap()).unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].path, blocked.path);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn collision_retry_and_losing_cancel_preserve_the_owner() { // [ADR-0003.D1]
    let dir = std::env::temp_dir().join(format!("bentobox-claims-{}", uuid::Uuid::new_v4()));
    let repo = dir.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    let git = |args: &[&str]| { let output = Command::new("git").current_dir(&repo).args(args).output().unwrap(); assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr)); };
    git(&["init", "-b", "main"]); git(&["config", "user.email", "test@example.invalid"]); git(&["config", "user.name", "test"]);
    std::fs::write(repo.join("file"), "base").unwrap(); git(&["add", "file"]); git(&["commit", "-m", "initial"]);
    let store = Store::open(dir.join("store.sqlite")).unwrap();
    let first = store.create_session("test").unwrap();
    let second = store.create_session("test").unwrap();
    for id in [first, second] {
        store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_str().unwrap(), id]).unwrap();
        let task = PlanTask { id: "task-1".into(), title: "Task".into(), team: String::new(), harness: "omp".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: vec![], estimated_tokens: None, pinned: false, prompt: None, base_branch: None, start_commit: None, status: "queued".into() };
        let mut incoming = serde_json::to_value(&task).unwrap();
        incoming["worktree_claim"] = serde_json::json!("client-forged-claim");
        let task: PlanTask = serde_json::from_value(incoming).unwrap();
        let plan = session::propose(&store, id, vec![task]).unwrap();
        session::approve(&store, id, plan.revision).unwrap();
    }
    let owner = store.worktree_claim(first, 1, "task-1", true).unwrap().unwrap();
    let loser = store.worktree_claim(second, 1, "task-1", true).unwrap().unwrap();
    assert_ne!(owner, loser);
    assert_ne!(owner, "client-forged-claim");
    assert_ne!(loser, "client-forged-claim");
    let winner = workspace::create_claimed(&repo, "task-1", "main", None, 10, &[], &owner).unwrap().unwrap();
    store.establish_worktree_claim(first, 1, "task-1", &owner).unwrap();
    let path = std::path::PathBuf::from(&winner.worktree.path);
    std::fs::write(path.join("precious"), "winner data").unwrap();
    assert_eq!(workspace::create_claimed(&repo, "task-1", "main", None, 10, &[], &owner).unwrap().unwrap().worktree.path, winner.worktree.path);
    let collision = workspace::create_claimed(&repo, "task-1", "main", None, 10, &[], &loser).unwrap_err();
    assert!(collision.contains("belongs to another task"));
    assert!(collision.contains("Settings > Worktrees"));
    assert!(workspace::create_claimed(&repo, "task-1", "main", None, 10, &[], "forged").is_err());
    assert!(workspace::session_worktree(&store, second, &repo, "task-1").is_err());
    assert_eq!(workspace::session_worktree(&store, first, &repo, "task-1").unwrap(), Some(path.clone()));
    let marker_dir = Command::new("git").current_dir(&path).args(["rev-parse", "--absolute-git-dir"]).output().unwrap();
    assert!(marker_dir.status.success());
    let marker = std::path::PathBuf::from(String::from_utf8(marker_dir.stdout).unwrap().trim()).join("bentobox-claim");
    std::fs::write(&marker, &loser).unwrap();
    assert!(workspace::session_worktree(&store, second, &repo, "task-1").is_err(), "a forged marker cannot establish a losing claim");
    assert!(workspace::session_worktree(&store, first, &repo, "task-1").is_err());
    std::fs::write(&marker, &owner).unwrap();
    let legacy = workspace::create(&repo, "legacy", "main", true).unwrap().unwrap();
    assert!(workspace::create_claimed(&repo, "legacy", "main", None, 10, &[], &owner).is_err());
    assert!(std::path::Path::new(&legacy.worktree.path).exists());
    let runner = Runner::with_emitter(store, Arc::new(|_, _| {}));
    runner.cancel_session(second).unwrap();
    assert_eq!(std::fs::read_to_string(path.join("precious")).unwrap(), "winner data");
    let old_task = runner.plan(first).unwrap().unwrap().tasks.remove(0);
    session::delete(&runner.store, first).unwrap();
    session::delete(&runner.store, second).unwrap();
    let reused = runner.store.create_session("test").unwrap();
    assert_eq!(reused, first);
    runner.store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_str().unwrap(), reused]).unwrap();
    let plan = session::propose(&runner.store, reused, vec![old_task]).unwrap();
    let fresh = runner.store.worktree_claim(reused, plan.revision, "task-1", true).unwrap().unwrap();
    assert_ne!(fresh, owner);
    assert!(workspace::session_worktree(&runner.store, reused, &repo, "task-1").is_err());
    assert_eq!(std::fs::read_to_string(path.join("precious")).unwrap(), "winner data");
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn task_and_repository_locks_exclude_independent_handles() { // [ADR-0003.D1]
    let dir = std::env::temp_dir().join(format!("bentobox-locks-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    assert!(Command::new("git").current_dir(&dir).args(["init", "-b", "main"]).status().unwrap().success());
    let repo_lock = workspace::lock_repository(&dir).unwrap();
    assert!(workspace::lock_repository(&dir).is_err());
    drop(repo_lock);
    let task_lock = workspace::lock_task(&dir, "task-1").unwrap();
    assert!(workspace::lock_task(&dir, "task-1").is_err());
    assert!(workspace::lock_task(&dir, "task-2").is_ok());
    drop(task_lock);
    assert!(workspace::lock_task(&dir, "task-1").is_ok());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn repository_lock_waits_for_transient_contention() { // [ADR-0003.D1]
    let dir = std::env::temp_dir().join(format!("bentobox-lock-wait-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    assert!(Command::new("git").current_dir(&dir).args(["init", "-b", "main"]).status().unwrap().success());
    let held = workspace::lock_repository(&dir).unwrap();
    let other = dir.clone();
    let thread = std::thread::spawn(move || workspace::lock_repository(&other));
    std::thread::sleep(std::time::Duration::from_millis(100));
    drop(held);
    drop(thread.join().unwrap().unwrap());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn advisory_locks_exclude_another_process() { // [ADR-0003.D1]
    if let Some(path) = std::env::var_os("BENTOBOX_LOCK_TEST_CHILD") {
        let repo = std::path::PathBuf::from(path);
        let _repo_lock = workspace::lock_repository(&repo).unwrap();
        let _task_lock = workspace::lock_task(&repo, "task-1").unwrap();
        std::fs::write(repo.join("ready"), "ready").unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(60);
        while !repo.join("stop").exists() && std::time::Instant::now() < deadline { std::thread::sleep(std::time::Duration::from_millis(10)); }
        return;
    }
    let repo = std::env::temp_dir().join(format!("bentobox-lock-process-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&repo).unwrap();
    assert!(Command::new("git").current_dir(&repo).args(["init", "-b", "main"]).status().unwrap().success());
    let mut child = Command::new(std::env::current_exe().unwrap()).args(["--exact", "runner::prune_tests::advisory_locks_exclude_another_process", "--nocapture"]).env("BENTOBOX_LOCK_TEST_CHILD", &repo).spawn().unwrap();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while !repo.join("ready").exists() && std::time::Instant::now() < deadline { std::thread::sleep(std::time::Duration::from_millis(10)); }
    let ready = repo.join("ready").exists();
    let repository_blocked = workspace::lock_repository(&repo).is_err();
    let task_blocked = workspace::lock_task(&repo, "task-1").is_err();
    std::fs::write(repo.join("stop"), "stop").unwrap();
    let status = child.wait().unwrap();
    assert!(ready, "child was not ready");
    assert!(status.success(), "child did not exit cleanly");
    assert!(repository_blocked, "repository was not blocked");
    assert!(task_blocked, "task was not blocked");
    assert!(workspace::lock_repository(&repo).is_ok());
    std::fs::remove_dir_all(repo).unwrap();
}

#[test]
fn prune_removes_only_confirmed_instances_and_preserves_replacements() { // [ADR-0030.D4]
    let dir = std::env::temp_dir().join(format!("bentobox-prune-confirmed-{}", uuid::Uuid::new_v4()));
    let repo = dir.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    let git = |args: &[&str]| { let output = Command::new("git").current_dir(&repo).args(args).output().unwrap(); assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr)); };
    git(&["init", "-b", "main"]); git(&["config", "user.email", "test@example.invalid"]); git(&["config", "user.name", "test"]);
    std::fs::write(repo.join("file"), "base").unwrap(); git(&["add", "file"]); git(&["commit", "-m", "initial"]);
    let a = workspace::create(&repo, "a", "main", true).unwrap().unwrap().worktree;
    let b = workspace::create(&repo, "b", "main", true).unwrap().unwrap().worktree;
    let c = workspace::create(&repo, "c", "main", true).unwrap().unwrap().worktree;
    let confirmed = vec![workspace::ConfirmedWorktree { path: a.path.clone(), instance: a.instance.unwrap() }, workspace::ConfirmedWorktree { path: c.path.clone(), instance: c.instance.unwrap() }];
    git(&["worktree", "remove", "--", &c.path]); git(&["branch", "-D", "bentobox/c"]);
    workspace::create(&repo, "c", "main", true).unwrap().unwrap();
    std::fs::write(std::path::Path::new(&c.path).join("sentinel"), "keep").unwrap();
    let runner = Runner::with_emitter(Store::open(dir.join("store.sqlite")).unwrap(), Arc::new(|_, _| {}));
    assert!(workspace::guarded_remove(&runner, &repo, "c", std::path::Path::new(&c.path), &confirmed[1].instance, false, true).unwrap_err().contains("replaced"));
    let result = runner.prune_worktrees(repo.to_str().unwrap(), &confirmed).unwrap();
    assert_eq!(result.removed, vec![a.path]);
    assert_eq!(result.failures.len(), 1);
    assert!(result.failures[0].error.contains("replaced"));
    assert!(std::path::Path::new(&b.path).exists());
    assert_eq!(std::fs::read_to_string(std::path::Path::new(&c.path).join("sentinel")).unwrap(), "keep");
    let current = runner.prune_candidates(repo.to_str().unwrap()).unwrap().into_iter().find(|item| item.path == c.path).unwrap();
    let error = workspace::guarded_remove(&runner, &repo, "c", std::path::Path::new(&c.path), current.instance.as_deref().unwrap(), true, true).unwrap_err();
    assert!(error.contains("without a backup"));
    assert_eq!(std::fs::read_to_string(std::path::Path::new(&c.path).join("sentinel")).unwrap(), "keep");
    std::fs::remove_file(std::path::Path::new(&c.path).join("sentinel")).unwrap();
    workspace::guarded_remove(&runner, &repo, "c", std::path::Path::new(&c.path), current.instance.as_deref().unwrap(), false, true).unwrap();
    assert!(!std::path::Path::new(&c.path).exists());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn retryable_failed_worktree_is_not_offered_or_pruned() { // [ADR-0030.D4]
    let dir = std::env::temp_dir().join(format!("bentobox-failed-prune-{}", uuid::Uuid::new_v4()));
    let repo = dir.join("repo"); std::fs::create_dir_all(&repo).unwrap();
    let git = |args: &[&str]| { let output = Command::new("git").current_dir(&repo).args(args).output().unwrap(); assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr)); };
    git(&["init", "-b", "main"]); git(&["config", "user.email", "test@example.invalid"]); git(&["config", "user.name", "test"]);
    std::fs::write(repo.join("file"), "base").unwrap(); git(&["add", "file"]); git(&["commit", "-m", "initial"]);
    let worktree = workspace::create(&repo, "task", "main", true).unwrap().unwrap().worktree;
    let confirmed = vec![workspace::ConfirmedWorktree { path: worktree.path.clone(), instance: worktree.instance.unwrap() }];
    let store = Store::open(dir.join("store.sqlite")).unwrap();
    let session_id = store.create_session("test").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_str().unwrap(), session_id]).unwrap();
    let task = PlanTask { id: "task".into(), title: "Task".into(), team: String::new(), harness: "omp".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: vec![], estimated_tokens: None, pinned: false, prompt: None, base_branch: None, start_commit: None, status: "queued".into() };
    let plan = session::propose(&store, session_id, vec![task]).unwrap();
    session::approve(&store, session_id, plan.revision).unwrap();
    session::transition(&store, session_id, "task", "running").unwrap();
    session::transition(&store, session_id, "task", "failed").unwrap();
    let runner = Runner::with_emitter(store, Arc::new(|_, _| {}));
    assert!(runner.prune_candidates(repo.to_str().unwrap()).unwrap().is_empty());
    let result = runner.prune_worktrees(repo.to_str().unwrap(), &confirmed).unwrap();
    assert!(result.removed.is_empty());
    assert!(result.failures[0].error.contains("retryable failed task"));
    assert!(std::path::Path::new(&worktree.path).exists());
    let remove_err = workspace::guarded_remove(&runner, &repo, "task", std::path::Path::new(&worktree.path), confirmed[0].instance.as_str(), false, true).unwrap_err();
    assert!(remove_err.contains("retryable failed task") || remove_err.contains("active task"));
    assert!(std::path::Path::new(&worktree.path).exists());
    session::transition(&runner.store, session_id, "task", "queued").unwrap();
    assert!(runner.prune_candidates(repo.to_str().unwrap()).unwrap().is_empty());
    let result = runner.prune_worktrees(repo.to_str().unwrap(), &confirmed).unwrap();
    assert!(result.removed.is_empty());
    assert!(result.failures[0].error.contains("queued"));
    assert!(std::path::Path::new(&worktree.path).exists());
    let remove_queued_err = workspace::guarded_remove(&runner, &repo, "task", std::path::Path::new(&worktree.path), confirmed[0].instance.as_str(), false, true).unwrap_err();
    assert!(remove_queued_err.contains("queued") || remove_queued_err.contains("active task"));
    assert!(std::path::Path::new(&worktree.path).exists());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn automatic_cleanup_requires_established_ownership_and_inactive_lease() { // [ADR-0003.D1]
    let dir = std::env::temp_dir().join(format!("bentobox-auto-cleanup-{}", uuid::Uuid::new_v4()));
    let repo = dir.join("repo"); std::fs::create_dir_all(&repo).unwrap();
    let git = |args: &[&str]| { let output = Command::new("git").current_dir(&repo).args(args).output().unwrap(); assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr)); };
    git(&["init", "-b", "main"]); git(&["config", "user.email", "test@example.invalid"]); git(&["config", "user.name", "test"]);
    std::fs::write(repo.join("file"), "base").unwrap(); git(&["add", "file"]); git(&["commit", "-m", "initial"]);
    let store = Store::open(dir.join("store.sqlite")).unwrap();
    let session_id = store.create_session("test").unwrap();
    store.connection().unwrap().execute("UPDATE sessions SET workspace_path = ?1 WHERE id = ?2", rusqlite::params![repo.to_str().unwrap(), session_id]).unwrap();
    let task = PlanTask { id: "task".into(), title: "Task".into(), team: String::new(), harness: "omp".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: vec![], estimated_tokens: None, pinned: false, prompt: None, base_branch: None, start_commit: None, status: "queued".into() };
    let plan = session::propose(&store, session_id, vec![task.clone()]).unwrap();
    let runner = Runner::with_emitter(store.clone(), Arc::new(|_, _| {}));
    assert!(runner.cleanup_worktree(session_id, repo.to_str().unwrap(), &task).is_ok());
    let mut review_task = task.clone();
    review_task.status = "review".into();
    assert!(runner.cleanup_worktree(session_id, repo.to_str().unwrap(), &review_task).is_ok());
    let claim = store.worktree_claim(session_id, plan.revision, "task", true).unwrap().unwrap();
    let worktree = workspace::create_claimed(&repo, "task", "main", None, 10, &[], &claim).unwrap().unwrap().worktree;
    assert!(runner.cleanup_worktree(session_id, repo.to_str().unwrap(), &task).is_err());
    store.establish_worktree_claim(session_id, plan.revision, "task", &claim).unwrap();
    let output = Command::new("git").current_dir(&worktree.path).args(["rev-parse", "--absolute-git-dir"]).output().unwrap();
    assert!(output.status.success());
    let marker = std::path::PathBuf::from(String::from_utf8(output.stdout).unwrap().trim()).join("bentobox-claim");
    std::fs::remove_file(&marker).unwrap();
    assert!(runner.cleanup_worktree(session_id, repo.to_str().unwrap(), &task).is_err());
    assert!(std::path::Path::new(&worktree.path).exists());
    std::fs::write(&marker, &claim).unwrap();
    let lease = workspace::lock_task(&repo, "task").unwrap();
    assert!(runner.cleanup_worktree(session_id, repo.to_str().unwrap(), &task).is_err());
    assert!(std::path::Path::new(&worktree.path).exists());
    drop(lease);
    std::fs::write(std::path::Path::new(&worktree.path).join("unsaved"), "precious").unwrap();
    let mut stopped = task.clone();
    stopped.status = "cancelled".into();
    runner.cleanup_worktree(session_id, repo.to_str().unwrap(), &stopped).unwrap();
    assert_eq!(std::fs::read_to_string(std::path::Path::new(&worktree.path).join("unsaved")).unwrap(), "precious");
    runner.cleanup_worktree(session_id, repo.to_str().unwrap(), &task).unwrap();
    assert!(!std::path::Path::new(&worktree.path).exists());
    let backup = std::fs::read_dir(dir.join("worktree-backups")).unwrap().next().unwrap().unwrap().path();
    assert!(std::fs::read_to_string(backup).unwrap().contains("precious"));
    std::fs::remove_dir_all(dir).unwrap();
}
