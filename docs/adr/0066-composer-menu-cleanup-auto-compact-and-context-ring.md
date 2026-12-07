---
adr: ADR-0066
decisions:
  D1:
    title: A new session starts with concise replies on
    state: accepted
    paths: ["src-tauri/src/session/**"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: An idle run compacts its context by itself at 85% of the context window, and the manual Compact menu item becomes an Auto-compact switch
    state: accepted
    paths: ["src/features/session/**"]
    protected: false
    use_cases: []
    supersedes: []
  D3:
    title: The branch and the Run in worktree switch sit together under the composer; the top bar keeps one line and the overflow menu drops Run in worktree and the duplicate Attach files
    state: accepted
    paths: ["src/features/session/**", "src/App.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D4:
    title: Context usage is a ring at the left of the composer toolbar that is always visible, with the numbers in its tooltip
    state: accepted
    paths: ["src/components/chat/**", "src/features/session/**"]
    protected: false
    use_cases: []
    supersedes: ["ADR-0059.D2"]
---

# ADR-0066: Composer menu cleanup, auto-compact and the context ring

## Context
The composer `⋯` menu had seven items of three kinds: per-session options (Run in worktree, Concise replies, Team), one-off actions (Hand off, Compact context, Attach files) and a display preference (Show tool activity). Attach files duplicated the paperclip button beside it. On a laptop the top bar wrapped to two lines because it also carried the branch chip. The context meter only appeared during a live run after the agent's first usage report, so it flickered in and out. ADR-0020.D2 made concise replies default off; ADR-0049.D3 offered a manual Compact command and context usage only for live runs; ADR-0040.D2 put Run in worktree in the `⋯` menu.

## Decision
D1: A session created from now on has concise replies on. Existing sessions keep their stored value and the per-session switch stays in the `⋯` menu. This changes the default in ADR-0020.D2 only.

D2: When a run is idle (task status `review`), its agent advertises `compact`, no compaction is in progress, and `used / size` from the latest usage snapshot is at least 0.85, the chat sends the agent's compact command once. It does not repeat for the same task and the same `used` value, so a compaction that changes nothing or fails does not loop. The existing "Context compacted" row still shows each compaction. The manual Compact context item is replaced by an Auto-compact context switch in the `⋯` menu, stored as the setting `chat.auto_compact` (default on) and shown only when the agent advertises `compact`. It never compacts during a running turn.

D3: The line under the composer shows the keyboard hint on the left and, on the right, the current branch (hidden for a session in a worktree) and a Worktree switch that turns Run in worktree on or off for the session. The switch is hidden for a project that is not a Git repository. The top bar shows only `project › session` and its right-side buttons. The `⋯` menu no longer holds Run in worktree or Attach files (the paperclip button remains). It holds Concise replies, Show tool activity, Hand off, Auto-compact context and Team, each only when it applies. This supersedes the menu contents listed in ADR-0040.D2 for those two items.

D4: Context usage is a small ring at the far left of the composer toolbar, before the harness and model picker. It fills with `used / size`, turns the warning colour at 90% or more, and its tooltip reads `Context 12k / 200k (6%)`. It is always rendered: before the agent has reported usage it is an empty ring with the tooltip "Context usage not reported yet", and after a run ends it keeps the last reported value.

## Consequences
New chats are terse by default; users who want long answers switch it off once per session. Long sessions stay under the context limit without the user watching the ring, at the cost of the agent's summary replacing detail, which the Auto-compact switch can turn off. Worktree isolation is visible and one click away. Show tool activity is unchanged here: its long default list can bury a long reply, and the fix (collapse tool calls into one expandable line) is left to a later ADR.

Tests prove the new-session default, the 85% threshold and its guards (idle only, command advertised, not already compacting, once per usage value), the Auto-compact item, the Worktree switch (toggle, hidden for non-Git), the removed menu items, and the always-visible ring with its empty state.
