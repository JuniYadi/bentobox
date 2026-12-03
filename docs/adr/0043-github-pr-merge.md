---
adr: ADR-0043
decisions:
  D1:
    title: Merge an open pull request from its tab with the merge, squash or rebase method, after an explicit confirmation
    state: accepted
    paths: ["src-tauri/src/github/**", "src/features/github/**"]
    protected: false
    use_cases: ["GH-18", "GH-19"]
  D2:
    title: Offer only the merge methods the repository allows, and show what blocks a merge before the user confirms
    state: accepted
    paths: ["src-tauri/src/github/**", "src/features/github/**"]
    protected: false
    use_cases: ["GH-20"]
  D3:
    title: Pin the merge status and actions below the scrolling pull request body, group the body into sections, and show all comments
    state: accepted
    paths: ["src/features/github/**"]
    protected: false
    use_cases: ["GH-21"]
  D4:
    title: Offer merge as a GitHub-style split button whose dropdown picks the method, and remember the last method chosen
    state: accepted
    paths: ["src/features/github/**"]
    protected: false
    use_cases: ["GH-22"]
---

# ADR-0043: Merge a pull request from its GitHub tab

## Context

A pull request tab (ADR-0041.D1) can check out, mark ready, reopen, and start a review or resolve session (ADR-0036.D3), but not merge. The user finishes agent work in the browser. Merging is the only PR action that is irreversible from the app and changes the shared default branch, so it needs more care than the actions beside it.

`gh_item_action` (ADR-0036.D3) takes only `(kind, number, action)`; a merge also needs a method. `gh pr merge` run non-interactively fails unless exactly one of `--merge`, `--squash`, `--rebase` is given, and the CLI's own prompt is disabled (`GH_PROMPT_DISABLED`, ADR-0036.D4). GitHub lets a repository disable any of the three methods, and branch protection may still reject a merge the CLI accepts to try.

## Decision

D1: **Merge button with the three GitHub methods.**
- A `Merge` button in an open, non-draft PR tab opens an inline confirmation panel with a radio group: `Create a merge commit` (`--merge`), `Squash and merge` (`--squash`), `Rebase and merge` (`--rebase`). Nothing runs until the user presses `Confirm merge`; `Cancel` and Escape close the panel.
- A new Tauri command `gh_merge_pr(project_path, number, method)` runs `gh pr merge <n> --<method>` with the 120s mutation deadline (ADR-0036.D4). `method` is a closed set (`merge | squash | rebase`) checked in Rust; any other value fails with `Unsupported merge method` before `gh` starts. It is a separate command, not a new `gh_item_action` case, because it carries a parameter and a different confirmation contract.
- The command never passes `--delete-branch`, `--admin` or `--auto`. The branch is left alone and branch protection is never bypassed. Those can follow as their own decisions.
- On success the tab reloads the detail (state becomes `MERGED`), the list refreshes, and the button disappears. On failure the `gh` error text is shown in the tab and the panel stays open so the user can pick another method.
- The default selected method is `merge`, matching `gh` and GitHub's web default. The choice is not persisted.

D2: **Method availability and blockers.**
- Opening the panel reads `gh repo view --json mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed` (20s read deadline, ADR-0041.D4) through `gh_repo_merge_methods(project_path)`. A disallowed method is shown disabled with its reason; the first allowed method is preselected. If the read fails the three methods stay enabled and `gh` stays the authority.
- The panel lists blockers from the detail already loaded: `mergeable == CONFLICTING` disables `Confirm merge` (a merge cannot succeed); failing or pending checks and `reviewDecision` of `CHANGES_REQUESTED` or `REVIEW_REQUIRED` show a warning but do not disable it, because branch protection and who may merge are GitHub's decision and the CLI reports its refusal.

