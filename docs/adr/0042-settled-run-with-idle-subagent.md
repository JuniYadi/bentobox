---
adr: ADR-0042
decisions:
  D1:
    title: A direct run is settled once its primary task ended and no sub-agent is working; sub-agents idle in review do not lock the composer
    state: accepted
    paths: ["src/features/session/composer.ts", "src-tauri/src/session/**", "src-tauri/src/runner/**"]
    protected: false
    use_cases: []
---

# ADR-0042: Settled run with an idle sub-agent

## Context

Observed: after a main task failed (`interrupted`, ADR-0017.D1 recovery) and a routed sub-agent then finished into `review`, the composer's Send stayed disabled with "Plan in progress (Build). Complete or cancel it before starting a new goal." The plan was `Build`, the main task `failed`, the sub-agent `review`. This happened twice.

Cause: `settledDirectRun` (ADR-0040.D2, `composer.ts`) and `settled_direct_run` (ADR-0010.D1, `session/mod.rs`) required the plan phase to be `Review`, and the phase only reaches `Review` when every task is completed, failed or cancelled. A sub-agent in `review` is idle but not ended, so the plan stayed in `Build` forever, and the only sends allowed were `@route` messages or messages to a live main task.

## Decision

D1: **A direct run is settled when its primary task ended (completed, failed or cancelled) and every sub-agent ended or is idle in `review`.** The plan phase may be `Build` or `Review`. The next message or `/plan` replaces the plan as for any settled run (ADR-0018.D1). When it does, sub-agents left idle in `review` are stopped (`Runner::stop_idle`) so their processes do not outlive the plan. A running sub-agent or a live main task (`running`, `review`) still keeps the plan in progress.

## Consequences

- No new reply path to a finished sub-agent is added; a plain message starts a new run, as after any other settled run.
- `project::remove` still treats a `review` task as active; it is not changed here.
- **Tests must prove:** a failed main task with an idle sub-agent is settled and a fresh proposal succeeds (`failed_main_with_idle_subagent_does_not_lock_the_session`); a running sub-agent or live main task still blocks (`working_subagent_or_live_main_keeps_the_plan_in_progress`, `composer.test.ts`).
