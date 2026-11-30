use super::*;
use std::{fs, path::Path, process::Command, sync::{Arc, atomic::{AtomicU64, Ordering}}};

static NEXT: AtomicU64 = AtomicU64::new(0);

struct Fixture { root: PathBuf, repo: PathBuf, store: Store, source: i64 }
impl Drop for Fixture { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.root); } }
fn git(dir: &Path, args: &[&str]) {
    let output = Command::new("git").current_dir(dir).args(args).output().unwrap();
    assert!(output.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&output.stderr));
}
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("handoff-dispatch-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
        let repo = root.join("repo");
        fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "-q"]);
        git(&repo, &["config", "user.email", "test@example.invalid"]);
        git(&repo, &["config", "user.name", "Test"]);
        fs::write(repo.join("unchanged.txt"), "unchanged").unwrap();
        git(&repo, &["add", "--all"]);
        git(&repo, &["commit", "-qm", "initial"]);
        let store = Store::open(":memory:").unwrap();
        store.connection().unwrap().execute("INSERT INTO projects (id, name, root_path) VALUES (1, 'test', ?1)", [repo.to_str().unwrap()]).unwrap();
        let source = store.create_named_session("source", 1, repo.to_str().unwrap(), true).unwrap().id;
        let worktree = PathBuf::from(workspace::create_configured(&repo, "source-task", "HEAD", true, None, 10, &[]).unwrap().unwrap().worktree.path);
        fs::write(worktree.join("changed.txt"), "changed").unwrap();
        git(&worktree, &["add", "--all"]);
        git(&worktree, &["commit", "-qm", "change"]);
        let task = PlanTask { id: "source-task".into(), title: "source".into(), team: String::new(), harness: "codex".into(), model: None, effort: None, worktree: true, files: vec![], dependencies: vec![], estimated_tokens: None, pinned: false, prompt: None, base_branch: None, status: "queued".into() };
        session::propose(&store, source, vec![task]).unwrap();
        session::approve(&store, source, 1).unwrap();
        Self { root, repo, store, source }
    }
    fn finish(&self) { for next in ["running", "review", "completed"] { session::transition(&self.store, self.source, "source-task", next).unwrap(); } }
    fn target(&self) -> i64 { self.store.create_named_session("target", 1, self.repo.to_str().unwrap(), true).unwrap().id }
    fn runner(&self) -> crate::runner::Runner { crate::runner::Runner::with_emitter(self.store.clone(), Arc::new(|_, _| {})) }
}
fn input() -> Handoff {
    Handoff { goal: "Continue".into(), non_goals: vec!["No redesign".into()], files: vec![], constraints: vec!["Stay focused".into()], acceptance_commands: vec!["test".into()], worktree_path: String::new() }
}

// [ADR-0038.D5] Queued and running tasks cannot be handed off.
#[test]
fn handoff_refuses_queued_and_running_tasks() {
    let fixture = Fixture::new();
    for status in ["queued", "running"] {
        if status == "running" { session::transition(&fixture.store, fixture.source, "source-task", status).unwrap(); }
        let error = resolve_source(&fixture.store, fixture.source, "source-task").err().unwrap();
        assert!(error.contains("only a completed or review task"), "{error}");
    }
}

// [ADR-0038.D5] Only backend-resolved changed files can enter a preview or dispatch.
#[test]
fn handoff_rejects_files_outside_the_source_changes() {
    let fixture = Fixture::new(); fixture.finish();
    let source = resolve_source(&fixture.store, fixture.source, "source-task").unwrap();
    assert_eq!(changed_files(&source, "source-task").unwrap(), ["changed.txt"]);
    let mut handoff = input();
    handoff.files.push(super::super::FileReference { path: "unchanged.txt".into(), lines: None });
    let error = render_for(&fixture.store, fixture.source, "source-task", handoff.clone()).err().unwrap();
    assert!(error.contains("not a changed source file"), "{error}");
    let before = fixture.store.list_sessions().unwrap().len();
    let error = dispatch(&fixture.store, &fixture.runner(), fixture.source, "source-task", None, "codex", None, handoff).unwrap_err();
    assert!(error.contains("not a changed source file"), "{error}");
    assert_eq!(fixture.store.list_sessions().unwrap().len(), before);
}

// [ADR-0038.D5] A source branch cannot be used as a base in another repository.
#[test]
fn handoff_refuses_a_target_in_another_managed_root() {
    let fixture = Fixture::new(); fixture.finish();
    let other = fixture.root.join("other"); fs::create_dir(&other).unwrap(); git(&other, &["init", "-q"]);
    let target = fixture.store.create_named_session("other", 1, other.to_str().unwrap(), true).unwrap().id;
    let error = dispatch(&fixture.store, &fixture.runner(), fixture.source, "source-task", Some(target), "codex", None, input()).unwrap_err();
    assert!(error.contains("does not share the source managed root"), "{error}");
    assert!(fixture.store.load_plan(target).unwrap().is_none());
}

// [ADR-0038.D5] An unsuccessful start removes the newly-created target session.
#[test]
fn handoff_failed_start_removes_new_session() {
    let fixture = Fixture::new(); fixture.finish();
    let runner = fixture.runner(); runner.shutdown();
    let before = fixture.store.list_sessions().unwrap().len();
    let error = dispatch(&fixture.store, &runner, fixture.source, "source-task", None, "codex", None, input()).unwrap_err();
    assert!(error.contains("shutting down"), "{error}");
    assert_eq!(fixture.store.list_sessions().unwrap().len(), before);
}

// [ADR-0038.D5] A failed start cancels its approved plan so an existing target can be reused.
#[test]
fn handoff_failed_start_allows_existing_target_retry() {
    tauri::async_runtime::block_on(async {
        let fixture = Fixture::new(); fixture.finish(); let target = fixture.target();
        let stopped = fixture.runner(); stopped.shutdown();
        let error = dispatch(&fixture.store, &stopped, fixture.source, "source-task", Some(target), "codex", None, input()).unwrap_err();
        assert!(error.contains("shutting down"), "{error}");
        let plan: Plan = serde_json::from_str(&fixture.store.load_plan(target).unwrap().unwrap()).unwrap();
        assert_eq!(plan.phase, "Cancelled");
        let runner = fixture.runner();
        let result = dispatch(&fixture.store, &runner, fixture.source, "source-task", Some(target), "codex", None, input()).unwrap();
        assert_eq!(result.session_id, target);
        runner.shutdown();
    });
}

// [ADR-0038.D5] A selected changed file is retained in the rendered envelope.
#[test]
fn handoff_accepts_selected_changed_file() {
    let fixture = Fixture::new(); fixture.finish();
    let mut handoff = input();
    handoff.files.push(super::super::FileReference { path: "changed.txt".into(), lines: None });
    let (rendered, _) = render_for(&fixture.store, fixture.source, "source-task", handoff).unwrap();
    assert!(rendered.contains("- changed.txt"), "{rendered}");
}
