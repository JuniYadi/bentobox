---
adr: ADR-0028
decisions:
  D1:
    title: Show the live orchestrated plan and phase in chat
    state: accepted
    paths: ["src/features/session/**", "src/components/layout/**"]
    protected: false
    use_cases: [PLAN-1]
  D2:
    title: Revise the plan and assign a harness per task
    state: accepted
    paths: ["src/features/session/**", "src/features/agent/**", "src-tauri/src/session/**"]
    protected: false
    use_cases: [PLAN-2, PLAN-3]
  D3:
    title: Approve the displayed revision before starting its tasks
    state: accepted
    paths: ["src/features/session/**", "src/features/runner/**", "src-tauri/src/session/**", "src-tauri/src/runner/**"]
    protected: false
    use_cases: [PLAN-4]
  D4:
    title: Preserve the surrounding session shell and its accessible controls
    state: accepted
    paths: ["src/components/layout/**", "src/features/session/**", "src/features/picker/**", "src/features/github/**", "src-tauri/src/settings/**"]
    protected: false
    use_cases: [PLAN-5, PLAN-6, PLAN-7, PLAN-8, PLAN-9]
---

# ADR-0028: Plan Approval Card

## Context

The approved [plan approval frame](../../.design/frames/project-tree-plan-approve.html) and its [exported behavior spec](../design/project-tree-plan-approve.md) show a multi-task plan in chat. This decision records its behavior without superseding ADR-0010.D1's orchestrator and approval boundary, ADR-0016.D3's plan card, or ADR-0018.D1's direct one-task composer flow. The surrounding shell and composer picker also follow ADR-0016.D2 and ADR-0024.D1.

## Decision

D1: **Show the live orchestrated plan and phase in chat.** PLAN-1 renders the current plan revision, read-only orchestrator badge, numbered tasks, assignments, worktree information, files, dependencies, and estimated tokens. Unknown estimates remain unknown, not zero. The stepper reflects the actual phase; absent and loading plans must not invent one. Single-task direct runs do not acquire this approval gate.

D2: **Revise the plan and assign a harness per task.** PLAN-2 changes only the selected task's assignment through a new plan revision, using detected harnesses and advertised models. PLAN-3 offers edit, revise and a composer revision request. Until the orchestrator can process revision requests, these controls must explain their unavailability and retain entered text. A failed change leaves the previous plan visible.

D3: **Approve the displayed revision before starting its tasks.** PLAN-4 sends the displayed revision to `session_approve_plan`, then starts eligible work through `runner_start`. Reject stale revisions and display errors rather than starting a different plan. The accepted optional small-plan auto-approval policy remains intact; otherwise no sub-agent starts before approval. Dependency ordering and worktree isolation remain enforced by the backend.

D4: **Preserve the surrounding session shell and its accessible controls.** PLAN-5 keeps the composer harness distinct from task assignments. PLAN-6 navigates the real project tree and settings. PLAN-7 toggles the persisted sidebar with its control or ⌘B / Ctrl+B. PLAN-8 displays real GitHub data and only supported actions. PLAN-9 keeps controls keyboard accessible, dismisses pickers with Escape, and follows the accepted responsive shell rules, including default inspector collapse below 1200px.

## Open tasks

- PLAN-2: implement the task-assignment picker and connect it to detected harnesses and `session_revise_plan`.
- PLAN-3: implement orchestrator execution and the revision-request flow; keep revision controls disabled with a reason until it exists.

## Open questions

- How should a task assignment reconcile a team fallback chain with an explicitly chosen harness and model?

## Consequences

Tests must prove that unknown estimates remain unknown; task numbers and dependencies match the plan; changing one assignment preserves the others and yields a revised plan; unavailable revision controls explain why and retain input; approval submits the displayed revision and stale approval starts nothing; direct one-task sends remain direct; the sidebar state persists; and keyboard and responsive shell behavior retain usable focus and no page-level overflow. GitHub errors and unavailable actions must not be presented as successful operations.
