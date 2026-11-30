---
adr: ADR-0035
decisions:
  D1:
    title: Show agent identity, current work and authored plan in one progress panel
    state: accepted
    paths: ["src/features/agent-detail/**", "src/features/session/**", "src-tauri/src/runner/**", "src-tauri/src/db/**", "src/App.tsx"]
    protected: false
    use_cases: [PROG-1, PROG-2, PROG-9]
  D2:
    title: Show grouped tool steps and per-file unified diffs
    state: accepted
    paths: ["src/features/agent-detail/**", "src-tauri/src/runner/**", "src-tauri/src/db/**"]
    protected: false
    use_cases: [PROG-3, PROG-4]
  D3:
    title: Keep task usage and raw event access alongside progress
    state: accepted
    paths: ["src/features/agent-detail/**", "src/features/usage/**", "src-tauri/src/db/**"]
    protected: false
    use_cases: [PROG-5, PROG-6]
  D4:
    title: Confirm agent stop and offer the worktree in the editor
    state: accepted
    paths: ["src/features/agent-detail/**", "src/features/workspace/**", "src/features/runner/**", "src-tauri/src/runner/**", "src-tauri/src/workspace/**", "src/App.tsx"]
    protected: false
    use_cases: [PROG-7, PROG-8]
---

# ADR-0035: Agent Progress Panel

## Context

ADR-0026.D1 and D2 identify U-M3, E3, E4 and U1 and make the [approved frame](../../.design/frames/agent-progress.html) the visual reference. Its behavior is captured in the [exported design spec](../design/agent-progress.md). The current inspector shows little useful progress and its diff and raw logs obscure the agent's work. This builds on ADR-0017.D3's recorded runner events and replaces the three-tab inspector layout of ADR-0016.D4, as called for by ADR-0026; it does not otherwise supersede those decisions.

## Decision

D1: **Show agent identity, current work and authored plan in one progress panel.** PROG-1 shows task identity, status, elapsed time, and the latest in-progress tool call; the sub-agent card opens the panel and summarizes the same information. PROG-2 shows the latest ACP agent-authored plan, its distinct entry states and completed/total count, or a grouped tool-call timeline when no plan is published. PROG-9 requires keyboard access, a usable narrow layout, and reconstruction from persisted events on session reopen; disclosure state need not persist.

D2: **Show grouped tool steps and per-file unified diffs.** PROG-3 expands readable grouped calls with status, duration and optionally full output. PROG-4 aggregates all changed files and shows additions, deletions and an expandable unified diff with both line numbers. Missing data and load errors are not represented as fabricated results.

D3: **Keep task usage and raw event access alongside progress.** PROG-5 shows task-scoped input, output and reported cost without treating unreported amounts as zero. PROG-6 opens the selected task's recorded raw events in a dismissible, keyboard-accessible view.

D4: **Confirm agent stop and offer the worktree in the editor.** PROG-7 requires confirmation before stopping the selected running task, preserves worktree changes, prevents duplicate submissions and surfaces errors. PROG-8 opens that task's worktree in the configured editor when both are available and reports launch failures.

## Open tasks

- PROG-2: Persist and deliver ACP `SessionUpdate::Plan` entries. `src-tauri/src/runner/events.rs` currently drops them through its wildcard match; persist updates so the latest plan can be reconstructed after reopening.
- PROG-3: Record reliable per-tool start and finish times so grouped step durations can be calculated.
- PROG-4: Provide per-file unified diff content and addition/deletion counts; current ACP diff mapping emits only file paths.
- PROG-8: Provide an editor-launch command for the selected task's worktree and a way to determine the configured editor.

## Open questions

None.

## Consequences

Tests must prove that task-specific progress and latest in-progress work update correctly, plans survive reopening and fall back without dividing by zero, and the card does not expose a raw task ID. They must cover grouped call expansion and complete output, all changed files with accurate diff counts and line numbers, task-scoped usage with unreported costs, and raw-log dismissal. They must also prove Stop does not run before confirmation or twice in flight, cancel and Escape do not stop the task, failures are visible, and opening a worktree is disabled without prerequisites. Keyboard focus, narrow layouts, empty/loading/error states and event reloads require coverage. No implementation of these proposed decisions is authorized until accepted.
