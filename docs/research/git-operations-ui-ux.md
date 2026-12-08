# First-Class Git Operations & UI/UX Research for Bentobox

Research note, 2026-12-08. Synthesizes primary-source UX patterns from VS Code, GitHub Desktop, GitButler, Lazygit, Zed, Magit, and official Git documentation alongside an audit of Bentobox's existing Rust (`src-tauri/src/`) and React (`src/`) codebase.

---

## 1. Core Mental Model & Information Architecture

Most Git fear stems from hiding Git's three-tree model behind opaque CLI errors or conflating local edits with remote state. First-class Git UIs make four distinct zones visible without forcing users to memorize commands:

| Zone | Git Concept | What the User Needs to See | Primary Source |
|:--|:--|:--|:--|
| **Working Tree** | Unstaged edits & untracked files | Modified/untracked file list, inline diff, dirty count | [Git Status Docs](https://git-scm.com/docs/git-status), [VS Code Source Control](https://code.visualstudio.com/docs/sourcecontrol/overview) |
| **Index (Staging Area)** | Next commit snapshot | Separate **Staged Changes** vs. **Changes** sections (or clear staged/unstaged split) with `+` / `-` toggles | [VS Code Source Control](https://code.visualstudio.com/docs/sourcecontrol/overview), [Magit Manual](https://magit.vc/manual/magit/) |
| **Local Commits** | Branch `HEAD` vs. upstream | Ahead/behind counts (`↑N ↓M`), recent commit list, amend/undo affordances | [GitHub Desktop Docs](https://docs.github.com/en/desktop), [Lazygit](https://github.com/jesseduffield/lazygit) |
| **Remote / Tracking** | `origin/<branch>` | Explicit Fetch / Pull / Push state, diverged-branch warnings, PR link | [GitHub Desktop Docs](https://docs.github.com/en/desktop), [Zed Git Docs](https://zed.dev/docs/git) |

**Key IA takeaway (Magit / Zed / VS Code):** Treat a single **Git Status view** as the operational hub rather than scattering status across dialogs. Users should see branch + ahead/behind + staged + unstaged + conflicts in one place, and drill into diffs or actions from there ([Magit Manual](https://magit.vc/manual/magit/), [Zed Git Docs](https://zed.dev/docs/git)).

---

## 2. Phased Feature Scope

### Phase 1 — Essential Everyday Operations (MVP)
Covers ~90% of daily developer and agent-review workflows without overwhelming the UI:
1. **Status & Diff Inspection:** Tracked (staged + unstaged), untracked, and conflicted files via `git status --porcelain=v2 --branch`; unified inline diff with additions/deletions.
2. **File, Hunk & Line Staging:** Stage/unstage whole files (`+`/`-`) and individual hunks or selected line ranges in the diff view.
3. **Safe Discard:** Discard unstaged file or hunk changes with an explicit confirmation dialog (and backup/undo warning for untracked files).
4. **Commit & Amend:** Required summary input + optional description, **Amend last commit** toggle, and **Undo last local commit** (soft reset back to staged/working tree).
5. **Branch Switching & Creation:** View current branch, switch branches (with dirty-tree stash/abort guard), create a new branch from current `HEAD` or base.
6. **Sync (Fetch / Pull / Push):** Clear `↑ahead ↓behind` counters; Fetch, Pull (with rebase/merge choice or fast-forward-only default), Push (with `--set-upstream` when unpushed).
7. **Basic Conflict Escape Hatch:** List conflicted files separately under **Merge Changes**, offer **Accept Current / Incoming / Both** or open in external editor, plus a prominent **Abort Merge/Rebase** button.

### Phase 2+ — Intermediate & Advanced Operations
1. **Stashing:** Named stash creation, stash list preview, apply/pop/drop, and auto-stash prompt on branch checkout.
2. **History & Reflog Recovery:** Commit log graph/list with commit diff inspection, cherry-pick, revert, and a reflog-backed **Undo** (`z` / `Ctrl+Z` pattern from Lazygit) for branch/commit/reset mistakes.
3. **Interactive Rebase & Fixup:** Reorder, squash, fixup, reword, or drop unpushed commits ([Lazygit](https://github.com/jesseduffield/lazygit)).
4. **3-Way Merge Editor & File Timeline:** Dedicated Current/Incoming/Result conflict view and per-file commit history ([VS Code Source Control](https://code.visualstudio.com/docs/sourcecontrol/overview)).
5. **AI-Assisted Commit Messages & Hunk Grouping:** Generate commit message drafts from staged diffs; group agent-produced hunks into logical commits ([GitButler](https://docs.gitbutler.com/)).

---

## 3. UX Patterns That Reduce Friction and Fear

### 3.1 Hunk & Line-Level Staging / Discarding
- **VS Code pattern:** Clicking a file opens its diff; selecting lines or hovering a hunk exposes gutter/toolbar actions (**Stage Selected Ranges**, **Unstage**, **Revert Selected Ranges**) ([VS Code Source Control](https://code.visualstudio.com/docs/sourcecontrol/overview)).
- **Lazygit / Magit pattern:** Keyboard-driven granularity—`Space` (Lazygit) or `s`/`u` (Magit) stages/unstages the file, hunk, or visual line selection at the cursor without switching modes ([Lazygit](https://github.com/jesseduffield/lazygit), [Magit Manual](https://magit.vc/manual/magit/)).
- **GitButler insight:** Parsing changes into discrete diff hunks enables assigning different hunks from the same working tree to separate logical commits or branches ([GitButler](https://docs.gitbutler.com/)). In Bentobox, where agents may touch multiple concerns in one worktree, hunk-level staging lets the user split an agent's changes into clean commits before merging.

### 3.2 Commit UX
- **Summary + Description split:** GitHub Desktop enforces a concise summary field (with character-limit guidance) and an optional multi-line description box, plus a clear primary action (`Commit to <branch>`) ([GitHub Desktop Docs](https://docs.github.com/en/desktop)).
- **Amend & Undo:** GitHub Desktop surfaces an **Undo** button immediately next to the latest unpushed commit so a premature commit is one click to reverse into the working tree ([GitHub Desktop Docs](https://docs.github.com/en/desktop)).
- **Auto-stage prompt / guard:** If the user clicks Commit with nothing staged but unstaged changes present, either disable Commit with a clear hint ("Stage changes to commit") or offer a one-click "Stage all & commit" confirmation (matching VS Code's `git.enableSmartCommit` affordance).

### 3.3 Branch & Worktree Switching / Cleanup
- Bentobox already isolates agent tasks in `bentobox/<taskId>` worktrees (`src-tauri/src/workspace/mod.rs`, `docs/design/plan-and-worktree.md`).
- **GitButler vs. Worktrees:** GitButler's blog notes that native `git worktree` isolates directories well for parallel agents, but creates friction around disk duplication, shared dependencies, and manual branch integration ([GitButler Blog](https://blog.gitbutler.com/)).
- **UX implication for Bentobox:** Keep worktree creation/adoption automatic per task, but surface **branch switching, base-branch sync, diff inspection, merge-into-main, and post-merge cleanup** cleanly so users never have to `cd` into `.bentobox/worktrees/...` manually.
- **Dirty-state guard on checkout:** Following GitHub Desktop, attempting to switch branches with uncommitted changes should offer **Leave changes** (if clean checkout possible) or **Stash & switch** rather than failing with a raw `git checkout` error ([GitHub Desktop Docs](https://docs.github.com/en/desktop)).

### 3.4 Syncing (Fetch / Pull / Push)
- Always show explicit `↑N` (outgoing) and `↓M` (incoming) counts relative to the upstream tracking branch ([VS Code Source Control](https://code.visualstudio.com/docs/sourcecontrol/overview)).
- **Diverged branches (`↑N ↓M`):** Never silently force-push or auto-merge. Present a clear choice: **Pull (Rebase)**, **Pull (Merge)**, or **Push with lease** (only when history was intentionally amended/rebased locally and explicitly confirmed).

### 3.5 Undoability & Safety Nets
- **Destructive-action confirmations:** Discard changes, delete branch, force-push, and `reset --hard` must require explicit confirmation naming the affected files/branch—matching Bentobox's existing `AlertDialog` pattern in `src/features/workspace/WorktreePopover.tsx` and backup-before-discard in `discard_worktree_with_backup` (`src-tauri/src/workspace/mod.rs:1187`).
- **Reflog-backed Undo:** Lazygit's `z` undo / `Ctrl+z` redo works by recording reflog states for commits, checkouts, and resets, while clearly documenting that working-tree discards cannot be undone via reflog ([Lazygit](https://github.com/jesseduffield/lazygit)). Surfacing a "Recent Git actions / Reflog" recovery list dramatically lowers user anxiety.

### 3.6 Conflict Resolution UX
- **Dedicated Conflicts section:** Group unmerged (`u` in porcelain v2) files at the top of the status list ([VS Code Source Control](https://code.visualstudio.com/docs/sourcecontrol/overview), [Git Status Docs](https://git-scm.com/docs/git-status)).
- **Per-hunk & per-file actions:** Provide **Accept Current (Ours)**, **Accept Incoming (Theirs)**, **Accept Both**, and **Open in Editor** (`open_worktree_in_editor` already exists in `src-tauri/src/workspace/mod.rs:947`).
- **Always show an escape hatch:** While `MERGE_HEAD`, `REBASE_HEAD`, or `CHERRY_PICK_HEAD` exists, display a persistent banner with **Abort Merge/Rebase** and **Continue** (enabled once 0 conflicted files remain).

### 3.7 Keyboard + Command Palette Parity
- **Magit / Lazygit / Zed lesson:** Every mouse button (stage, unstage, commit, branch switch, fetch, pull, push, discard) should have a corresponding Command Palette entry and keyboard shortcut when the Git panel is focused, plus `?` or tooltip shortcut hints ([Lazygit](https://github.com/jesseduffield/lazygit), [Magit Transient](https://magit.vc/manual/transient/), [Zed Git Docs](https://zed.dev/docs/git)).

---

## 4. Bentobox Current State & Gap Analysis

### 4.1 What Bentobox Already Has
- **Rust Git CLI runner (`src-tauri/src/workspace/mod.rs`):**
  - `git_exec`, `git_output`, `git` (`mod.rs:62-103`) run `git` with `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`, concurrent stdout/stderr pipe draining, and a 30s timeout.
  - Worktree lifecycle: `create_worktree`, `list_worktrees`, `list_session_worktrees`, `remove_worktree`, `discard_worktree_with_backup`, `worktree_adoption_candidates`, `adopt_worktree` (`mod.rs:989-1187`, `adoption.rs:250-257`).
  - Worktree diff & merge: `worktree_diff_at` (`diff.rs:63`) computes `merge-base`, `--numstat -z`, unified patch (capped at 512 KiB), and untracked files (capped at 256 files / 32 KiB each) with a 5s timeout. `merge_worktree` (`mod.rs:647`) preflights with `git merge-tree`, checks clean working tree, runs `merge --no-ff`, and aborts on failure.
  - Source resolution: `resolve_source` (`source.rs:34`) resolves `origin/main` / remote HEAD / `HEAD` and counts dirty files via `dirty_count` (`source.rs:21`).
  - Branch query: `get_repo_branch` (`mod.rs:1084`) and `gh_workspace_status` (`src-tauri/src/github/mod.rs:310`, returning `(branch, is_dirty)`).
- **React UI:**
  - `BranchChip` (`src/features/session/BranchChip.tsx:16`): displays current branch under the composer and toggles worktree mode, refreshing on `window` event `bentobox-branch-changed`.
  - `WorktreePopover` (`src/features/workspace/WorktreePopover.tsx`): lists session worktrees with View diff (`WorktreeDiffView.tsx`), Merge into main, Open in editor, Discard (with backup), and explicit Worktree Adoption.
  - `DiffBlock` (`src/components/agents/diff-block.tsx:13`): renders unified diffs with `bg-success/10` and `bg-danger/10` line highlights (`DESIGN.md` tokens).
  - `RightPanel` (`src/components/layout/RightPanel.tsx`, `src/features/right-panel/tabs.ts`, `registry.tsx`): extensible tab system (`github-list`, `issue`, `pr`, `files`, `terminal`, `file`).
  - `CommandPalette` (`src/features/session/CommandPalette.tsx:16`): supports `actions: PaletteAction[]` alongside session/project search.
  - `StatusBar` (`src/components/layout/StatusBar.tsx:49`): bottom 28px bar (`h-7`, `text-[11px]`) showing harness/auth/quota/usage status.

### 4.2 Where the Gaps Are
| Area | Current Gap |
|:--|:--|
| **Staging & Index** | No backend commands or UI for `git status --porcelain=v2`, `git add`, `git reset` (unstage), or hunk/line `git apply --cached`. |
| **Committing** | No commit, amend, or undo-last-commit commands; users must open a terminal to commit in main checkout or worktrees. |
| **Branch Operations** | `GH-10` (`docs/design/github-detail.md:112`) specifies PR branch checkout, and `WorktreePopover` shows worktree branches, but there is no general branch list, branch switcher, or branch creator. |
| **Remote Sync** | `source.rs:40` runs `git fetch --quiet origin` during worktree creation, but there is no user-facing Fetch/Pull/Push or ahead/behind indicator. |
| **Conflict Resolution** | `merge_worktree` (`mod.rs:682`) aborts on conflict; there is no UI to inspect or resolve conflicts in-place. |
| **Live Refresh** | `Cargo.toml` has no filesystem watcher (`notify` crate is absent; `notify-rust` is desktop notifications only). Branch refresh relies on manual `bentobox-branch-changed` events. |

---

## 5. Recommended Integration & Architecture for Bentobox

### 5.1 UI Entry Points (Fitting `DESIGN.md` & Existing Shell)
Follow `DESIGN.md` (dark zinc, 1px borders, 28–32px list rows, 16px lucide icons, monospace for branches/paths/diff counts, status dots only—no colored text fills):
1. **`RightPanel` "Git" Tab (`src/features/right-panel/tabs.ts`, `registry.tsx`):**
   - Add a singleton `{ id: "git", type: "git", params: {} }` tab alongside `files` and `github-list`.
   - **Layout:** Compact header (current branch + `↑N ↓M` sync buttons + refresh) → **Merge Changes** (when conflicted) → **Staged Changes** (`-` unstage, commit box with summary/description + Amend checkbox + Commit button) → **Changes** (`+` stage, `↺` discard with `AlertDialog`) → **Recent Commits** (collapsible, with "Undo last commit" for unpushed `HEAD`).
   - Clicking any file opens an inline/center-pane diff view built on `DiffBlock` (`src/components/agents/diff-block.tsx`) extended with per-hunk / selected-line **Stage**, **Unstage**, and **Discard** gutter actions.
2. **`BranchChip` (`src/features/session/BranchChip.tsx`) & `StatusBar` (`src/components/layout/StatusBar.tsx`):**
   - Enhance `BranchChip` to show dirty dot + `↑N ↓M` counts and open a lightweight **Branch Switcher Popover** (filterable branch list, "New branch…", dirty-checkout stash/abort guard) while keeping `WorktreePopover` focused on multi-agent task worktrees.
   - Optionally mirror repo dirty/ahead-behind state as a `StatusItem` in `StatusBar` (reusing `TONE_CLASS` dots).
3. **`CommandPalette` (`src/features/session/CommandPalette.tsx`):**
   - Register Git actions (`Git: Open Git panel`, `Git: Stage all`, `Git: Commit…`, `Git: Switch branch…`, `Git: Fetch`, `Git: Pull`, `Git: Push`) in `App.tsx`'s `actions` array so keyboard-first users have full parity.

### 5.2 Rust Backend Approach (`src-tauri/src/workspace/`)
- **Extend the existing `git` CLI wrapper, do not add `git2` or `gix` yet:**
  - `src-tauri/Cargo.toml` currently avoids C-sys dependencies (`libgit2-sys`) and keeps dev builds fast (`ADR-0015.D1`).
  - Bentobox already has hardened `git` subprocess execution (`git_exec` in `mod.rs:62`, `diff_git` in `diff.rs:14`) with `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`, bounded pipe draining, and timeouts.
  - CLI `git` guarantees 100% behavioral parity with user hooks, credential helpers, SSH agents, `.gitconfig`, and `git worktree` locks.
- **Use `git status --porcelain=v2 --branch -z`:**
  - Parse `# branch.oid`, `# branch.head`, `# branch.upstream`, `# branch.ab +A -B` for exact ahead/behind counts, `1`/`2` records for staged (`X`) vs. unstaged (`Y`) states, `u` records for unmerged conflict stages, and `?` for untracked files ([Git Status Docs](https://git-scm.com/docs/git-status)).
  - Use `-z` (NUL-delimited) to handle spaces and non-ASCII filenames safely without quoting bugs.
- **Hunk & line staging via `git apply --cached --unidiff-zero`:**
  - Construct a minimal unified patch from the selected hunk/lines and pipe it to `git apply --cached` (or `--cached --reverse` to unstage), which is the standard approach used by VS Code and Lazygit.
- **File Watcher & Refresh Strategy:**
  - Avoid continuous polling. Refresh Git status on: (a) window focus / tab activation (matching `FilesPanel.tsx`'s `active` prop pattern), (b) completion of any mutating Git command or agent turn (`onRunnerEvent`), and (c) optionally a debounced (300–500ms) `notify` watcher on `.git/HEAD`, `.git/index`, `.git/refs/` and the working tree if real-time external-editor updates are needed.

---

## 6. Sources

### Repo Primary Sources
- Design tokens & UI grammar: [DESIGN.md](file:///Users/juniyadi/github/juniyadi/bentobox/DESIGN.md)
- Worktree & diff specs: [docs/design/plan-and-worktree.md](file:///Users/juniyadi/github/juniyadi/bentobox/docs/design/plan-and-worktree.md)
- GitHub & PR checkout specs: [docs/design/github-detail.md](file:///Users/juniyadi/github/juniyadi/bentobox/docs/design/github-detail.md)
- Rust dependencies: [src-tauri/Cargo.toml](file:///Users/juniyadi/github/juniyadi/bentobox/src-tauri/Cargo.toml)
- Workspace Git & worktree backend: [src-tauri/src/workspace/mod.rs](file:///Users/juniyadi/github/juniyadi/bentobox/src-tauri/src/workspace/mod.rs), [diff.rs](file:///Users/juniyadi/github/juniyadi/bentobox/src-tauri/src/workspace/diff.rs), [source.rs](file:///Users/juniyadi/github/juniyadi/bentobox/src-tauri/src/workspace/source.rs), [adoption.rs](file:///Users/juniyadi/github/juniyadi/bentobox/src-tauri/src/workspace/adoption.rs)
- GitHub & workspace status backend: [src-tauri/src/github/mod.rs](file:///Users/juniyadi/github/juniyadi/bentobox/src-tauri/src/github/mod.rs)
- Shell & Git UI components: [RightPanel.tsx](file:///Users/juniyadi/github/juniyadi/bentobox/src/components/layout/RightPanel.tsx), [tabs.ts](file:///Users/juniyadi/github/juniyadi/bentobox/src/features/right-panel/tabs.ts), [registry.tsx](file:///Users/juniyadi/github/juniyadi/bentobox/src/features/right-panel/registry.tsx), [WorktreePopover.tsx](file:///Users/juniyadi/github/juniyadi/bentobox/src/features/workspace/WorktreePopover.tsx), [WorktreeDiffView.tsx](file:///Users/juniyadi/github/juniyadi/bentobox/src/features/workspace/WorktreeDiffView.tsx), [diff-block.tsx](file:///Users/juniyadi/github/juniyadi/bentobox/src/components/agents/diff-block.tsx), [BranchChip.tsx](file:///Users/juniyadi/github/juniyadi/bentobox/src/features/session/BranchChip.tsx), [StatusBar.tsx](file:///Users/juniyadi/github/juniyadi/bentobox/src/components/layout/StatusBar.tsx), [CommandPalette.tsx](file:///Users/juniyadi/github/juniyadi/bentobox/src/features/session/CommandPalette.tsx)

### External Primary Sources
- VS Code Source Control: https://code.visualstudio.com/docs/sourcecontrol/overview
- GitHub Desktop Documentation: https://docs.github.com/en/desktop
- GitButler Documentation & Engineering Blog: https://docs.gitbutler.com/ and https://blog.gitbutler.com/
- Lazygit Repository & Keybindings: https://github.com/jesseduffield/lazygit
- Zed Git Integration Docs: https://zed.dev/docs/git
- Magit & Transient Manuals: https://magit.vc/manual/magit/ and https://magit.vc/manual/transient/
- Git Official Documentation: https://git-scm.com/docs/git-status, https://git-scm.com/docs/git-worktree, https://git-scm.com/docs/git-diff
