---
adr: ADR-0065
decisions:
  D1:
    title: A worktree branches from the project's source branch, defaulting to origin/main, after a best-effort fetch
    state: accepted
    paths: ["src-tauri/src/workspace/**", "src-tauri/src/runner/**", "src-tauri/src/settings/**", "src-tauri/src/db/**", "src/features/settings/**", "src/features/workspace/**"]
    protected: false
    use_cases: [WT-7]
    supersedes: []
  D2:
    title: A dirty main checkout never blocks a worktree run; the user is asked once before sending and told which base was used in a toast
    state: accepted
    paths: ["src-tauri/src/workspace/**", "src/features/workspace/**", "src/components/ui/**"]
    protected: false
    use_cases: [WT-7]
    supersedes: []
---

# ADR-0065: Worktree source branch and dirty-checkout warning

## Context
With worktree isolation on, a task worktree was created with `git worktree add -b bentobox/<id> <path> HEAD`, so it branched from whatever the main checkout had checked out, and uncommitted edits in the main checkout were silently left out. See ADR-0038.D3 (project defaults) and PRD: "uncommitted user changes ... require transparent status and safeguards".

## Decision
D1: Project settings gain a Source branch. The base of a new worktree is, in order: the task's explicit base, the project's Source branch, `origin/main`, the repository default branch (`origin/HEAD`), then `HEAD`. The runner runs a best-effort, time-limited `git fetch origin` first; a failed fetch falls back to the local ref and is reported, never fatal. The worktree is always a new branch `bentobox/<id>`.

D2: Uncommitted changes in the main checkout never cause an error because a worktree cannot see them. Before a send with isolation on, if the checkout is dirty, the user confirms "Continue" or "Cancel" (changes are not copied; no snapshot). After the worktree base is resolved, a toast reports the base ref and short commit and the number of uncommitted files left out. Errors still go to the chat error field.

## Consequences
Worktrees start from a predictable, up-to-date base. Tests prove the resolution order, the fetch-failure fallback, the dirty count, and that the dialog cancels the send.
