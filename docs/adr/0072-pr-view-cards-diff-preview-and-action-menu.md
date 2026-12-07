---
adr: ADR-0072
decisions:
  D1:
    title: PR and issue detail cards are tinted by meaning so they are told apart
    state: accepted
    paths: ["src/features/github/**"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: Each changed file in a pull request expands to show its diff
    state: accepted
    paths: ["src/features/github/**", "src-tauri/src/github/**"]
    protected: false
    use_cases: []
    supersedes: []
  D3:
    title: One action split button replaces the Actions card and sits in a pinned footer
    state: accepted
    paths: ["src/features/github/**"]
    protected: false
    use_cases: []
    supersedes: []
  D4:
    title: Right-panel PR and issue tabs are tinted by GitHub state
    state: accepted
    paths: ["src/features/github/**", "src/features/right-panel/**", "src/components/layout/RightPanel.tsx"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0072: PR view cards, diff preview and action menu

## Context
In the PR tab every card (Description, Checks, Changed files, Actions) uses the same `rounded-md border p-3` style, so they look alike. Changed files lists names and counts only, with no way to see the change. Seven or more action buttons are always visible and wrap onto several rows.

## Decision
D1: Cards are tinted by meaning, using existing theme colors only. Checks use success, danger or warning by the overall result. Changed files and Description stay neutral but get a distinct header. Merge status keeps its own tint. Color never carries meaning alone; each card keeps its text heading.
D2: Each row in Changed files is a disclosure. Opening it shows that file's diff with the existing `DiffBlock`. A new command `gh_pr_diff(projectPath, number)` runs `gh pr diff` and returns the diff split per file. Diffs load on first expand and are cached with the GitHub cache. Very large or binary files show a note instead of a diff. The file name also opens the file in the Files tab when it exists in the working tree.
D3: The Actions card is removed. One split button holds all actions: the primary is "Start session from this"; the dropdown holds Preview prompt, Use as prompt, Check out branch, Review with agent, Resolve with agent, Open in browser, and, when they apply, Ready for review, Reopen and Remove worktree. It sits in the pinned footer next to the Merge split button on open PRs, and alone in a slim footer for merged or closed PRs, drafts and issues. Merge stays a separate button.
D4: Tabs for a PR or issue in the unified right panel are tinted and iconed by GitHub state (open green, draft gray, merged purple, closed red, conflict amber). This restores ADR-0027.D4 after ADR-0068 and supersedes nothing; the fix shipped in #102 is tagged to ADR-0027.D4 and may be retagged to this decision.

## Consequences
Tests must prove: the cards carry distinct tint classes; a file row expands to a diff and loads it once; a failed or oversized diff shows a note; the action menu contains each action and calls the same handlers as before; the footer shows for merged PRs and issues; tab tint follows state in the unified panel. Existing tests that click the Actions card buttons must open the menu first.
