---
adr: ADR-0026
decisions:
  D1:
    title: Fix the ten precheck bugs and the four must-fix UX items before new features, then take enhancements and UX items from this backlog
    state: accepted
    paths: ["src-tauri/src/runner/**", "src-tauri/src/github/**", "src-tauri/src/teams/**", "src-tauri/src/workspace/**", "src-tauri/src/session/**", "src/features/github/**", "src/features/agent-detail/**", "src/features/settings/**", "src/App.tsx"]
    protected: false
    use_cases: []
  D2:
    title: Every UI item in this backlog has an approved design frame in .design/frames, and implementation follows that frame
    state: accepted
    paths: ["src/features/**", "src/components/**", "src/App.tsx", ".design/frames/**"]
    protected: false
    use_cases: []
---

# ADR-0026: Precheck Backlog: Bugs, Enhancements, UX and Design Frames

## Context

A quick read-only precheck of `src/` and `src-tauri/src/` (2026-11-30) looked for likely bugs, missing capabilities, and usability problems. The findings come from reading the code, not from running the app. Three were checked by hand: `runner/mod.rs:198-207`, `teams/mod.rs:268-291` and `App.tsx:305`. Line numbers are as of this commit and will drift.

The user also reported four UX problems from using the app: chat replies are not rendered as Markdown, the AI Activity log clutters the chat, the agent panel shows no useful progress, and opening an issue or PR shows no data. These are recorded as U-M1 to U-M4 and checked against the code.

## Decision

D1: **Fix the ten bugs and the four must-fix UX items (U-M1 to U-M4) below before starting new feature work. After that, pull enhancements and UX items from this backlog. Each item that changes behavior gets its own ADR or ADR amendment when it is picked up.**

D2: **Every UI item in this backlog links to a draft design frame in `.design/frames/`. A frame is committed with the ADR, reviewed in the design studio, and marked `approved` in `.design/frames.json` before its item is built. The approved frame is the visual reference, as in ADR-0016.D1.**

### Design frames

Preview with `python3 -m http.server 4173 -d .design` and open `http://localhost:4173`. All twelve frames are `approved` and follow design-studio 2.0.0: Tailwind utilities only, a `data-feature` id on every control, and a behavior spec per frame. The five frames marked new were drawn for this ADR and label their callouts with the item ids below. The seven others are the earlier approved frames, converted to the same rules with their look unchanged.

Each frame's feature breakdown is exported to `docs/design/<frame>.md` and is generated from `.design/frames.json`, so change the features there and re-export. Each feature id is also a use case in `docs/PRD.md` section 8. Each frame has one proposed ADR whose decisions cite those ids. Features whose data source does not exist yet are listed as Open tasks in that ADR and are not built until the ADR is accepted.

