---
adr: ADR-0038
decisions:
  D1:
    title: Shell navigation and agent drill-down preserve active session and worktree context
    state: accepted
    paths: ["src/components/layout/**", "src/features/project/**", "src/features/runner/**", "src/features/agent-detail/**"]
    protected: false
    use_cases: [WT-1, WT-12]
  D2:
    title: Top-bar worktree popover provides full branch lifecycle controls, diff inspection, and stale detection
    state: accepted
    paths: ["src-tauri/src/workspace/**", "src/features/workspace/**", "src/components/layout/**"]
    protected: false
    use_cases: [WT-2, WT-3, WT-4, WT-5, WT-6]
  D3:
    title: Per-project configuration stores defaults for task harness, model, effort, team, and worktree isolation
    state: accepted
    paths: ["src-tauri/src/settings/**", "src-tauri/src/db/**", "src/features/settings/**", "src/features/session/**"]
    protected: false
    use_cases: [WT-7]
  D4:
    title: In-place plan editor enables direct task graph adjustments, feedback revisions, and explicit approval
    state: accepted
    paths: ["src-tauri/src/session/**", "src/features/session/**"]
    protected: false
    use_cases: [WT-8, WT-9, WT-10]
  D5:
    title: Modal prompt handoff builder packages completed task context with live rendered envelope preview
    state: accepted
    paths: ["src-tauri/src/handoff/**", "src/features/handoff/**", "src/features/session/**"]
    protected: false
    use_cases: [WT-11]
  D6:
    title: Require explicit user confirmation to adopt legacy or interrupted task worktrees
    state: accepted
    paths: ["src-tauri/src/workspace/**", "src-tauri/src/session/**", "src-tauri/src/db/**", "src/features/workspace/**", "src/features/session/**"]
    protected: false
    use_cases: [WT-13]
---

# ADR-0038: Plan Editing, Worktree Lifecycle, and Prompt Handoff

## Context

BentoBox enables multi-agent parallel execution where agents work within isolated branches. While backend worktree primitives exist (ADR-0003.D1) and prompt handoff structures are specified (ADR-0007.D1), the user interface previously kept these controls disabled or omitted (ADR-0026 backlog items E1, E8, E9, and E10). Specifically:
- E1: The branch badge in the top bar was static, lacking a popover to inspect worktree status, view diffs, merge changes into main, or discard stale worktrees.
- E8: `PlanCard.tsx` disabled harness selection and revision controls, preventing users from modifying task assignments or requesting orchestrator plan adjustments in-place.
- E9: Structured prompt handoffs (`renderHandoff`) were uncalled from the UI, missing an interactive envelope builder for completed tasks.
- E10: Session creation defaulted `optInWorktree` to false without repository-level default configuration.

The visual reference and behavior frame is `.design/frames/plan-and-worktree.html`, exported as `docs/design/plan-and-worktree.md`. This builds on ADR-0003.D1 (Git worktree isolation), ADR-0007.D1 (Structured prompt handoff protocol), ADR-0010.D1 (Orchestrator-only sessions with plan approval), and ADR-0026 (Precheck bug and UX backlog).

## Decision

### D1: Shell navigation and agent drill-down preserve active session and worktree context
Navigation between the sidebar project session list, Settings, and Project tree maintains the active session identifier and its associated worktree state (WT-1). Selecting a completed task in the right panel and clicking "Open agent" transitions directly to the agent detail view (WT-12), carrying the execution timeline and task context without losing the parent session.

### D2: Top-bar worktree popover provides full branch lifecycle controls, diff inspection, and stale detection
The top-bar branch indicator functions as an interactive popover toggle (WT-2) listing all isolated worktrees for the session. Each entry displays execution status, file stats, and actionable controls:
- Inspecting worktree diffs against the session base branch (WT-3).
- Merging the completed worktree into main with explicit confirmation (WT-4).
- Dispatching the worktree path to the external code editor (WT-5).
- Discarding worktrees with confirmation, highlighting stale branches untouched for more than 7 days (WT-6).

### D3: Per-project configuration stores defaults for task harness, model, effort, team, and worktree isolation
Project defaults are stored per repository to initialize new sessions and tasks consistently (WT-7). Users can configure default harness, default model, default effort, default team, and default worktree isolation opt-in. Individual plan tasks inherit these settings unless overridden.

