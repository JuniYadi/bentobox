---
adr: ADR-0083
decisions:
  D1:
    title: Each harness's own concurrency setting is the only bound on live agents; the fixed app-wide cap of three is removed and idle-agent eviction works per harness
    state: accepted
    paths: ["src-tauri/src/runner/**"]
    protected: false
    use_cases: []
    supersedes: ["ADR-0056.D2"]
  D2:
    title: A message waiting for a slot is never silent; the backend records why it waits and the chat shows the message, the harness, its usage and Stop until it starts
    state: accepted
    paths: ["src-tauri/src/runner/**", "src/features/session/**", "src/features/agent-detail/**"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0083: Per-harness concurrency and a queue that is never silent

## Context

Reported from use (2026-12-10): `harness.claude.concurrency` was set to 10. With three Claude sessions working, a fourth new session got no reply at all. The sent message disappeared from the chat and no error or status said why.

Reading the code:

- `schedule` refuses to start any task while the whole app has `MAX_RUNNING` (3) registered agents (ADR-0026.D1 B1, kept by ADR-0056.D2). This check runs before the harness limit, so a harness concurrency above 3 can never be reached. The Settings control (ADR-0030.D3, ADR-0045.D4) suggests otherwise.
- ADR-0056.D2 only evicts agents idle in `review`. When the three agents are all working, the new task stays `queued` with no process.
- The first prompt is written to the event log (`user_message`) only after the harness slot is reserved, so while it waits the chat has no copy of the message. The chat shows a generic "Thinking…" card for a `queued` task. ADR-0056.D3 asks for a reason with counts, but only a fixed sentence exists, and only in the agent view.

## Decision

D1: **The harness limit is the bound.** This supersedes ADR-0056.D2. `schedule` no longer has an app-wide cap: a queued task whose dependencies are complete starts at once and then reserves a slot on its harness. `harness.<id>.concurrency` (default 3 when unset, and 3 for custom harnesses) bounds the live agents of that harness. So the total number of live processes is still bounded, by the sum of the harness limits, which keeps the aim of ADR-0026.D1 B1. A slot is held from reservation until the agent process ends, including while the agent is idle in `review`. When a task cannot reserve a slot because its harness is full and an agent of the **same harness** is idle in `review`, the runner stops the idle agent that has been idle longest, sub-agents first. It uses the same stop path as before: the worktree is kept, a `task_state` event with `reason: "evicted_idle"` is recorded, and the task stays in `review`. The next message to that task starts a new process that resumes from the session transcript (ADR-0049.D1). A waiting task evicts at most one agent at a time and waits for that agent's slot to free before evicting another. Eviction never makes a harness exceed its limit. If no agent of that harness is idle, the task waits.

D2: **Waiting is visible.** When a task cannot reserve its harness slot on the first try, the runner records `task_waiting` with `{"waiting": true, "harness", "running", "limit", "text"}`. `text` is the message being sent, if there is one. When the slot is reserved or the wait ends, the runner records `task_waiting` with `{"waiting": false}`. The chat reads the latest `task_waiting` of the active task. While it is waiting, the chat shows the waiting message as a pending user message, and a status card instead of "Thinking…": "Waiting for <harness>: <running> of <limit> running. It starts when a slot frees." The card also offers Stop and points to the harness concurrency setting. The agent view shows the same reason. A task that is still `queued` and has no `task_waiting` shows "Waiting for earlier tasks to finish." This adds to ADR-0056.D3 and keeps the rest of it: queued tasks can be stopped, a queued-only plan does not block the composer, and each session reads only its own plan.

## Consequences

- Concurrency settings mean what they say: Claude at 10 runs ten Claude agents at once.
- Many harnesses with high limits can now run more processes than before. This is the user's choice, made in Settings.
- Tests must prove the following. Four tasks on a harness with limit 10 all start. A harness at its limit evicts only its own idle agent, never another harness's. A full harness with no idle agent records `task_waiting` with the counts and then `waiting: false` when a slot frees. The chat renders the waiting card and the pending message, not "Thinking…".

## Considered Options

- **Raise `MAX_RUNNING` or expose it as a setting.** Rejected. It adds a second knob that conflicts with the per-harness one, and the default would still silently cap the harness setting.
- **Keep the task in `queued` until a slot is reserved.** Rejected for now. A team task picks its harness step by step, so the harness is not known when the task is scheduled. The recorded `task_waiting` event gives the same visibility without changing the task state machine (ADR-0018.D2).
