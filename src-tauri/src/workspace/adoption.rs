// @adr ADR-0038.D6
use super::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AdoptionContender {
    pub session_id: i64,
    pub session_title: String,
    pub task_id: String,
    pub task_title: String,
    pub task_status: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AdoptionCandidate {
    pub session_id: i64,
    pub session_title: String,
    pub repository: String,
    pub task_id: String,
    pub task_title: String,
    pub task_status: String,
    pub revision: u64,
    pub path: String,
    pub branch: String,
    pub instance: String,
    pub head: String,
    pub baseline: String,
    pub baseline_source: String,
    pub dirty: bool,
    pub ahead: u64,
    pub evidence_kind: String,
    pub evidence_revision: Option<u64>,
    pub contenders: Vec<AdoptionContender>,
    pub blocked: Option<String>,
    pub confirmation: String,
}

#[derive(Deserialize)]
struct DbSnapshot {
    sessions: Vec<(i64, String, String, String)>,
    plans: Vec<(i64, String)>,
    tasks: Vec<(i64, i64, String)>,
    claims: Vec<(i64, String, u64, String, String, i64)>,
    reconciliations: Vec<(i64, String, String, String, u64)>,
    baselines: Vec<(i64, String, u64, String, String)>,
}

#[derive(Serialize, Deserialize)]
struct Confirmation {
    base_branch: String,
    incarnation: String,
    recorded_baseline: Option<String>,
    status: String,
    marker_present: bool,
    claim: Option<String>,
    snapshot: String,
}

fn candidates_unlocked(store: &Store, session_id: i64, base_branch: &str) -> Result<Vec<AdoptionCandidate>, String> {
    validate_branch(base_branch)?;
    let snapshot = store.adoption_snapshot()?;
    let db: DbSnapshot = serde_json::from_str(&snapshot).map_err(|e| e.to_string())?;
    let (_, incarnation, repository, session_title) = db.sessions.iter().find(|(id, _, _, _)| *id == session_id).ok_or("unknown session")?;
    let repo = Path::new(repository);
    let root = managed_root(repo)?;
    let raw = &db.plans.iter().find(|(id, _)| *id == session_id).ok_or("session has no plan")?.1;
    let plan: crate::session::Plan = serde_json::from_str(raw).map_err(|e| e.to_string())?;
    if plan.session_id != session_id { return Err("Invalid session plan".into()); }
    let mut candidates = Vec::new();
    for task in plan.tasks.iter().filter(|task| task.worktree) {
        let result = (|| -> Result<Option<AdoptionCandidate>, String> {
        let Some(path) = task_worktree(repo, &task.id)? else { return Ok(None) };
        let path_string = path.to_str().ok_or("Worktree path is not UTF-8")?.to_owned();
        let instance = issue_instance(&path)?;
        let head = resolve_commit(&path, "HEAD")?;
        // Evidence determines the baseline below; a prior claim must never
        // silently inherit a newer merge-base.
        let status = git(&path, &["status", "--porcelain", "-z", "--untracked-files=all"])?;
        let dirty = !status.is_empty();
        let marker = claim_marker(&path)?;
        let marker_present = match std::fs::symlink_metadata(&marker) {
            Ok(_) => true,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
            Err(error) => return Err(format!("Cannot inspect worktree marker: {error}")),
        };
        let related_sessions: Vec<_> = db.sessions.iter().filter(|(id, _, other_repo, _)| *id == session_id || managed_root(Path::new(other_repo)).map_or(true, |candidate| candidate == root)).map(|(id, _, _, _)| *id).collect();
        let relevant: Vec<_> = db.claims.iter().filter(|(id, _, _, task_id, _, _)| related_sessions.contains(id) && task_id == &task.id).collect();
        let current = relevant.iter().find(|(id, inc, rev, _, _, _)| *id == session_id && inc == incarnation && *rev == plan.revision).copied();
        if let Some((_, _, _, _, claim, established)) = current {
            if *established != 0 && existing_adoption_marker(&marker, claim).unwrap_or(false) { return Ok(None); }
        }
        let mut blocked = None;
        if !matches!(task.status.as_str(), "queued" | "completed" | "failed" | "cancelled") {
            blocked = Some("Task is active".to_owned());
        }
        let mut contenders = Vec::new();
        let mut related = vec![session_id];
        for (other_id, _, other_repo, other_title) in &db.sessions {
            if *other_id == session_id || managed_root(Path::new(other_repo)).is_ok_and(|candidate| candidate != root) { continue; }
            let other_plan = db.plans.iter().find(|(id, _)| id == other_id).map(|(_, raw)| serde_json::from_str::<crate::session::Plan>(raw));
            match other_plan {
                Some(Ok(other)) => {
                    for contender in other.tasks.iter().filter(|other| other.worktree && other.id == task.id) {
                        related.push(*other_id);
                        contenders.push(AdoptionContender { session_id: *other_id, session_title: other_title.clone(), task_id: contender.id.clone(), task_title: contender.title.clone(), task_status: contender.status.clone() });
                        if matches!(contender.status.as_str(), "running" | "review") { blocked = Some("Another session has an active task".into()); }
                    }
                }
                Some(Err(_)) => { blocked = Some("Another session has an unreadable plan".into()); }
                None => {}
            }
            if relevant.iter().any(|(id, _, _, _, _, _)| id == other_id) {
                related.push(*other_id);
                if !contenders.iter().any(|entry| entry.session_id == *other_id) {
                    contenders.push(AdoptionContender { session_id: *other_id, session_title: other_title.clone(), task_id: task.id.clone(), task_title: "Historical claim".into(), task_status: "unknown".into() });
                }
            }
        }
        if db.tasks.iter().any(|(_, id, state)| related.contains(id) && matches!(state.as_str(), "running" | "review")) {
            blocked = Some("A related session has an active task".into());
        }
        let matching: Vec<_> = if marker_present { relevant.iter().copied().filter(|(_, _, _, _, claim, _)| existing_adoption_marker(&marker, claim).unwrap_or(false)).collect() } else { Vec::new() };
        let mut evidence_kind = "markerless";
        let mut evidence_revision = None;
        let mut claim = current.map(|row| row.4.clone());
        if marker_present {
            if matching.is_empty() { blocked = Some("Worktree marker conflicts with known evidence".into()); }
            else {
                let own: Vec<_> = matching.iter().copied().filter(|(id, inc, _, _, _, _)| *id == session_id && (inc == incarnation || inc == &format!("legacy-v14:{session_id}"))).collect();
                if own.len() != matching.len() || own.is_empty() { blocked = Some("Worktree marker belongs to another claim".into()); }
                else {
                    let legacy: Vec<_> = own.iter().copied().filter(|(_, inc, _, _, _, _)| inc.starts_with("legacy-v14:")).collect();
                    if !legacy.is_empty() {
                        let reserved_retry = legacy.len() == 1 && current.is_some_and(|row| row.4 == legacy[0].4 && row.5 == 0 && db.reconciliations.iter().any(|(id, inc, task_id, claim, revision)| *id == session_id && inc == incarnation && task_id == &task.id && claim == &row.4 && *revision == legacy[0].2));
                        if legacy.len() != 1 || (own.len() != 1 && !(own.len() == 2 && reserved_retry)) { blocked = Some("Legacy evidence is ambiguous".into()); }
                        else { evidence_kind = "legacyIncarnationUnknown"; evidence_revision = Some(legacy[0].2); claim = Some(legacy[0].4.clone()); }
                    } else if let Some(row) = current {
                        if row.4 != own[0].4 || row.5 != 0 { blocked = Some("Current claim conflicts with marker".into()); }
                        else { evidence_kind = "interrupted"; claim = Some(row.4.clone()); }
                    } else {
                        evidence_kind = "priorRevision";
                        let prior = own.iter().max_by_key(|row| row.2).unwrap();
                        evidence_revision = Some(prior.2);
                        claim = Some(prior.4.clone());
                    }
                }
            }
        } else if let Some(row) = current {
            let legacy = db.reconciliations.iter().find(|(id, inc, task_id, value, _)| *id == session_id && inc == incarnation && task_id == &task.id && value == &row.4);
            if let Some((_, _, _, _, revision)) = legacy {
                evidence_kind = "legacyIncarnationUnknown";
                evidence_revision = Some(*revision);
            } else { evidence_kind = "interrupted"; }
        } else {
            let historic: Vec<_> = relevant.iter().copied().filter(|(id, inc, _, _, _, _)| *id == session_id && (inc == incarnation || inc == &format!("legacy-v14:{session_id}"))).collect();
            if historic.len() == 1 && historic[0].5 == 0 {
                let row = historic[0];
                evidence_kind = if row.1 == *incarnation { "priorRevision" } else { "legacyIncarnationUnknown" };
                evidence_revision = Some(row.2);
                claim = Some(row.4.clone());
            } else if !historic.is_empty() {
                blocked = Some("Historical markerless evidence is ambiguous".into());
            }
        }
        if !marker_present && evidence_kind == "legacyIncarnationUnknown" {
            blocked = Some("Legacy evidence has no matching marker; manage it in Settings > Worktrees".into());
        }
        for (id, inc, rev, _, value, established) in relevant.iter().copied() {
            if *established == 0 { continue; }
            let same_historical_claim = *id == session_id && inc == incarnation && Some(value.as_str()) == claim.as_deref() && *rev != plan.revision && marker_present;
            let matching_legacy = marker_present && evidence_kind == "legacyIncarnationUnknown" && *id == session_id && Some(*rev) == evidence_revision && Some(value.as_str()) == claim.as_deref();
            if !same_historical_claim && !matching_legacy { blocked = Some("An established worktree claim conflicts".into()); }
        }
        if let Some(row) = current {
            if claim.as_deref() != Some(row.4.as_str()) { blocked = Some("Existing reservation conflicts with marker".into()); }
        }
        let prior = relevant.iter().copied().filter(|(id, inc, rev, _, value, _)| *id == session_id && inc == incarnation && *rev < plan.revision && Some(value.as_str()) == claim.as_deref()).max_by_key(|row| row.2);
        let historical = prior.and_then(|row| db.baselines.iter().find(|(id, inc, rev, task_id, _)| *id == session_id && inc == incarnation && *rev == row.2 && task_id == &task.id).map(|row| row.4.as_str()));
        let needs_history = prior.is_some() || evidence_kind == "priorRevision" || evidence_kind == "legacyIncarnationUnknown";
        let (baseline, baseline_source) = if let Some(start) = historical {
            let resolved = resolve_commit(repo, start)?;
            if task.start_commit.as_deref().is_some_and(|current| current != resolved) {
                blocked = Some("Current and historical baselines conflict".into());
            }
            (resolved, "historical")
        } else if evidence_kind == "legacyIncarnationUnknown" && task.start_commit.is_some() && prior.is_none() {
            (resolve_commit(repo, task.start_commit.as_deref().unwrap())?, "recorded")
        } else if needs_history {
            // Legacy/session-ID evidence cannot prove the original start commit.
            blocked = Some("Historical baseline is unavailable; manage this worktree in Settings > Worktrees".into());
            (String::new(), "unavailable")
        } else if let Some(start) = task.start_commit.as_ref() {
            (resolve_commit(repo, start)?, "recorded")
        } else {
            let base = resolve_commit(repo, task.base_branch.as_deref().unwrap_or(base_branch))?;
            (git(repo, &["merge-base", &base, &head])?.trim().to_owned(), "mergeBase")
        };
        let ahead = if baseline.is_empty() { 0 } else {
            if git(repo, &["merge-base", "--is-ancestor", &baseline, &head]).is_err() {
                blocked = Some("Historical baseline is not an ancestor of HEAD".into());
            }
            let range = format!("{baseline}..{head}");
            git(repo, &["rev-list", "--count", &range])?.trim().parse::<u64>().map_err(|e| e.to_string())?
        };
        let confirmation = serde_json::to_string(&Confirmation { base_branch: base_branch.to_owned(), incarnation: incarnation.clone(), recorded_baseline: task.start_commit.clone(), status, marker_present, claim, snapshot: snapshot.clone() }).map_err(|e| e.to_string())?;
        Ok(Some(AdoptionCandidate { session_id, session_title: session_title.clone(), repository: repository.clone(), task_id: task.id.clone(), task_title: task.title.clone(), task_status: task.status.clone(), revision: plan.revision, path: path_string, branch: format!("bentobox/{}", task.id), instance, head, baseline, baseline_source: baseline_source.into(), dirty, ahead, evidence_kind: evidence_kind.into(), evidence_revision, contenders, blocked, confirmation }))
        })();
        match result {
            Ok(Some(candidate)) => candidates.push(candidate),
            Ok(None) => {},
            Err(error) => candidates.push(AdoptionCandidate {
                session_id, session_title: session_title.clone(), repository: repository.clone(), task_id: task.id.clone(), task_title: task.title.clone(), task_status: task.status.clone(), revision: plan.revision,
                path: String::new(), branch: format!("bentobox/{}", task.id), instance: String::new(), head: String::new(), baseline: String::new(), baseline_source: "unavailable".into(), dirty: false, ahead: 0,
                evidence_kind: "unknown".into(), evidence_revision: None, contenders: Vec::new(), blocked: Some(format!("Cannot inspect candidate: {error}")), confirmation: String::new(),
            }),
        }
    }
    if store.adoption_snapshot()? != snapshot { return Err("Adoption evidence changed during discovery".into()); }
    Ok(candidates)
}

pub(super) fn discover(store: &Store, session_id: i64, base_branch: &str) -> Result<Vec<AdoptionCandidate>, String> {
    let repo = store.adoption_workspace(session_id)?;
    let _lock = lock_repository(Path::new(&repo))?;
    candidates_unlocked(store, session_id, base_branch)
}

pub(super) fn submit(store: &Store, candidate: &AdoptionCandidate, affirmed: bool) -> Result<(), String> {
    if !affirmed { return Err("Explicit ownership confirmation is required".into()); }
    let confirmation: Confirmation = serde_json::from_str(&candidate.confirmation).map_err(|_| "Invalid adoption confirmation")?;
    let repository = store.adoption_workspace(candidate.session_id)?;
    let repo = Path::new(&repository);
    let lease = lock_task(repo, &candidate.task_id)?;
    let lock = lock_repository(repo)?;
    let fresh = candidates_unlocked(store, candidate.session_id, &confirmation.base_branch)?.into_iter().find(|item| item.task_id == candidate.task_id).ok_or("Worktree changed since confirmation")?;
    if &fresh != candidate { return Err("Worktree changed since confirmation; refresh and confirm again".into()); }
    if let Some(reason) = &candidate.blocked { return Err(reason.clone()); }
    let claim = confirmation.claim.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let legacy = (candidate.evidence_kind == "legacyIncarnationUnknown").then_some(candidate.evidence_revision).flatten();
    let snapshot = store.reserve_adoption(&confirmation.snapshot, candidate.session_id, &confirmation.incarnation, candidate.revision, &candidate.task_id, &claim, legacy)?;
    let path = Path::new(&candidate.path);
    // Recheck the user-visible activity immediately before entering the guarded core.
    if git(path, &["status", "--porcelain", "-z", "--untracked-files=all"])? != confirmation.status { return Err("Worktree activity changed since confirmation".into()); }
    let evidence = AdoptionEvidence { session_id: candidate.session_id, incarnation: &confirmation.incarnation, revision: candidate.revision, task_id: &candidate.task_id, task_status: &candidate.task_status, path, instance: &candidate.instance, head: &candidate.head, recorded_baseline: confirmation.recorded_baseline.as_deref(), baseline: &candidate.baseline, claim: &claim };
    adopt_worktree_core_snapshot(store, repo, &evidence, &lease, &lock, Some(&snapshot), Some(&confirmation.status), Some(&candidate.evidence_kind), candidate.evidence_revision, Some(confirmation.marker_present))
}

#[tauri::command]
pub async fn worktree_adoption_candidates(store: State<'_, Store>, session_id: i64, base_branch: String) -> Result<Vec<AdoptionCandidate>, String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || discover(&store, session_id, &base_branch)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn adopt_worktree(store: State<'_, Store>, candidate: AdoptionCandidate, affirmed: bool) -> Result<(), String> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || submit(&store, &candidate, affirmed)).await.map_err(|e| e.to_string())?
}