### D4: In-place plan editor enables direct task graph adjustments, feedback revisions, and explicit approval
Before approving an orchestrator plan, users can edit task titles, add tasks, remove tasks, and toggle per-task worktree isolation directly within the plan card (WT-8). Users may submit feedback to request an orchestrator plan revision (WT-9) or click "Approve & build" to lock the plan revision and dispatch sub-agents into assigned worktrees (WT-10).

### D5: Modal prompt handoff builder packages completed task context with live rendered envelope preview

Completed tasks expose a "Hand off…" action that opens a modal delegation dialog (WT-11). Users select the target session, target harness, included changed files, constraints, and acceptance command. The dialog reactively renders the handoff prompt preview via `render_handoff`, ensuring transparent delegation before dispatch.

### D6: Require explicit user confirmation to adopt legacy or interrupted task worktrees

Legacy worktrees with no BentoBox ownership record, interrupted claims that were never established, and worktrees marked by a prior plan revision may be attached to a task only through an explicit user-confirmed adoption flow (WT-13). Before confirmation, show the exact worktree path and branch, repository/session and task identity, current revision, HEAD and worktree instance, baseline and dirty/ahead state, ownership-evidence category, and any competing sessions/tasks. The user must affirm that the worktree belongs to the named session and task; a matching task ID or filesystem location alone never establishes ownership, and listing a candidate has no ownership effect.

At adoption, acquire the task lease and repository lock, then revalidate the confirmed worktree instance, HEAD, evidence category, plan revision, task eligibility and baseline ancestry, and check current activity and claims. Refuse running or review tasks, a held task lease, stale confirmation, an established conflicting owner, or a marker associated with another claim. Never guess or transfer ownership when evidence conflicts. A changed candidate must be refreshed and confirmed again.

Adoption may update only BentoBox ownership metadata and its audit record: it must not edit, reset, delete, stash, or otherwise alter worktree files, nor create, move, or update Git branches, commits, or refs. Marker creation must be create-only; preserve existing valid markers. Reserve ownership as unestablished before marker creation and establish it only after successful revalidation, so interruption remains visibly recoverable and can be retried without losing data or implying ownership. Do not automatically adopt on discovery, retry, or task-ID match. Conflicts remain refused and are recoverable only through the existing backed-up worktree management/prune flow, not by overwriting evidence.

Tests must prove no automatic attribution, correct recovery of markerless, interrupted, and prior-revision states, refusal of other or established conflicting claims, stale identity/HEAD/revision/baseline and active-task rejection, lease/race safety, idempotent retry after each interruption point, and byte-for-byte preservation of worktree contents and Git refs.

## Open tasks

Features requiring backend commands not yet fully exposed:
- WT-3: Needs `worktree_diff` command in `src-tauri/src/workspace/mod.rs` to compute file diffs against base branch.
- WT-4: Needs `merge_worktree` command in `src-tauri/src/workspace/mod.rs` with merge preflight and conflict handling.
- WT-5: Needs `open_worktree_in_editor` command in `src-tauri/src/workspace/mod.rs` or shell launcher dispatch.
- WT-7: Needs `project_settings_get` and `project_settings_set` commands in `src-tauri/src/settings/mod.rs` and frontend wrappers in `src/features/settings/api.ts`.

## Open questions

- Should discarding a worktree with uncommitted changes support an automatic stash or patch backup before hard deletion?
- Should default worktree isolation be enforced as mandatory for multi-agent tasks when git worktrees are supported?

## Consequences

- Users gain complete visibility and lifecycle control over task worktrees directly from the top bar.
- Plans can be tweaked without full re-prompting cycles, reducing unnecessary LLM calls.
- Completed tasks can be cleanly handed off to other harnesses and sessions with targeted file references.
- **Tests must prove:**
  - Worktree popover opens, lists session worktrees, and closes on backdrop/escape or toggle click.
  - Adding and removing tasks in the plan card dynamically re-indexes task numbers (1..N).
  - Approving a plan requires at least one task and dispatches the exact revision index.
  - Handoff preview reactively re-renders when toggling changed files or editing constraints.
  - Discarding a worktree invokes `remove_worktree` with the selected task id after confirmation.