| Frame | Design | Feature breakdown | Features | Proposed ADR | Covers |
|:--|:--|:--|:--|:--|:--|
| App shell and project tree | [`project-tree-shadcn`](../../.design/frames/project-tree-shadcn.html) | [spec](../design/project-tree-shadcn.md) | 17 (`TREE`) | [0027](./0027-app-shell-project-tree.md) | earlier frame |
| Plan approval card | [`project-tree-plan-approve`](../../.design/frames/project-tree-plan-approve.html) | [spec](../design/project-tree-plan-approve.md) | 9 (`PLAN`) | [0028](./0028-plan-approval-card.md) | earlier frame |
| Agent detail | [`agent-detail`](../../.design/frames/agent-detail.html) | [spec](../design/agent-detail.md) | 9 (`AGENT`) | [0029](./0029-agent-detail-view.md) | earlier frame |
| Settings: teams | [`settings-teams`](../../.design/frames/settings-teams.html) | [spec](../design/settings-teams.md) | 11 (`TEAMS`) | [0030](./0030-settings-teams.md) | earlier frame |
| Chat | [`chat`](../../.design/frames/chat.html) | [spec](../design/chat.md) | 10 (`CHAT`) | [0031](./0031-chat-session.md) | earlier frame; U-M2 replaces its Activity card |
| Composer picker | [`composer-picker`](../../.design/frames/composer-picker.html) | [spec](../design/composer-picker.md) | 11 (`PICK`) | [0032](./0032-composer-picker.md) | earlier frame |
| Settings: harnesses | [`settings-harnesses`](../../.design/frames/settings-harnesses.html) | [spec](../design/settings-harnesses.md) | 8 (`HARN`) | [0033](./0033-settings-harnesses.md) | earlier frame |
| Chat v2 (new) | [`chat-v2`](../../.design/frames/chat-v2.html) | [spec](../design/chat-v2.md) | 11 (`CHAT2`) | [0034](./0034-chat-v2.md) | U-M1, U-M2, U2, U4, U5, U6, U7, U9, E3 |
| Agent progress panel (new) | [`agent-progress`](../../.design/frames/agent-progress.html) | [spec](../design/agent-progress.md) | 9 (`PROG`) | [0035](./0035-agent-progress-panel.md) | U-M3, E3, E4, U1 (Stop) |
| GitHub issue and PR detail (new) | [`github-detail`](../../.design/frames/github-detail.html) | [spec](../design/github-detail.md) | 13 (`GH`) | [0036](./0036-github-issue-pr-detail.md) | U-M4, E5, B10 (error state) |
| Onboarding and dialogs (new) | [`onboarding-and-dialogs`](../../.design/frames/onboarding-and-dialogs.html) | [spec](../design/onboarding-and-dialogs.md) | 13 (`ONB`) | [0037](./0037-onboarding-and-dialogs.md) | U1, U2, U3, U8, U10, E2, E6, E7 |
| Plan and worktree (new) | [`plan-and-worktree`](../../.design/frames/plan-and-worktree.html) | [spec](../design/plan-and-worktree.md) | 12 (`WT`) | [0038](./0038-plan-editing-and-worktrees.md) | E1, E8, E9, E10 |

133 features in total. The per-frame ADRs stay `proposed`: approving a frame fixes how it looks, accepting its ADR is the separate human step that unlocks building its behavior.

### Must-fix UX (user-reported)

| # | Problem | Evidence | Proposed design | Frame |
|:--|:--|:--|:--|:--|
| U-M1 | Chat does not render Markdown | `src/App.tsx:770-779` renders user and agent text in `<p className="whitespace-pre-wrap">`, so headings, lists, code fences, tables and links show as raw `**` and backticks. `package.json` has no Markdown renderer. | Render both message kinds as GitHub-flavored Markdown: headings, lists, inline code, fenced code with a language label and a Copy button, tables, and links that open through the opener plugin. Raw HTML is not rendered. Streaming text renders as it arrives. | [`chat-v2`](../../.design/frames/chat-v2.html) |
| U-M2 | The AI Activity log must be hidden | `src/App.tsx:800` shows an `Activity (N)` card in the chat that lists raw event kinds (`tool_call: Read`, `agent_thought: …`). | Remove the Activity card from the chat. Tool calls and thoughts are hidden by default. Each agent turn gets at most one collapsed muted line ("Used 4 tools · 12s") that expands into readable steps. A "Show activity" setting, off by default, brings the detail back. Raw event kinds never appear. Full detail lives in the agent panel (U-M3). This amends ADR-0018.D4. | [`chat-v2`](../../.design/frames/chat-v2.html) |
| U-M3 | Agent panel progress is useless and needs a new UI | `AgentRightPanel.tsx:76-211` has Overview (team, harness, status dot, tokens), Diff (only the first diff, as raw `<pre>`), and Logs (every event as `JSON.stringify`). "Files touched" reads `task.files`, which is usually empty. There is no current step, elapsed time or plan. `runner/events.rs:126` drops ACP `Plan` updates, which carry the agent's own todo list. `SubAgentCard.tsx` shows the raw task id. | Replace the three tabs with one progress panel: a header with status, elapsed time and a "Now:" line from the latest in-progress tool call; the agent's plan checklist from ACP `Plan` entries with "3 of 5" progress, falling back to a step timeline built from grouped tool calls; a per-file changes list with +/− counts and a unified diff; compact usage; and Stop (with confirm), Open worktree, and a "Raw log" link. The sub-agent card shows a mini progress bar, the "Now:" line and elapsed time. New backend data: record `Plan` updates, tool durations and diff line counts. This amends ADR-0016.D4 and ADR-0017.D3. | [`agent-progress`](../../.design/frames/agent-progress.html) |
| U-M4 | An open issue or PR shows no data and does not help the user | `src-tauri/src/github/mod.rs:99-138` asks `gh` only for `number,title,state,url[,headRefName]`. `GitHubPanel.tsx:101` shows "Details aren't loaded yet." "Use as prompt" sends only the title and URL. The list has no search, filter, author or check state. | List: search, an Issues/PRs toggle, an Open/Closed/All filter, and "Assigned to me". Rows show the state dot, author, time, comments and CI. Detail is loaded on open with `gh issue view` / `gh pr view --json …`: body as Markdown, labels, assignees, comments, and for PRs the base←head branches, review decision, checks, changed files and mergeable state. Actions: "Start session from this" (the prompt includes the body, labels and files, previewed first), "Use as prompt", "Check out branch" and "Open in browser". This extends ADR-0008.D1 and depends on B3 (`gh` timeout). | [`github-detail`](../../.design/frames/github-detail.html) |

