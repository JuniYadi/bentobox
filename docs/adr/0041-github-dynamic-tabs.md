---
adr: ADR-0041
decisions:
  D1:
    title: Browse and inspect GitHub issues and pull requests in a dynamic tab strip, one tab per item plus an on-demand list tab
    state: proposed
    paths: ["src/features/github/**", "src/components/layout/RightPanel.tsx"]
    protected: false
    use_cases: ["GH-14", "GH-15"]
  D2:
    title: Open same-repository issue and pull request links from chat and sub-agent messages in a GitHub tab instead of the system browser
    state: proposed
    paths: ["src/features/github/**", "src/components/markdown/**", "src-tauri/src/github/**"]
    protected: false
    use_cases: ["GH-16"]
  D3:
    title: Restore the open GitHub tabs of each session
    state: proposed
    paths: ["src/features/github/**"]
    protected: false
    use_cases: ["GH-17"]
  D4:
    title: Give GitHub list and detail reads a 20 second deadline, keeping 5 seconds for status and git probes
    state: proposed
    paths: ["src-tauri/src/github/**"]
    protected: false
    use_cases: ["GH-12"]
---

# ADR-0041: GitHub dynamic tabs

## Context

The right panel (ADR-0016.D2, ADR-0036) shows the issue/PR list and one detail view at once. On a wide panel the list and the detail sit in two columns (`lg:flex-row` in `GitHubPanel.tsx`), so the detail is squeezed, and the list column stays on screen while you read. Only one item can be open, so comparing two items means going back and forth. Links to issues and PRs in agent replies open the system browser (`Markdown.tsx`, ADR-0036.D3 GH-11), which takes the user out of the app.

The owner wants Chrome-style dynamic tabs: no sticky list column, each issue or PR in its own tab, and links opened by the main chat or a sub-agent landing in a tab. Tabs are also the extension point for other kinds of content later (the tab `kind` is an open union).

This supersedes the list-plus-detail navigation of ADR-0036.D2 (GH-4 "Back to list", the two-column layout and the "Select an issue…" placeholder). It keeps ADR-0036's data, filters, actions and prompts unchanged. The panel's open/collapsed default stays as ADR-0040.D1 defines it.

## Decision

D1: **Dynamic tab strip.** The right panel is a tab strip over a single content area.
- A tab is one issue, one PR, or the list. The list is a tab of its own, opened by a `+` button; there is at most one list tab. Search, type, state and assignee filters (ADR-0036.D1) live in it unchanged.
- Clicking a list row opens that item in a new tab and activates it. Middle-click or ⌘/Ctrl-click opens it in the background. An item that is already open is activated, never duplicated.
- A tab closes with its `×` or a middle-click. Closing the active tab activates its right neighbour, else its left one. With no tabs the panel shows a `Browse issues and pull requests` action. Left/Right/Home/End move between tabs (roving tabindex).
- An item tab loads its detail lazily the first time it is activated, then stays mounted, so scroll position and an open prompt preview survive a tab switch.
- Item actions (ADR-0036.D3) are unchanged and live in the item tab.

D2: **Links open in tabs.** A link in a chat or sub-agent message to an issue or PR of the active project's repository (`github.com/<owner>/<repo>/issues|pull/<n>`) opens or focuses that item's tab, expands the panel, and leaves the chat view. All other links open in the system browser as before. The repository is read with `gh repo view` (`gh_repo_name`) and cached per project path.

D3: **Per-session restore.** The open tabs and the active tab are saved per session in `localStorage` (`bentobox:github:tabs:<sessionId>`) and restored when that session is shown again, including after a restart. Closed tabs are not remembered.

D4: **Read deadline.** Observed: opening the closed PR list or a closed PR failed with "GitHub CLI timed out". `gh pr list --state closed` took 2.3–10s across runs against ADR-0036.D4's 5s limit, while open lists take under 1s. Issue, PR list, detail and `gh_repo_name` reads now run with a 20s deadline (`GH_READ_TIMEOUT`). Status, auth and git probes keep 5s so a missing or hung `gh` is still reported quickly, and mutations keep 120s. This supersedes the 5-second figure in ADR-0036.D4; the bounded, non-interactive runner is unchanged.

## Consequences

- The two-column layout and the `lg:` breakpoints in `GitHubPanel.tsx` are removed; the panel needs no extra width for a detail.
- Existing GH-4 and GH-13 tests change: a row opens a tab, and Escape in an item tab no longer returns to the list.
- Links open in the app only when the repository matches; a failed `gh repo view` falls back to the system browser.
- **Tests must prove:**
  - Clicking a row opens an active tab; a second click on the same row activates it and creates no duplicate (`GH-14`).
  - Middle-click opens in the background and leaves the active tab unchanged (`GH-14`).
  - `+` opens one list tab, and a second `+` focuses it (`GH-15`).
  - Closing the active tab activates its neighbour; closing the last tab shows the empty state (`GH-15`).
  - A same-repo issue link in a message opens a tab and does not call the opener; another repo or host uses the opener (`GH-16`).
  - Tabs reload from storage per session and a missing or corrupt entry yields no tabs (`GH-17`).
