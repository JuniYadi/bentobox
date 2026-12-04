// @adr ADR-0047.D2
#![cfg(test)]
use super::*;
use std::{fs, path::Path, process::Command, sync::{Arc, atomic::{AtomicU64, Ordering}}};

static NEXT: AtomicU64 = AtomicU64::new(0);

struct Fixture { root: PathBuf, repo: PathBuf, store: Store, source: i64 }
impl Drop for Fixture { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.root); } }

fn git(dir: &Path, args: &[&str]) {
    let output = Command::new("git").current_dir(dir).args(args).output().unwrap();
    assert!(output.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&output.stderr));
}

fn plan(store: &Store, session: i64) -> Plan {
    serde_json::from_str(&store.load_plan(session).unwrap().unwrap()).unwrap()
}

fn task(id: &str, worktree: bool) -> PlanTask {
    PlanTask { id: id.into(), title: "source work".into(), team: "review".into(), harness: "codex".into(), model: Some("gpt-5".into()), effort: Some("high".into()), worktree, files: vec![], dependencies: vec![], estimated_tokens: None, pinned: false, prompt: None, base_branch: None, start_commit: None, status: "queued".into() }
}

impl Fixture {
    /// A repository with one source session whose task already produced a worktree branch.
    fn new(worktree: bool) -> Self {
        let root = std::env::temp_dir().join(format!("session-fork-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
        let repo = root.join("repo");
        fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "-q", "-b", "main"]);
        git(&repo, &["config", "user.email", "test@example.invalid"]);
        git(&repo, &["config", "user.name", "Test"]);
        fs::write(repo.join("unchanged.txt"), "unchanged").unwrap();
        git(&repo, &["add", "--all"]);
        git(&repo, &["commit", "-qm", "initial"]);
        let store = Store::open(":memory:").unwrap();
        store.connection().unwrap().execute("INSERT INTO projects (id, name, root_path) VALUES (1, 'test', ?1)", [repo.to_str().unwrap()]).unwrap();
        let source = store.create_named_session("source", 1, repo.to_str().unwrap(), worktree).unwrap().id;
        session::propose(&store, source, vec![task("source-task", worktree)]).unwrap();
        session::approve(&store, source, 1).unwrap();
        if worktree {
            let base = workspace::resolve_commit(&repo, "HEAD").unwrap();
            let claim = store.worktree_claim(source, 1, "source-task", true).unwrap().unwrap();
            let dir = PathBuf::from(workspace::create_claimed(&repo, "source-task", &base, None, 10, &[], &claim).unwrap().unwrap().worktree.path);
            store.establish_worktree_claim(source, 1, "source-task", &claim).unwrap();
            // One committed change on the agent's branch, so its tip differs from main.
            fs::write(dir.join("agent.txt"), "agent work").unwrap();
            git(&dir, &["add", "--all"]);
            git(&dir, &["commit", "-qm", "agent change"]);
        }
        Self { root, repo, store, source }
    }
    fn runner(&self) -> Runner { Runner::with_emitter(self.store.clone(), Arc::new(|_, _| {})) }
    fn branch(&self) -> String { format!("bentobox/source-task") }
    fn tip(&self) -> String { workspace::resolve_commit(&self.repo, &self.branch()).unwrap() }
}

// [ADR-0047.D2] A fork records the source branch tip as the new task's base and starts from it, leaving the source alone.
#[test]
fn fork_records_the_source_branch_tip_and_leaves_the_source_untouched() {
    let fixture = Fixture::new(true);
    let before = fixture.store.load_plan(fixture.source).unwrap().unwrap();
    let forked = fork(&fixture.store, &fixture.runner(), fixture.source, "source-task", "Continue with tests").unwrap();
    assert_eq!(forked.branch, fixture.branch());
    assert_eq!(forked.commit, fixture.tip());
    assert!(!forked.uncommitted);
    assert_ne!(forked.session_id, fixture.source);
    let created = plan(&fixture.store, forked.session_id);
    assert_eq!(created.tasks.len(), 1);
    let task = &created.tasks[0];
    assert_eq!(task.id, forked.task_id);
    assert!(task.worktree);
    assert_eq!(task.base_branch.as_deref(), Some(forked.commit.as_str()));
    assert_eq!(task.harness, "codex");
    assert_eq!(task.model.as_deref(), Some("gpt-5"));
    assert_eq!(task.effort.as_deref(), Some("high"));
    assert_eq!(task.team, "review");
    assert_eq!(task.title, "Continue with tests");
    let short: String = forked.commit.chars().take(7).collect();
    assert_eq!(task.prompt.as_deref(), Some(format!("Branch: {} @ {short}\n\nContinue with tests", fixture.branch()).as_str()));
    assert_eq!(fixture.store.load_plan(fixture.source).unwrap().as_deref(), Some(before.as_str()));
    let forked_events = fixture.store.events(forked.session_id, 0, 100).unwrap();
    let origin = forked_events.iter().find(|event| event.kind == "session_forked").expect("fork records its origin");
    assert_eq!(origin.payload["branch"], fixture.branch());
    assert_eq!(origin.payload["commit"], forked.commit);
    assert_eq!(origin.payload["source"], fixture.source);
    assert_eq!(origin.payload["task"], "source-task");
    assert!(fixture.store.events(fixture.source, 0, 100).unwrap().iter().all(|event| event.kind != "session_forked"));
}