### Bugs

| # | Bug | Evidence | Impact | Fix direction |
|:--|:--|:--|:--|:--|
| B1 | Concurrency cap ignores tasks in `review` | `src-tauri/src/runner/mod.rs:198-207` | Only `status == "running"` counts toward `MAX_RUNNING`. Tasks in `review` keep a live ACP process, so the number of processes has no upper bound. | Count every entry in `registry.running`. |
| B2 | Managed worktrees are never removed, and retrying a task fails | `runner/mod.rs:543-546`, `workspace/mod.rs:101-106`, `session/mod.rs:144` | Worktrees and branches pile up on disk. Retrying a failed worktree task fails because `bentobox/{task_id}` is still checked out. | Reuse the task's worktree on retry, and remove it on cancel or close. |
| B3 | `gh` calls have no timeout and block the command thread | `src-tauri/src/github/mod.rs:33-34, 52-55, 99-108, 120-129` | A stalled network or a `gh` prompt freezes the GitHub panel and Settings. | Make the commands async with `spawn_blocking`, and add a bounded runner like `auth::run_bounded`. |
| B4 | Blocking probes run on Tokio worker threads | `runner/mod.rs:514, 582-586` → `auth/mod.rs:50-71`, `agent/mod.rs:483-493` | `std::thread::sleep` polling for up to 2 s per probe stalls other running agents. | Use `spawn_blocking`, and probe only the target harness. |
| B5 | Title generation ignores Stop | `runner/mod.rs:766-818` | A detached task keeps a second ACP session busy for up to 30 s after Stop or cancel. | Select on `stop.changed()` or keep its `AbortHandle` in `TaskControl`. |
| B6 | A steer message is logged and then lost | `runner/mod.rs:289-294, 469` | `user_message` is written and queued. If the turn ends with something other than `EndTurn`, the queue is cleared and the message is silently dropped. | Persist the message only when it is dispatched, or emit an error for undelivered messages. |
| B7 | Deleting the default team leaves its role with no default | `src-tauri/src/teams/mod.rs:268-291` | Other paths keep one default per role. Delete does not. | In the same transaction, promote a remaining team with the same role. |
| B8 | Permission answers can be submitted twice or conflict | `src/App.tsx` permission buttons (~747), `AgentDetailView.tsx:417-436` | Allow and Deny can both be sent for the same `requestId`. | Disable every decision for a `requestId` while it is in flight. |
| B9 | Session-switch race in send and picker | `src/App.tsx` `handleSend` / `handlePickerSelection` (~419-475) | After `await`, `routeError`, `selectedHarness` and `error` are written to whichever session is now active. | Check the generation or session id after each await. |
| B10 | GitHub panel gets stuck on "Loading…" | `src/features/github/GitHubPanel.tsx:30-46`, `SettingsView.tsx:24-31` | `checkGitHubStatus()` runs outside the `try` or has no `.catch`. A rejection is unhandled and the spinner never clears. | Move it inside the `try` and show an error state. |

Also seen, at lower priority:

