---
adr: ADR-0081
decisions:
  D1:
    title: Auto-archive a session when its associated pull request is merged, configurable via settings
    state: accepted
    paths: ["src/features/github/GitHubPanel.tsx", "src/features/github/api.ts", "src/components/layout/RightPanel.tsx", "src/App.tsx", "src/features/session/api.ts", "src-tauri/src/session/mod.rs", "src-tauri/src/db/mod.rs", "src-tauri/src/github/mod.rs", "src-tauri/src/github/pr_tracking.rs"]
    protected: false
    use_cases: []
  D2:
    title: Route GitHub PR and issue links directly by URL via gh CLI without requiring projectPath to be a git repository, falling back to a browser-open confirmation modal on failure
    state: accepted
    paths: ["src/components/layout/RightPanel.tsx", "src/features/github/GitHubPanel.tsx", "src/features/github/api.ts", "src/features/github/links.ts", "src/components/markdown/Markdown.tsx", "src-tauri/src/github/mod.rs"]
    protected: false
    use_cases: []
---

# ADR-0081: Auto-Archive Session on PR Merge and URL-Based GitHub Link Routing

## Context

Two workflow gaps exist around GitHub Pull Requests and Issues in BentoBox:

1. **Session lifecycle after PR merge:** When a session's work is opened as a PR and merged (either via `GitHubPanel`'s merge action or externally on GitHub), the session remains active in the sidebar until the user manually archives it via the context menu.
2. **PR/Issue links in non-git or multi-repo workspaces:** `RightPanel` currently intercepts GitHub PR/Issue links by calling `getGitHubRepoName(projectPath)`, which runs `gh repo view` with `current_dir = projectPath`. When a workspace root is a plain folder containing one or more sub-directory git repositories (e.g., monorepo/multi-repo workspace), `gh repo view` fails at the workspace root, so the link cannot be opened in the right sidebar and silently falls back to the external browser. Most `gh` CLI commands (`gh pr/issue view <url>`, `gh pr diff <url>`, `gh pr merge <url>`, `gh pr ready/reopen <url>`) accept a full GitHub URL directly without requiring `current_dir` to be a git repository.

## Decision

- **D1:** Associate sessions with their PR (or match the active session/branch) and automatically archive the session (`session_archive(..., true)`) when its PR transitions to `MERGED` (both on in-app merge in `GitHubPanel` and when a PR refresh/check observes `state === "MERGED"`), gated by a user setting.
- **D2:** Remove the `getGitHubRepoName(projectPath)` pre-check from `registerGitHubLinkHandler` and pass the full PR/Issue URL to `gh` backend commands (`gh_get_detail`, `gh_pr_diff`, `gh_item_action`, `gh_merge_pr`). When `gh <kind> view <url>` succeeds, open the item in the right sidebar; when it fails (e.g. unauthenticated, private/inaccessible repo, or `gh` unavailable), present a confirmation modal with a fallback action to open the URL in the external browser via `openUrl`. Only `gh pr checkout` continues to require a local git repository.

## Consequences

- **Cleaner sidebar:** Completed PR sessions automatically move out of the active project tree without manual cleanup, while remaining accessible under "Show archived".
- **Sub-directory git support without scanning:** Workspaces with nested git repositories can open, inspect, diff, and merge PRs/Issues in the right sidebar directly by URL without scanning subdirectories.
- **Explicit failure fallback:** Instead of silently bypassing the right sidebar on repo mismatch or `gh` errors, users get a clear modal option to open the link in their browser.
- **Tests must prove:**
  - Merging an associated PR triggers `session_archive(sessionId, true)` when enabled, and skips archiving when disabled or unrelated.
  - Clicking a GitHub PR/Issue URL in a non-git workspace root invokes `gh_get_detail` with the URL and opens the right-panel tab on success, or opens the browser-fallback modal on error.