// [ADR-0047.D2] An empty composer still forks, with a fixed continuation sentence as the first turn.
#[test]
fn fork_without_a_prompt_uses_a_continuation_sentence() {
    let fixture = Fixture::new(true);
    let forked = fork(&fixture.store, &fixture.runner(), fixture.source, "source-task", "   ").unwrap();
    let created = plan(&fixture.store, forked.session_id);
    assert_eq!(created.tasks[0].title, "Continue the work from this branch.");
    assert!(created.tasks[0].prompt.as_deref().unwrap().ends_with("Continue the work from this branch."));
}

// [ADR-0047.D2] Uncommitted work in the agent's worktree is reported, never silently implied to be copied.
#[test]
fn fork_reports_uncommitted_source_work() {
    let fixture = Fixture::new(true);
    let dir = workspace::task_worktree(&fixture.repo, "source-task").unwrap().unwrap();
    fs::write(dir.join("agent.txt"), "uncommitted").unwrap();
    let forked = fork(&fixture.store, &fixture.runner(), fixture.source, "source-task", "Next").unwrap();
    assert!(forked.uncommitted);
    assert_eq!(forked.commit, fixture.tip(), "only committed history is forked");
}

// [ADR-0047.D2] A task without a worktree forks from the repository's current branch.
#[test]
fn fork_without_a_worktree_uses_the_repository_branch() {
    let fixture = Fixture::new(false);
    let forked = fork(&fixture.store, &fixture.runner(), fixture.source, "source-task", "Next").unwrap();
    assert_eq!(forked.branch, "main");
    assert_eq!(forked.commit, workspace::resolve_commit(&fixture.repo, "HEAD").unwrap());
    let created = plan(&fixture.store, forked.session_id);
    assert_eq!(created.tasks[0].base_branch.as_deref(), Some(forked.commit.as_str()));
}

// [ADR-0047.D2] Unknown sessions and tasks, and a non-Git workspace, are refused without creating a session.
#[test]
fn fork_refuses_unknown_or_unforkable_sources() {
    let fixture = Fixture::new(true);
    let sessions_before = fixture.store.list_sessions().unwrap().len();
    assert!(fork(&fixture.store, &fixture.runner(), 9999, "source-task", "Next").unwrap_err().contains("unknown source session"));
    assert!(fork(&fixture.store, &fixture.runner(), fixture.source, "missing", "Next").unwrap_err().contains("unknown source task"));
    let plain = fixture.root.join("plain");
    fs::create_dir_all(&plain).unwrap();
    let not_git = fixture.store.create_named_session("plain", 1, plain.to_str().unwrap(), false).unwrap().id;
    session::propose(&fixture.store, not_git, vec![task("plain-task", false)]).unwrap();
    assert!(fork(&fixture.store, &fixture.runner(), not_git, "plain-task", "Next").unwrap_err().contains("Not a Git repository"));
    assert_eq!(fixture.store.list_sessions().unwrap().len(), sessions_before + 1, "only the planned non-Git session was added");
}

// [ADR-0047.D2] A fetch that no longer exists on disk is refused rather than guessed.
#[test]
fn fork_refuses_a_deleted_branch() {
    let fixture = Fixture::new(true);
    git(&fixture.repo, &["worktree", "remove", "--force", &fixture.repo.parent().unwrap().join(".bentobox-worktrees").join("repo").join("source-task").to_string_lossy()]);
    let error = fork(&fixture.store, &fixture.runner(), fixture.source, "source-task", "Next").unwrap_err();
    assert!(error.contains("worktree no longer exists"), "{error}");
}