- `.lock().unwrap()` in ACP callbacks can panic when a lock is poisoned (`runner/mod.rs:607-811`, `agent/mod.rs:344-405`).
- `events` grows without bound, and `usage::aggregate` scans the whole session (`usage/mod.rs:95-120`).
- The `EventWriter.tools` map is never evicted (`runner/events.rs:25, 98, 114`).
- Title store errors are swallowed (`session/store.rs:38-53`).
- `git` runs with no timeout inside the v3 migration transaction (`db/mod.rs:64`).
- The keydown effect has no dependency array, and `Ctrl+B` conflicts with the shadcn sidebar on macOS (`App.tsx` ~317, `sidebar.tsx:96-110`).
- The resize pointer listener leaks on `pointercancel`.
- The catalog refresh generation race (`App.tsx` `fetchCatalog`).
- `TeamsSection` calls `onStateReady` during render.

### Enhancements

| # | Enhancement | Evidence of gap | Frame |
|:--|:--|:--|:--|
| E1 | Worktree panel: list, diff, merge back, discard | `features/workspace/api.ts:15-27` has no UI caller. The top-bar branch badge is static. | [`plan-and-worktree`](../../.design/frames/plan-and-worktree.html) |
| E2 | Full-text search over session messages and events | `ProjectTree.tsx:43-47` filters only by project name and session title. | [`onboarding-and-dialogs`](../../.design/frames/onboarding-and-dialogs.html) |
| E3 | Input/output token and cost breakdown | `StatusBar.tsx:92` shows only the total token count. `UsageTotals.costs` is never shown. | [`chat-v2`](../../.design/frames/chat-v2.html), [`agent-progress`](../../.design/frames/agent-progress.html) |
| E4 | Diff viewer that aggregates changes per file | `AgentRightPanel.tsx:61-74` uses only the first diff event and renders a raw `<pre>`. | [`agent-progress`](../../.design/frames/agent-progress.html) |
| E5 | GitHub issue and PR body and comments | `GitHubPanel.tsx:101` shows "Details aren't loaded yet." Folded into U-M4. | [`github-detail`](../../.design/frames/github-detail.html) |
| E6 | OS notifications for permission requests and for completed or failed runs | `App.tsx` `onRunnerEvent` only refreshes state. | [`onboarding-and-dialogs`](../../.design/frames/onboarding-and-dialogs.html) |
| E7 | Rename, archive and delete sessions; remove projects | `projectRemove` (`features/project/api.ts:69-71`) has no UI. | [`onboarding-and-dialogs`](../../.design/frames/onboarding-and-dialogs.html) |
| E8 | Editable plans: Revise, and per-task harness and worktree | `PlanCard.tsx:114-151` has these controls `disabled`. | [`plan-and-worktree`](../../.design/frames/plan-and-worktree.html) |
| E9 | Handoff builder between sessions | `renderHandoff` (`features/handoff/api.ts:22`) is never called. | [`plan-and-worktree`](../../.design/frames/plan-and-worktree.html) |
| E10 | Per-project defaults for harness, team and worktree opt-in | `App.tsx` `createNewSession` hard-codes `optInWorktree = false`. | [`plan-and-worktree`](../../.design/frames/plan-and-worktree.html) |

### UX

