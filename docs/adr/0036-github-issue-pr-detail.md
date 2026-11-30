---
adr: ADR-0036
decisions:
  D1:
    title: Query GitHub issues and pull requests with text search, type toggles, state and assignment filters, and resilient error recovery
    state: accepted
    paths: ["src-tauri/src/github/**", "src/features/github/**"]
    protected: false
    use_cases: ["GH-1", "GH-2", "GH-3", "GH-5"]
  D2:
    title: Inspect full issue and pull request detail with Markdown bodies, branch and review metadata, CI check rollups, and expandable discussion threads
    state: accepted
    paths: ["src-tauri/src/github/**", "src/features/github/**"]
    protected: false
    use_cases: ["GH-4", "GH-6"]
  D3:
    title: Generate structured agent prompts from issue and pull request context, launch new sessions, inject composer prompts, check out branches, and open external browser links
    state: accepted
    paths: ["src-tauri/src/github/**", "src-tauri/src/workspace/**", "src/features/github/**", "src/features/session/**"]
    protected: false
    use_cases: ["GH-7", "GH-8", "GH-9", "GH-10", "GH-11"]
  D4:
    title: Run GitHub CLI commands asynchronously with bounded timeout and non-interactive safeguards, keyboard navigation, and view preference persistence
    state: accepted
    paths: ["src-tauri/src/github/**", "src/features/github/**"]
    protected: false
    use_cases: ["GH-12", "GH-13"]
---

# ADR-0036: GitHub Issue and Pull Request Detail, Rich Metadata, and Agent Prompt Actions

## Context

BentoBox's GitHub integration originally provided a minimal bridge to the GitHub CLI (`gh`) under ADR-0008.D1, fetching only basic issue and pull request attributes (`number`, `title`, `state`, `url`, and PR `headRefName`). During precheck analysis and user evaluation (recorded in ADR-0026), several major usability and functional limitations were identified:

- **U-M4 (Empty details and unhelpful workflow)**: When opening an issue or pull request, the inspector panel displayed "Details aren't loaded yet" because no backend command queried issue/PR descriptions, authors, timestamps, labels, assignees, milestones, comments, branches, or changed files. The "Use as prompt" action sent only the title and raw URL, forcing developers to manually copy requirements.
- **E5 (Issue and PR body and comments)**: Developers coordinating agent tasks require full access to issue descriptions, PR summaries, discussions, and review decisions to evaluate agent progress or formulate prompts without leaving the desktop environment.
- **B3 (`gh` command timeout and UI freeze)**: Invocations of `std::process::Command` in `src-tauri/src/github/mod.rs` ran synchronously without a deadline. Slow network requests or interactive terminal prompts (such as authentication or keychain queries) blocked the command thread and froze the desktop UI.
- **B10 (Loading spinner deadlock on error)**: `checkGitHubStatus()` and list queries lacked unified error handling, leaving loading indicators permanently active when queries were rejected or the CLI was unavailable.

The approved design frame is `.design/frames/github-detail.html`, and the exported behavior specification is `docs/design/github-detail.md`. This ADR builds on accepted decision ADR-0008.D1, app-shell layout ADR-0016.D2, and backlog items ADR-0026 U-M4, E5, B3, and B10.

## Decision

D1: **Query GitHub issues and pull requests with text search, type toggles, state and assignment filters, and resilient error recovery.**
The GitHub panel provides a searchable list with search input filtering (`GH-1`), segmented toggles between Issues and PRs (`GH-2`), filter controls for Open, Closed, and All states alongside an "Assigned to me" checkbox (`GH-3`), and an error notification banner with an inline Retry action (`GH-5`). Rejections clear loading states and present actionable recovery guidance, resolving ADR-0026 B10.

D2: **Inspect full issue and pull request detail with Markdown bodies, branch and review metadata, CI check rollups, and expandable discussion threads.**
Selecting any issue or pull request in the list navigates to the detailed inspector panel (`GH-4`), which displays full metadata: status dot, issue/PR number, title, author, relative creation time, draft badge, label pills, assignees, milestone, and target branches (`main ← bentobox/task-3`). The issue or PR summary renders as formatted GitHub-flavored Markdown. Discussion threads collapse older comments under an accessible `<details>` disclosure while keeping the latest response immediately visible (`GH-6`). Pull requests additionally present review approval status, mergeability conflict state, CI status check rollups (passing, pending, failing), and changed files with line addition/deletion metrics.

