---
adr: ADR-0057
decisions:
  D1:
    title: Tool activity renders with shadcn Trace and Tool, shows only the last few actions while running, and collapses to a summary when the turn ends
    state: accepted
    paths: ["src-tauri/src/runner/events.rs", "src/features/session/ChatView.tsx", "src/components/ui/trace.tsx", "src/components/chat/terminal.tsx", "src/features/session/activity/tools.ts", "src/features/session/activity/ToolActivity.tsx", "src/styles/globals.css"]
    protected: false
    use_cases: []
    supersedes: ["ADR-0053.D1"]
  D2:
    title: The live loading line and plan checklist use shadcn Shimmer, Plan and Task with a neutral, status-only color scheme
    state: accepted
    paths: ["src/features/session/ChatView.tsx", "src/features/session/PlanCard.tsx", "src/features/session/activity/TaskStatus.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D3:
    title: Turn activity is one content-width status line that opens into a timeline of described steps
    state: accepted
    paths: ["src-tauri/src/runner/events.rs", "src/features/session/ChatView.tsx", "src/features/session/activity/**"]
    protected: false
    use_cases: [CHAT-12]
    amends: [ADR-0057.D1, ADR-0073.D1]
  D4:
    title: The agent's plan shows in the chat turn as a step timeline
    state: accepted
    paths: ["src/features/session/ChatView.tsx", "src/features/session/activity/**"]
    protected: false
    use_cases: [CHAT-12]
  D5:
    title: The opened step list shows only a few steps until asked for all
    state: accepted
    paths: ["src/features/session/activity/ToolActivity.tsx", "src/features/session/activity/tools.ts"]
    protected: false
    use_cases: [CHAT-12]
    amends: [ADR-0057.D3]
---

# ADR-0057: AI Elements, phase 1: activity

## Context

A long agent turn (for example 38 tool calls) renders one `[OK] Bash · ok` row per call (ADR-0053.D1). The rows push the answer off-screen, say nothing about what ran, and the green `[OK]` prefixes make the success case the loudest thing in the chat. The full mapping and the findings on shadcn's AI components are in `docs/research/shadcn-ai-elements-mapping.md`. `DESIGN.md` says status color appears only as small dots or icons and never as fills.

## Decision

D1: Replace the hand-built tool log with shadcn **Trace** (rows) and **Tool** (per-call detail), installed into `src/components/ui` and adapted to `DbEvent`.
- Running: show the last 4 actions in a fixed-height card, older ones summarized as "N earlier actions", with one status line (`Working · 1m 23s · 38 tools`). Each row has a real label (the command's first line, the file path, or the tool description), not the bare tool name, and is expandable while running to inspect its full command and live output.
- Rows use `status="running"` (shimmer) and `status="error"`; completed rows have no status and render muted. Success has no color.
- Finished: collapse to one `TraceCollapsible` summary (`Ran 38 tools · 1 failed · 182s`). A failed call stays visible (and expandable) in the collapsed state.
- Expanded: show a 4-row preview (failures first) with a "Show all N" / "Show fewer" toggle for the full list in a scroll area capped at about 60vh, each row expandable to its full unwrapped command and truncated output with "show more".
- When the turn ends the chat scrolls to the start of the answer, not the bottom of the log, unless the user scrolled up.
- Every event stays in the data; only rendering is windowed.
- Supersedes ADR-0053.D1's retro activity line (marching stripes, ASCII spinner, `[OK]`/`[!!]` prefixes). ADR-0053's Stop button on the in-progress line is kept. Refines ADR-0034.D3 and ADR-0012.D8.

D2: Replace the live loading line and `PlanCard`'s checklist markup with shadcn **Shimmer**, **Plan** and **Task**.
- Plan step states map to Task: pending, running, done, failed. Only the running step is emphasized; done steps are muted.
- Plan approval behavior (ADR-0028, ADR-0038) does not change; only presentation does.
- Under `prefers-reduced-motion`, shimmer and spinners are replaced by a static ellipsis.

Registry finding (2026-12-06): only the shadcn base components (Trace, Message, Bubble, Marker, Message Scroller, Attachment, Code Block, Questionnaire) are installable, from the `radix-nova` registry (`https://ui.shadcn.com/r/styles/radix-nova/<name>.json`); our `new-york` style does not publish them, so they were copied in with imports rewritten to `@/lib/utils`, `@/components/ui/*` and lucide icons. The AI Elements named here (Tool, Plan, Task, Shimmer, Reasoning and the rest) are documented recipes composed from Trace, Collapsible and Code Block, not registry items. Build them as small local components on top of Trace (`src/features/session/activity/`), following the recipes at `ui.shadcn.com/docs/ai-elements`. Edit copied components to match `DESIGN.md`.

D3: Turn activity takes the width of its content, without boxes (PRD CHAT-12).
- While running there is one line: what is happening now, the elapsed time (`1m 14s`), any failure count and Stop. It is closed by default unless "Show tool activity" is on. It replaces the separate Reasoning block and the 4-row window; thoughts move inside the opened list.
- Finished: `Ran 8 tools · 1 failed · 2m 05s`, without the per-tool breakdown. The finished "Thought for Ns" block stays.
- Opened, every step shows on a timeline with a status dot and its duration, in an area capped at 60vh. This replaces the 3-row preview and "Show all". Failed steps stay visible while closed, also during the run.
- A step is named by the harness's tool description, stored as `description` next to the command. Without one it falls back to the tool name and target. A shell step that ran `gh pr create` links the pull request it printed.

D4: The latest ACP plan of a turn (`plan_update`) shows above its status line as `Steps n/total`: a green check for done, a spinner for running and a dashed circle for not started. No plan, no block.

D5: The opened step list is windowed again, because a turn with many tools fills the screen (seen with 29 tools).
- Running: the last 4 steps, under "N earlier actions".
- Finished: 3 steps, failed ones first, with "Show all N" / "Show fewer". All steps show in order.
- This replaces D3's "every step shows". The status line, dots, durations, height cap and plan block stay.

## Consequences

Long runs take a fixed amount of vertical space and the answer is reachable without scrolling a log. Existing `ChatView` and `PlanCard` DOM tests that assert on `[OK]`, `[>>]` and the old pill text must be rewritten. Tests must prove: at most 4 rows render while running; the collapsed summary shows the failure count; a failed row is visible when collapsed; the expanded list is height-capped; the viewport moves to the answer when the turn ends and does not move if the user scrolled up; reduced motion disables animation.
