---
adr: ADR-0056
decisions:
  D1:
    title: A queued task can be stopped, and Stop cancels it
    state: accepted
    paths: ["src-tauri/src/runner/**", "src-tauri/src/session/**", "src/features/agent-detail/**", "src/features/session/**"]
    protected: false
    use_cases: []
  D2:
    title: Idle agents parked in review do not block queued work; the scheduler stops the longest-idle one to free a slot
    state: superseded
    superseded_by: ADR-0083.D1
    paths: ["src-tauri/src/runner/**", "src-tauri/src/session/**"]
    protected: false
    use_cases: []
  D3:
    title: A queued task says why it is waiting, and a stuck queue never blocks a new message or a new session
    state: accepted
    paths: ["src/features/session/**", "src/features/agent-detail/**", "src/components/layout/**", "src/App.tsx"]
    protected: false
    use_cases: []
---

# ADR-0056: Queued tasks, Stop, and idle-agent eviction

## Context

Reported from use (2026-12-06, with screenshots):

- A sub-agent on a harness that did not start stayed **Queued**. Stop was gray in the agent view and the right panel ("Stop is only available while the task is running or in review", ADR-0017.D2), so it could not be cancelled. The backend agreed: `Runner::stop` needs a live process and a queued task has none.
- A new session then did nothing. The composer showed "Plan in progress (Approve). Complete or cancel it before starting a new goal." (`sendState`, ADR-0018.D1), because the queued task kept the plan in progress and could not be cancelled.

Reading the scheduler: `schedule` starts a queued task only while the whole app has fewer than `MAX_RUNNING` (3) live processes. A process stays registered after its turn ends and the task moves to `review` (idle). ADR-0026.D1 (backlog item B1) chose to count every registered process, so three idle agents, for example three finished chats, leave every new task queued with no message. This is the likely cause of both reports, from the code; it has not been reproduced.

## Decision

D1: **A queued task can be stopped.** Stop is enabled for `queued`, `running` and `review`. For a queued task there is no process, so the backend moves it `queued → cancelled` (a transition ADR-0018.D2 already allows), records a `task_state` event, and notifies the UI. Steering stays limited to `running` and `review`. If every non-sub-agent task is cancelled the plan is settled and the next message starts a fresh run (ADR-0042.D1).

D2: **Idle agents do not block queued work.** This supersedes only the fix direction of ADR-0026.D1 B1 ("count every entry in `registry.running`"); the aim of B1, a bounded number of live processes, is kept. `MAX_RUNNING` still bounds live processes. When a queued task cannot start because the bound is reached and at least one registered task is idle (`review`), the scheduler stops the idle agent that has been idle longest, then starts the queued task. A stop for eviction uses the same path as ADR-0042.D1, keeps the worktree (ADR-0035.D4), and records `task_state` with `reason: "evicted_idle"`. The evicted task stays in `review`. The next message to it starts a new process that continues from the session transcript (ADR-0049.D1), the same as after an app restart. If no task is idle, the queued task keeps waiting. The harness's own concurrency setting (`harness.<id>.concurrency`, ADR-0017.D1) is unchanged and is never exceeded by eviction.

D3: **The UI explains a queue and never traps the user.** A queued task shows its reason: "Waiting for a free slot (3 of 3 running)" or "Waiting for <harness> (limit N)". After 30 seconds queued, the card and the agent view say so and offer Stop. A plan whose only unfinished tasks are `queued` does not block the composer; sending a message cancels the queued task and starts the new run, as for a settled run. A draft or newly created session reads only its own plan, so another session's plan state never shows in its composer.

## Consequences

- Stuck work can always be cancelled, and idle sessions cannot starve new ones.
- Evicting an idle agent loses its live ACP session, so its next turn pays a transcript replay. This is accepted: that path already exists and is tested (ADR-0049).
- Tests must prove: stop on a queued task cancels it and emits an event; with three idle agents a new task starts after the oldest idle one is stopped; eviction never exceeds a harness concurrency limit; the evicted task can receive a message and resumes from the transcript; a queued-only plan does not disable the composer; a new session ignores other sessions' plans. The test `review_tasks_count_against_max_running_and_stop_cancels_them` (ADR-0026.D1) changes to the new rule.
- D1 is already implemented in the working tree (queued Stop and one Rust test) so the reviewer can see it; it is the only code change made before this review.

## Considered Options

- **Keep counting idle agents (ADR-0026.D1 as is).** Rejected: it is the cause of the stuck queue.
- **Stop counting idle agents at all.** Rejected: the number of live processes then has no upper bound, which is the problem B1 was raised to fix.
- **Raise or expose `MAX_RUNNING`.** Rejected as the only fix: it moves the limit but a few more idle agents still block the queue.
