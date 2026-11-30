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
    let review_task = PlanTask { id: "review".into(), title: "Review changes".into(), team: String::new(), harness: "omp".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: vec![], estimated_tokens: None, pinned: false, status: "queued".into() };
    let plan = session::propose(&store, session, vec![review_task]).unwrap();
    session::approve(&store, session, plan.revision).unwrap();
    session::transition(&store, session, "review", "running").unwrap();
    session::transition(&store, session, "review", "review").unwrap();
    let runner = Runner::with_emitter(store.clone(), Arc::new(|_, _| {}));
    let (stop, _) = watch::channel(false);
    let control = Arc::new(TaskControl { events: Arc::new(Mutex::new(EventWriter::new(store, session, "task".into(), runner.emit.clone()))), pending: Mutex::new(HashMap::new()), active_session: Mutex::new(None), send_queue: Mutex::new(SendQueue { messages: VecDeque::new(), closed: false }), dequeue_hook: Mutex::new(None), prompt_notify: Arc::new(tokio::sync::Notify::new()), abort: Mutex::new(None), preserve_worktree: AtomicBool::new(false), revision: 1, stop });
    runner.registry.lock().unwrap().running.insert((session, "task".into()), control);
    let candidates = runner.prune_candidates(repo.to_str().unwrap()).unwrap();
    assert_eq!(candidates.len(), 1);
    assert_eq!(candidates[0].path, inactive.worktree.path);
    assert_eq!(runner.prune_worktrees(repo.to_str().unwrap()).unwrap(), 1);
    assert!(std::path::Path::new(&active.worktree.path).exists());
    assert!(std::path::Path::new(&review.worktree.path).exists());
    assert!(!std::path::Path::new(&inactive.worktree.path).exists());
    assert!(runner.prune_candidates(repo.to_str().unwrap()).unwrap().is_empty());
    let backup = std::fs::read_dir(dir.join("worktree-backups")).unwrap().next().unwrap().unwrap().path();
    assert!(std::fs::read_to_string(backup).unwrap().contains("precious"));
    std::fs::remove_dir_all(dir).unwrap();
}