D3: **Merge box pinned, body in sections.** Review of the first build found the merge action at the end of a long scrolling body, with no overall check result and the comments collapsed.
- An open PR tab has a fixed `Merge status` box under the scrolling body, always visible. It shows one line each for checks (`All N checks passed`, `N of M checks failing`, `N of M checks running`, or `No checks reported`), review decision and conflicts, then the `Merge` button. `Show checks` lists the individual checks inside the box, capped in height.
- The method choice and `Confirm merge` replace the button in the same box, so merging never needs scrolling. Draft PRs show a note instead of the button. This replaces the in-body panel and the warnings of D2; conflict still blocks, and check and review state are shown as status instead of warnings.
- Errors from any PR action show in a banner above the scrolling body, not inside it.
- The body is split into bordered sections (header, details, description, comments, checks, changed files, actions) with a heading each. Comments are all shown: the older-comments disclosure (ADR-0036.D2, GH-6) is open by default and can still be collapsed.

D4: **Split button, remembered method.** Review of D3 found that choosing a method through radio buttons on every merge is slow, and that the app forgot the choice. The merge action now matches GitHub's.
- The pinned box shows one split button. Its label is the current method (`Merge pull request`, `Squash and merge` or `Rebase and merge`); a chevron beside it opens a menu of the three methods, each with a one-line description. Choosing a method only changes the button; it never merges.
- Pressing the label shows `Confirm <method>` and `Cancel` in place of the button, as before; nothing merges on the first press (D1). The radio group is removed.
- The last method chosen is saved in `localStorage` (`bentobox:github:merge-method`), shared by every project and PR, and survives a restart. A missing or unrecognised value means `merge`. The save happens when the user picks a method, not when a merge succeeds, so the preference holds even if the merge fails.
- If the repository disallows the remembered method (D2), the first allowed method is used for that PR and shown; the saved preference is not overwritten. A disallowed method is shown disabled in the menu with its reason.
- A conflict (D2) disables the split button, so the merge cannot be started. This replaces D2's preselection-on-open: methods load when the PR tab opens, not when the panel does.

## Considered Options

- **Extend `gh_item_action` with `("pr", "merge")`**: Rejected. It has no method argument, and encoding the method in the action string (`merge-squash`) turns a closed enum into string parsing.
- **Native GitHub REST merge call**: Rejected by ADR-0008.D1; `gh` already owns auth.
- **One-click merge with a default method**: Rejected. The wrong method (a merge commit where the project squashes) cannot be undone from the app.
- **Hide disallowed methods**: Rejected in favour of disabling with a reason, so the user sees the repository setting rather than a missing option.
- **`--delete-branch` by default**: Rejected here. It touches a local branch that an agent worktree (ADR-0003) may still use.

## Consequences

- `gh_merge_pr` and `gh_repo_merge_methods` register in `src-tauri/src/lib.rs`'s command list; `api.ts` gains `mergeGitHubPullRequest` and `getGitHubMergeMethods`.
- The merge button joins the PR action row in `GitHubPanel.tsx`, next to `Ready for review`, and disables while any other action is loading.
- Merging does not close or clean up a worktree session; removal stays the existing `Remove worktree` action.
- **Tests must prove:**
  - The Rust command maps each method to exactly one flag and rejects an unknown method without spawning `gh` (`GH-18`).
  - The button shows only for an open, non-draft PR, and no `gh_merge_pr` call happens before `Confirm merge` (`GH-18`).
  - Choosing Squash calls `gh_merge_pr` with `squash`; success reloads detail and list (`GH-18`).
  - A `gh` failure shows its message and keeps the panel open for another method (`GH-19`).
  - A repository that disallows a method shows it disabled, and the first allowed one is preselected (`GH-20`).
  - `mergeable == CONFLICTING` disables `Confirm merge`; failing checks do not (`GH-20`).
  - The merge status box states the check total, review and conflict result and is not inside the scrolling body; `Show checks` lists the checks (`GH-21`).
  - An action error shows outside the scrolling body (`GH-21`).
  - Older comments are visible by default and can be collapsed (`GH-6`).
  - The merge control is a split button with no radio buttons; its menu lists the three methods (`GH-22`).
  - Choosing a method relabels the button and does not call `gh_merge_pr`; confirming merges with that method (`GH-22`).
  - The chosen method survives a remount, and a corrupt stored value falls back to `merge` (`GH-22`).
  - A remembered method the repository disallows falls back to the first allowed one without overwriting the stored choice (`GH-20`).
