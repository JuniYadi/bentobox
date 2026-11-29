---
adr: ADR-0026
decisions:
  D1:
    title: Fix the ten precheck bugs before new features, then take enhancements and UX items from this backlog
    state: proposed
    paths: []
    protected: false
    use_cases: []
---

# ADR-0026: Precheck Backlog: Bugs, Enhancements and UX

## Context

A quick read-only precheck of `src/` and `src-tauri/src/` (2026-11-30) looked for likely bugs, missing capabilities, and usability problems. The findings come from reading the code, not from running the app. Three were checked by hand: `runner/mod.rs:198-207`, `teams/mod.rs:268-291` and `App.tsx:305`. Line numbers are as of this commit and will drift.

## Decision

D1: **Fix the ten bugs below before starting new feature work. After that, pull enhancements and UX items from this backlog. Each item that changes behavior gets its own ADR or ADR amendment when it is picked up.**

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

| # | Enhancement | Evidence of gap |
|:--|:--|:--|
| E1 | Worktree panel: list, diff, merge back, discard | `features/workspace/api.ts:15-27` has no UI caller. The top-bar branch badge is static. |
| E2 | Full-text search over session messages and events | `ProjectTree.tsx:43-47` filters only by project name and session title. |
| E3 | Input/output token and cost breakdown | `StatusBar.tsx:92` shows only the total token count. `UsageTotals.costs` is never shown. |
| E4 | Diff viewer that aggregates changes per file | `AgentRightPanel.tsx:61-74` uses only the first diff event and renders a raw `<pre>`. |
| E5 | GitHub issue and PR body and comments | `GitHubPanel.tsx:91` shows "Details aren't loaded yet." |
| E6 | OS notifications for permission requests and for completed or failed runs | `App.tsx` `onRunnerEvent` only refreshes state. |
| E7 | Rename, archive and delete sessions; remove projects | `projectRemove` (`features/project/api.ts:69-71`) has no UI. |
| E8 | Editable plans: Revise, and per-task harness and worktree | `PlanCard.tsx:114-151` has these controls `disabled`. |
| E9 | Handoff builder between sessions | `renderHandoff` (`features/handoff/api.ts:22`) is never called. |
| E10 | Per-project defaults for harness, team and worktree opt-in | `App.tsx` `createNewSession` hard-codes `optInWorktree = false`. |

### UX

| # | UX item | Evidence |
|:--|:--|:--|
| U1 | Ask for confirmation before Delete team and Stop agent | `TeamsSection.tsx:562-569` and the `runnerStop` callers act immediately. |
| U2 | Enter sends and Shift+Enter adds a newline; add a `⌘/` shortcut sheet; show `⌘N` | `RouteInput` (`App.tsx` ~625) and `keyboard.ts:4-11` |
| U3 | First-run state with an Add project button | "New session" does nothing when there are no projects. `ProjectTree.tsx:59` has no button. |
| U4 | Live route chip and validation while typing `@harness/model:effort` | `routeError` shows only after Send. This is ADR-0022's open gap. |
| U5 | Keep pending permission requests visible above the composer | Today they scroll out of view, and the agent looks hung. |
| U6 | Auto-scroll only when the user is already near the bottom, with a "Jump to bottom" button | `App.tsx:305` scrolls to the bottom on every event. |
| U7 | Errors in a dismissible banner with Retry; report background failures | The error renders as muted text. Several loads use `.catch(() => {})`. |
| U8 | Skeleton loaders instead of "Loading…" text | `components/ui/skeleton.tsx` is not used anywhere. |
| U9 | Composer toolbar wraps; the non-git notice moves into a tooltip | The toolbar has no `flex-wrap`, and the inline notice crowds it. |
| U10 | Accessible labels: the collapsed sidebar toggle and the favorite buttons | The collapsed toggle is an icon-only button with no `aria-label`. Favorite button labels do not include the model name. |

## Consequences

- Bugs B1 to B7 are backend changes under existing ADRs: 0003, 0008, 0011, 0017 and 0018. Their fixes refine those decisions and do not supersede them.
- Each fix needs a regression test that proves the failure mode in its row. For example, for B1 the test shows a fourth task does not start while three tasks are in `review`.
- E1, E7 and E8 change domain behavior (worktree lifecycle, session lifecycle and plan revision). Each needs its own ADR before implementation.
