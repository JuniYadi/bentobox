---
adr: ADR-0060
decisions:
  D1:
    title: The right panel gains a Files tab that browses the session's working directory as a lazy, read-only File Tree with a file preview
    state: accepted
    paths: ["src-tauri/src/workspace/**", "src/features/files/**", "src/components/ui/file-tree.tsx", "src/components/layout/RightPanel.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: The right panel gains a Changes tab that lists the working directory's git status and shows a per-file diff, refreshed when an agent turn ends or files change
    state: accepted
    paths: ["src-tauri/src/workspace/**", "src/features/changes/**", "src/components/agents/diff-block.tsx", "src/components/layout/RightPanel.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D3:
    title: Both tabs are read-only, scoped to the active session's worktree (or the project root), bounded in size, and never follow paths outside it
    state: accepted
    paths: ["src-tauri/src/workspace/**", "src-tauri/src/project/**"]
    protected: false
    use_cases: []
    supersedes: []
  D4:
    title: The Files tab updates live from a debounced filesystem watcher on the folders the user has expanded, so created, renamed and removed entries appear without a manual refresh
    state: proposed
    paths: ["src-tauri/src/workspace/**", "src/features/files/**"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0060: Project file tree and git changes panel

## Context

Today the only view of what an agent did is `ChangedFiles` (ADR-0053.D2), a per-turn list built from tool events and shown inside the chat. Users cannot browse the project, cannot see the working tree's real git state (files changed by a shell command, a formatter, or by hand are invisible), and must leave BentoBox to run `git status` or open an editor. The right panel (`RightPanel.tsx`) holds only the GitHub panel (ADR-0041).

shadcn AI Elements already documents **File Tree** (see `docs/research/shadcn-ai-elements-mapping.md`, ADR-0059.D2). It is a recipe, not a registry item, so it is built locally from `Collapsible` and existing `src/components/ui` parts, as ADR-0057 and ADR-0059 did for the other recipes. The diff rendering we need already exists: `DiffBlock` and `numberDiff`, plus the bounded git runner in `workspace/diff.rs` (ADR-0038.D2: 5 s timeout, 512 KiB output cap, `GIT_OPTIONAL_LOCKS=0`).

Non-goals: editing files, staging, committing, discarding, or any write. Those need their own decision (and a permission story) later.

## Decision

D1: Add a **Files** tab to the right panel, next to GitHub.
- Backend: a Tauri command `list_dir(root, rel_path)` returns one directory level (name, kind, size, and a git status letter when known). The tree loads children when a folder opens; it never walks the whole repo up front.
- Hidden by default: `.git`, and anything matched by `.gitignore` is shown dimmed only when "show ignored" is on (off by default). `node_modules` and `target` are therefore skipped without a hard-coded list.
- UI: a local `src/components/ui/file-tree.tsx` following the AI Elements File Tree recipe (folder/file rows, chevrons, keyboard arrows, 28px rows per `DESIGN.md`). Expanded folders persist per session.
- Selecting a file opens a read-only preview below the tree: `CodeBlock` with the highlighting from ADR-0050, text files only, capped at 256 KiB with a "truncated" notice. Binary files show name and size only.
- Context action "Use as prompt reference" inserts `@path` into the composer, reusing the existing attachment/reference path. No new composer behavior.

D2: Add a **Changes** tab to the right panel.
- Backend: `git_status(root)` runs `git status --porcelain=v2 -z --untracked-files=normal` through the bounded runner in `workspace/diff.rs` (generalize `diff_git`, do not add a second subprocess helper), and `git_file_diff(root, path, staged)` returns the diff for one file. Renames and deletions are reported with their status letter.
- UI: groups **Staged**, **Changed**, **Untracked**, each as a File Tree with a status letter (M, A, D, R, ?) and `+A −D` counts. Clicking a file renders its diff with the existing `DiffBlock`. Status color follows `DESIGN.md`: small dot or letter only, no fills.
- A badge on the tab shows the changed-file count.
- Refresh: on tab focus, when an agent turn ends (the same event that finalizes `ChangedFiles`), and via a manual refresh button. No filesystem watcher in this ADR; if polling proves too stale, a `notify`-based watcher is a follow-up ADR.
- `ChangedFiles` in chat stays as the per-turn view; the Changes tab is the whole-tree view. Clicking a file in `ChangedFiles` opens it in the Changes tab.
- Non-git projects (ADR-0019) show the Files tab only; the Changes tab explains that the folder is not a git repository.

D3: Scope and safety, for both tabs.
- Root: the active session's worktree when worktree isolation is on (ADR-0003, ADR-0038), otherwise the project root. Switching sessions switches the tree.
- Every path is resolved relative to the root, canonicalized, and rejected if it escapes the root (including via symlinks, which are listed as links and not followed). Reuse the existing path validation from `workspace` and `project`.
- Limits: 5,000 entries per directory (then "N more not shown"), diff output 512 KiB (existing cap, surfaced as "Diff truncated"), preview 256 KiB. All git calls use the existing timeout and run with `GIT_OPTIONAL_LOCKS=0` so a status call never blocks an agent's own git operation.
- No network access and no writes.

D4: Live updates for the Files tab (proposed; needs maintainer acceptance before code may cite it. It answers open question 3 and refines D1's "refresh on focus" behaviour).
- Backend: `watch_dir(root)` and `unwatch_dir(root)` start and stop one `notify` watcher per validated root. The watcher is non-recursive per expanded folder (the UI registers each expanded folder and the root), so `node_modules` and `target` cost nothing unless the user expands them.
- Events are debounced (about 250 ms) and coalesced into a `files:changed` event carrying the root and the set of affected parent folders. The UI re-lists only those folders and keeps expanded state, selection and scroll position.
- `.git` internals are ignored by the watcher, and so are events under folders the UI has not expanded.
- The open preview reloads when its file changes and shows "File removed" when it disappears; it is never silently replaced.
- If the watcher cannot start (platform limit, too many watches), the tab falls back to D1's refresh on focus plus a manual refresh button and shows a small "Live updates unavailable" note.
- Every watched path goes through the D3 validation. Watchers stop when the tab is hidden, the session changes or the window closes.
- The Changes tab (D2) keeps its refresh rules; reusing this watcher for it is a later decision.

## Consequences

Users can see and browse what the agent touched, including changes made outside tool events, without leaving the app. The right panel becomes tabbed, so `RightPanel` tests that assume only GitHub content must be updated, and the GitHub panel's own per-session tab memory (ADR-0041.D3) is unaffected because the new tabs are siblings, not GitHub sub-tabs.

Costs: two new Tauri commands and a status poll per refresh; a large repo's first `git status` can hit the 5 s cap, which the UI must show as "Status incomplete" rather than an empty list.

Tests must prove:
- `list_dir` returns one level only, orders folders before files, hides `.git`, dims or hides ignored entries per the toggle, and caps at 5,000 entries.
- A path with `..`, an absolute path, and a symlink pointing outside the root are all rejected (Rust test with a real temp repo).
- `git_status` parses modified, added, deleted, renamed, untracked and staged-plus-modified (`MM`) files, and file names with spaces and non-ASCII characters (`-z` parsing).
- A timeout or oversized diff yields the truncated state, not an error or a hang.
- The Changes tab refreshes when a turn ends and shows the correct count badge; a non-git project shows the explanatory state.
- File Tree keyboard navigation (arrows, Enter, Left/Right to collapse/expand) and the reference action insert the right `@path`.
- With worktree isolation on, the tabs read the worktree and not the main checkout.
- D4: creating, renaming and deleting a file in an expanded folder emits one debounced `files:changed` for that folder; bursts coalesce; a change inside `.git` or an unexpanded folder emits nothing; the UI keeps expanded folders and selection across a refresh; a watcher start failure shows the fallback note.

Open questions for review before accepting:
1. Should the Files and Changes tabs live in the right panel (this proposal) or as a new left-sidebar section under the project tree?
2. Is read-only the right first scope, or should "open in editor" (external app) be included in D1? Resolved for now: D1 stays read-only. Editing inside the app is a separate decision (a later ADR).
3. Is refresh-on-turn-end enough, or do we want the `notify` watcher in this same ADR? Proposed answer: D4 adds the watcher for the Files tab.