| # | UX item | Evidence | Frame |
|:--|:--|:--|:--|
| U1 | Ask for confirmation before Delete team and Stop agent | `TeamsSection.tsx:562-569` and the `runnerStop` callers act immediately. | [`onboarding-and-dialogs`](../../.design/frames/onboarding-and-dialogs.html) |
| U2 | Enter sends and Shift+Enter adds a newline; add a `⌘/` shortcut sheet; show `⌘N` | `RouteInput` (`App.tsx` ~625) and `keyboard.ts:4-11` | [`chat-v2`](../../.design/frames/chat-v2.html), [`onboarding-and-dialogs`](../../.design/frames/onboarding-and-dialogs.html) |
| U3 | First-run state with an Add project button | "New session" does nothing when there are no projects. `ProjectTree.tsx:59` has no button. | [`onboarding-and-dialogs`](../../.design/frames/onboarding-and-dialogs.html) |
| U4 | Live route chip and validation while typing `@harness/model:effort` | `routeError` shows only after Send. This is ADR-0022's open gap. | [`chat-v2`](../../.design/frames/chat-v2.html) |
| U5 | Keep pending permission requests visible above the composer | Today they scroll out of view, and the agent looks hung. | [`chat-v2`](../../.design/frames/chat-v2.html) |
| U6 | Auto-scroll only when the user is already near the bottom, with a "Jump to latest" button | `App.tsx:305` scrolls to the bottom on every event. | [`chat-v2`](../../.design/frames/chat-v2.html) |
| U7 | Errors in a dismissible banner with Retry; report background failures | `App.tsx:732` renders the error as muted text. Several loads use `.catch(() => {})`. | [`chat-v2`](../../.design/frames/chat-v2.html) |
| U8 | Skeleton loaders instead of "Loading…" text | `components/ui/skeleton.tsx` is not used anywhere. | [`onboarding-and-dialogs`](../../.design/frames/onboarding-and-dialogs.html) |
| U9 | Composer toolbar wraps; the non-git notice moves into a tooltip | `App.tsx:815` has no `flex-wrap`, and the inline notice at `App.tsx:841` crowds it. | [`chat-v2`](../../.design/frames/chat-v2.html) |
| U10 | Accessible labels: the collapsed sidebar toggle and the favorite buttons | The collapsed toggle is an icon-only button with no `aria-label`. Favorite button labels do not include the model name. | [`onboarding-and-dialogs`](../../.design/frames/onboarding-and-dialogs.html) |

## Consequences

- Bugs B1 to B7 are backend changes under existing ADRs: 0003, 0008, 0011, 0017 and 0018. Their fixes refine those decisions and do not supersede them.
- Each fix needs a regression test that proves the failure mode in its row. For example, for B1 the test shows a fourth task does not start while three tasks are in `review`.
- E1, E7 and E8 change domain behavior (worktree lifecycle, session lifecycle and plan revision). Each needs its own ADR before implementation.
- U-M1 adds a Markdown renderer dependency. It must not render raw HTML from agent output, and links must open in the system browser, never inside the webview.
- U-M2 changes what ADR-0018.D4 shows in the chat, and U-M3 replaces the tab layout from ADR-0016.D4. Their tests must be updated, not re-pinned: the chat shows no raw event kinds, and the agent panel shows plan progress when the agent publishes a plan.
- U-M3 needs the runner to record ACP `Plan` updates. U-M4 needs new `gh issue view` / `gh pr view` commands with the B3 timeout.
- The five frames are `approved` and use example data. Data that no decision supports yet is marked in each frame's callouts and is not built until a decision covers it (ADR-0016.D1).

## Acceptance of the frame ADRs (2026-11-30)

The user accepted ADR-0027 to ADR-0038 and ADR-0022.D3 for implementation. Where two frame ADRs describe the same surface, the newer frame wins:

- Chat: ADR-0034.D3 replaces the Activity card in ADR-0031.D1 (CHAT-2). The other CHAT items stand.
- Agent view: ADR-0035 replaces the three inspector tabs in ADR-0029.D3 (AGENT-5, AGENT-8). ADR-0029.D1 and D2 stand, except that Stop asks for confirmation as in ADR-0035.D4 and ADR-0037.D2.
- Plan: ADR-0038.D4 makes the edit and revise controls of ADR-0028.D2 (PLAN-2, PLAN-3) live. They show an unavailable reason only when the backend rejects the revision.
- GitHub: ADR-0036 is the contract for issue and PR actions. The extra ADR-0027.D4 actions (Ready for review, Reopen, Review with agent, Resolve with agent, Remove worktree) are built on the same `gh` runner and session-start path.

Open questions are answered as follows:

- ADR-0028: an explicit harness and model on a task override the team chain for that task. A task assigned to a team uses the chain.
- ADR-0030: key binding capture rejects combinations the OS reserves (⌘Q, ⌘W, ⌘H, ⌘M, ⌘Tab on macOS; Alt+F4, Alt+Tab, Ctrl+Alt+Delete on Windows and Linux). Worktree cleanup always asks for confirmation on every platform.
- ADR-0038: discarding a worktree with uncommitted changes first writes a patch backup to the app data directory. Worktree isolation stays opt-in and follows the project default.
