---
adr: ADR-0063
decisions:
  D1:
    title: The status bar shows session-scoped usage only and labels it as Session; the per-task breakdown lives only in the agent panel's Task usage section
    state: accepted
    paths: ["src/components/layout/StatusBar.tsx", "src/features/agent-detail/AgentRightPanel.tsx", "src/features/usage/**"]
    protected: false
    use_cases: ["CHAT2-11", "PROG-5"]
    supersedes: ["ADR-0034.D6"]
---

# ADR-0063: Session usage in the status bar, task usage in the panel

## Context

ADR-0034.D6 (CHAT2-11) put session totals and a per-task breakdown in the status bar popover. ADR-0035.D3 (PROG-5) shows task-scoped usage in the agent panel. For a session with one task both show the same numbers (for example `USD 1.72` and "Tokens unavailable" twice), and the popover's "Per-Task Breakdown" repeats the panel. Neither place says which scope it covers. Neither is account quota; that stays separate (ADR-0002.D1, ADR-0051.D1).

## Decision

D1: The status bar usage summary and popover show **session totals** only: tokens, reported costs per currency and the context snapshot, prefixed `Session`. The popover no longer lists a per-task breakdown. Per-task usage is shown only in the agent panel, whose section is headed `Task usage` (ADR-0035.D3 unchanged). Unreported tokens still show `Unavailable` and sub-cent costs still show `<0.01`. This supersedes ADR-0034.D6.

## Consequences

- Each number appears once per scope and the label says which scope.
- Tests prove the status bar has `Session` and no `Per-Task Breakdown`, and the panel section reads `Task usage`.
