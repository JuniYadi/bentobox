---
adr: ADR-0078
decisions:
  D1:
    title: Add a singleton Git tab in RightPanel with Changes and Tree sub-views
    state: accepted
    paths: ["src/features/git/**", "src/features/right-panel/tabs.ts", "src/features/right-panel/registry.tsx", "src/components/layout/RightPanel.tsx"]
    protected: false
    use_cases: []
  D2:
    title: Support manual file/hunk staging, safe discard confirmations, commit/amend/undo, and conflict resolution
    state: accepted
    paths: ["src/features/git/**", "src/features/files/**"]
    protected: false
    use_cases: []
  D3:
    title: Surface branch dirty/sync status and branch switching in BranchChip with CommandPalette parity
    state: accepted
    paths: ["src/features/git/BranchSwitcherPopover.tsx", "src/features/session/BranchChip.tsx", "src/features/session/CommandPalette.tsx"]
    protected: false
    use_cases: []
  D4:
    title: Extend existing git CLI wrappers in src-tauri/src/workspace for status, staging, commit, branch, sync, conflicts, and log graph
    state: accepted
    paths: ["src/features/git/api.ts", "src-tauri/src/workspace/git.rs", "src-tauri/src/workspace/mod.rs", "src-tauri/src/lib.rs"]
    protected: false
    use_cases: []
---

# ADR-0078: First-Class Git Operations UI and Backend

## Context

Bentobox already manages task worktrees (`src-tauri/src/workspace/`) and GitHub PR workflows (`src-tauri/src/github/`, `src/features/github/`), but lacks a general Git operations UI for daily local development and agent-output review. Users currently drop to a terminal to inspect unstaged/staged changes, stage specific files or hunks, commit/amend/undo, switch branches, sync with remotes, resolve merge conflicts, or inspect the commit/worktree tree.

Research in `docs/research/git-operations-ui-ux.md` establishes that a single operational Git hub in the right panel—paired with `BranchChip` branch switching and `CommandPalette` parity—minimizes context switching while keeping destructive actions safe.

## Decision

### D1: Add a singleton `git` tab in `RightPanel` with `Changes` and `Tree` sub-views
- Register a singleton `git` tab in `src/features/right-panel/tabs.ts` and `src/features/right-panel/registry.tsx`.
- Inside `GitPanel`, provide a segmented toggle between:
  - **Changes**: Sync bar (`↑ahead ↓behind`, `Fetch`, `Pull`, `Push`), Commit box, Merge Conflicts, Staged Changes, Working Tree Changes, and inline Diff + hunk actions.
  - **Tree**: Compact commit graph (`*`, `|`, `/`, `\`) with branch/HEAD/worktree badges, branch filter (`All Branches` / `Current Branch`), and a selected-commit inspector showing changed files and commit actions.

### D2: Support manual file/hunk staging, safe discard confirmations, commit/amend/undo, and conflict resolution
- All modified and untracked files start under **Changes**; users manually stage/unstage whole files (`+`/`-`) or individual diff hunks (`git apply --cached`).
- Committing with 0 staged files is disabled by default (unless **Amend** is checked) so nothing is committed accidentally.
- Provide **Amend last commit**, **Undo last local commit** (`git reset --soft HEAD~1`), and optional commit flags (`--no-verify`, `--signoff`) in a secondary menu.
- Discarding working-tree changes requires an explicit `AlertDialog` confirmation naming the target file(s).
- When `MERGE_HEAD` / `REBASE_HEAD` / `CHERRY_PICK_HEAD` is present, show a dedicated **Merge Conflicts** section with **Ours**, **Theirs**, **Both**, **Open in Editor**, and **Abort** / **Continue** controls.

### D3: Surface branch dirty/sync status and branch switching in `BranchChip` with `CommandPalette` parity
- Enhance `BranchChip` (`src/features/session/BranchChip.tsx`) to show a dirty indicator and `↑N ↓M` sync counts, and open a **Branch Switcher** popover (search local/remote branches, switch with dirty-tree `Stash & Switch` / `Leave Changes` guard, or create a new branch from `HEAD`).
- Keep `WorktreePopover` focused on multi-agent task worktrees.
- Register core Git actions (`Git: Stage All`, `Git: Fetch`, `Git: Pull`, `Git: Push`, `Git: Open Git Tab`, `Git: Open Git Tree`) in `CommandPalette`.

### D4: Extend existing `git` CLI wrappers in `src-tauri/src/workspace/`
- Reuse `git_exec` in `src-tauri/src/workspace/mod.rs` rather than adding `git2`/`gix` dependencies, preserving user hooks, SSH/credential helpers, and fast Rust builds.
- Add `src-tauri/src/workspace/git.rs` and Tauri commands for:
  - `git_status` (`git status --porcelain=v2 --branch -z` + merge/rebase state)
  - `git_stage_file`, `git_unstage_file`, `git_stage_all`, `git_unstage_all`, `git_stage_hunk`, `git_unstage_hunk`, `git_discard_file`, `git_discard_all`
  - `git_commit`, `git_undo_last_commit`
  - `git_list_branches`, `git_checkout_branch`, `git_create_branch`
  - `git_fetch`, `git_pull`, `git_push`
  - `git_resolve_conflict`, `git_abort_operation`, `git_continue_operation`
  - `git_log_graph`, `git_commit_detail`

## Consequences

- Users can perform 90%+ of daily Git operations (manual selective staging, committing, branching, syncing, conflict recovery, and tree inspection) directly inside Bentobox without opening an external terminal.
- Reusing `git_exec` keeps credential/hook behavior identical to the user's shell `git`.
- Unit tests in Rust (`src-tauri/src/workspace/git_test.rs`) and Vitest (`src/features/git/GitPanel.test.tsx`) must verify porcelain v2 parsing, staging/commit/undo/branch/conflict flows, and UI interactions.