D3: **Generate structured agent prompts from issue and pull request context, launch new sessions, inject composer prompts, check out branches, and open external browser links.**
The detail panel equips developers with high-leverage agent workflow actions:
- Previewing the complete generated prompt in an overlay card showing summary, labels, and target files (`GH-7`).
- Starting a brand-new agent session pre-populated with task context, issue body, labels, and relevant file paths (`GH-8`).
- Injecting the issue or PR prompt directly into the current session's composer (`GH-9`).
- Checking out the pull request's branch into the active git workspace (`GH-10`).
- Opening the issue or PR URL directly in the external system browser via Tauri's opener plugin, preserving webview security (`GH-11`).

D4: **Run GitHub CLI commands asynchronously with bounded timeout and non-interactive safeguards, keyboard navigation, and view preference persistence.**
Resolving ADR-0026 B3, all `gh` CLI invocations run on asynchronous worker threads via `tokio::task::spawn_blocking` wrapped in a bounded deadline runner (5-second timeout) with `GH_PROMPT_DISABLED=1` (`GH-12`). Network stalls or unexpected CLI prompts fail gracefully rather than locking the desktop application. The panel supports keyboard navigation across list rows, Escape dismissals for previews, and persists active tab and filter preferences per project across sessions (`GH-13`).

## Open tasks

The following features depend on backend commands or API capabilities not yet implemented in `src-tauri/src/github/mod.rs` or `src/features/**`:

- `GH-1`: Needs server-side search parameter in `gh_list_issues` and `gh_list_prs` in `src-tauri/src/github/mod.rs` (`gh issue list --search <query>` / `gh pr list --search <query>`).
- `GH-3`: Needs state (`--state`) and assignee (`--assignee @me`) query arguments in `gh_list_issues` and `gh_list_prs`.
- `GH-4`: Needs `gh_get_issue_detail` and `gh_get_pr_detail` commands in `src-tauri/src/github/mod.rs` querying `gh issue view N --json number,title,state,author,body,labels,assignees,milestone,comments,createdAt,url` and `gh pr view N --json ...,baseRefName,headRefName,isDraft,mergeable,reviewDecision,statusCheckRollup,files,additions,deletions`.
- `GH-6`: Needs structured comments array in `gh_get_issue_detail` and `gh_get_pr_detail`.
- `GH-7`: Needs prompt generator module assembling body, labels, and files into prompt template text.
- `GH-8`: Needs session creation command accepting initial prompt and file context via `src/features/session/api.ts`.
- `GH-10`: Needs git branch checkout command in `src-tauri/src/workspace/mod.rs` or `gh pr checkout` bridge.
- `GH-12`: Needs `spawn_blocking` and bounded timeout runner in `src-tauri/src/github/mod.rs` to satisfy ADR-0026 B3.

## Open questions

None. The data requirements are specified in callout 5 (`U-M4e Data note`) and align with standard `gh issue view` and `gh pr view` JSON flags.

## Consequences

- The GitHub integration evolves from a read-only title list to an actionable task intake pipeline.
- Detail payloads remain bounded to individual items, fetched on demand on item selection.
- All CLI calls execute with timeout guards, eliminating app freezes caused by hanging `gh` processes.
- **Tests must prove:**
  - `gh_list_issues` and `gh_list_prs` accept optional search query, state, and assignee parameters.
  - Queries timing out beyond the deadline abort cleanly and return an error without blocking Tokio workers (`GH-12`).
  - Loading indicators clear when status or list checks reject, revealing retry buttons (`GH-5`).
  - Selecting an issue or PR populates detail fields (body, labels, comments, checks, files) (`GH-4`).
  - Expanding older comments toggles the thread disclosure while maintaining native accessibility (`GH-6`).
  - Preview prompt modal can be opened and dismissed via close button or Escape key (`GH-7`).
  - External links open through `@tauri-apps/plugin-opener` and never navigate the desktop window (`GH-11`).
