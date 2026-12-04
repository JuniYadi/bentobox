---
adr: ADR-0049
decisions:
  D1:
    title: The session's conversation lives in its event log, and every new primary run is seeded with it, whatever harness runs it
    state: accepted
    paths: ["src-tauri/src/runner/**", "src-tauri/src/session/**", "src/features/session/**", "src/App.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: A sub-agent starts from a generated handoff brief, not the chat transcript, and its chat shows that brief
    state: accepted
    paths: ["src-tauri/src/runner/**", "src-tauri/src/session/**", "src/features/session/**", "src/features/agent-detail/**", "src/App.tsx"]
    protected: false
    use_cases: []
    supersedes: ["ADR-0012.D3", "ADR-0012.D4"]
  D3:
    title: Context compaction stays with the agent; BentoBox advertises ACP compaction, shows context usage and compactions, and offers a compact command only when the agent advertises one
    state: accepted
    paths: ["src-tauri/src/runner/**", "src/features/session/**", "src/features/agent-detail/**", "src/App.tsx"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0049: Session-owned conversation transcript, handoff briefs and context compaction

## Context

ADR-0018.D2 keeps an ACP session alive across turns, so a follow-up stays in context only while that process lives and the primary task is `running` or `review`. Once the task ends (stop, crash, `max_tokens`, refusal, or app restart, where `Runner::recover` marks it `failed`), the next message replaces the plan as a settled run (ADR-0042.D1). That starts a fresh `session/new` whose only prompt is the new message, so the agent loses the whole conversation. The chat view also renders only the current plan's tasks, so earlier turns disappear from the screen.

The conversation is already recorded: every `user_message` and `agent_message` is written to the session's event log in SQLite (ADR-0005.D1). Resuming through ACP (`session/load`) would tie continuity to one harness and to agents that support it, and would break as soon as the user switches harness, model or team.

Sub-agents (ADR-0012.D3) are seeded by the frontend with the current primary task's messages, up to 20,000 characters, followed by the request. Copying the transcript makes a sub-agent pay for the main conversation before it starts, and the more the main session has done, the more a sub-agent costs, even for a narrow question. Claude Code takes the other approach: a sub-agent starts with a clean context and receives only a prompt written for its task, and it returns one final report to the parent. ADR-0012.D7 already covers the return path. The seeded context is also invisible today: the sub-agent's chat shows only the bare request.

A long main session can also fill the model's context window. ACP v1 (`agent-client-protocol-schema` 1.22) defines `usage_update` (`used`, `size`) and the `compaction_update` / `compaction_summary_chunk` notifications. An agent sends the compaction notifications only when the client advertises the `session.compaction` capability. ACP has no client request that makes an agent compact: compaction is the agent's own behaviour, and a manual trigger exists only where the agent advertises a slash command for it in `available_commands_update`. BentoBox records `usage_update` but does not advertise `session.compaction`.

## Decision

D1: **The session, not the ACP session, owns the conversation.** The session transcript is built in the backend from the session's event log: the `user_message` and `agent_message` events of every primary task the session has run, across plan revisions, harnesses and models, in event order, with consecutive `agent_message` chunks of one turn joined. Sub-agent results delivered to the main agent are included as they were delivered. When a compaction summary has been recorded (D3), the transcript is the latest summary followed by the messages after it. The transcript is bounded to the most recent 20,000 characters, dropping the oldest messages first.

When a primary run starts its first turn in a session that already has a transcript, its first prompt is that transcript followed by the new message, marked as the continuation of an earlier conversation that may have been held with a different agent. A run in a session with no transcript, a follow-up on a live ACP session (ADR-0018.D2), and a retry keep their current prompts. No harness-specific resume (`session/load`) is used, so continuity holds when the user switches harness, model or team.

The main chat shows the conversation of earlier primary runs in the session above the current run, read-only, so a replaced plan no longer clears the visible history.

D2: **A sub-agent starts from a handoff brief, as in Claude Code.** The sub-agent never receives the chat transcript. Before its first turn, the runner writes a handoff brief: on the sub-agent's own ACP connection it opens a side session with the cheap model already chosen for title generation (ADR-0018.D5), gives it the session transcript (D1) and the routed request, and asks for a self-contained brief for an agent that has not seen the conversation. The brief has these sections, each omitted when empty: Task (the request restated so it stands alone), Relevant context (only facts from the conversation needed for this task), Decisions and constraints already agreed, Files and locations mentioned, Expected result (what to report back). The brief is capped at 4,000 characters, and the side session is closed afterwards. The sub-agent's first prompt is the brief. The side session's tokens are spent once on the cheap model and never enter the sub-agent's or the main agent's context.

If the brief cannot be produced within 30 seconds, or comes back empty, the runner falls back to the request preceded by the last user and agent message of the main conversation, capped at 4,000 characters, and records an `agent_log` entry saying the brief failed. A request that already stands alone is still sent through the brief so that every sub-agent starts the same way.

The sub-agent's chat keeps the bare request as its user message. Its `handoff` event carries the brief, which the chat renders as a collapsed "Brief from main chat" block that can be expanded to read the brief exactly as sent. Where several routes in one message spawn several sub-agents (ADR-0012.D4), each gets its own brief written for its route's request. This supersedes the sentences in ADR-0012.D3 ("its first prompt includes the previous messages of the chat followed by the new request") and ADR-0012.D4 ("preceded by the chat history") about how the first prompt is built. The rest of both decisions stands.

D3: **Context compaction stays with the agent, and BentoBox makes it visible.** BentoBox does not invent compaction. It does three things:

1. It advertises the `session.compaction` client capability on `initialize`. Each `compaction_update` and `compaction_summary_chunk` is recorded in the event log with its compaction id and status. The chat shows a compaction as one Activity row ("Context compacted", or its failure) that expands to the summary. The latest completed summary feeds the transcript (D1).
2. The latest `usage_update` of the live run is shown as context usage, `used` of `size` tokens, on the agent's status. It is labelled as reported by the agent and is never mixed with account quota (ADR-0002.D1).
3. When the agent advertises a compact command (a command named `compact` in `available_commands_update`), the composer offers it, and choosing it sends `/compact` as a prompt on the live session. When the agent does not advertise one, the composer offers nothing. BentoBox never sends a compact command to an agent that did not advertise it, and never triggers compaction automatically: automatic compaction is left to the agent.

Which harnesses compact automatically, which advertise a `compact` command, and which send `compaction_update` once the capability is advertised are **unverified**. Each is recorded here only after a run against the real adapter (`claude`, `codex`, `opencode`, `omp`, `pi`, `agy`). Until then, a harness that sends none of these simply shows no compaction and no compact action.

## Consequences

- Restarting the app, stopping an agent or switching harness no longer starts the conversation over.
- A sub-agent's starting context is the size of its brief, whatever the size of the main session. Each spawn costs one extra cheap-model turn over the transcript, and up to 30 seconds before the sub-agent starts.
- A brief can leave out something the sub-agent needed. The brief is visible in the sub-agent's chat, and the user can follow up there with what is missing.
- A replayed transcript for a fresh main run costs input tokens once, capped by the 20,000-character bound or replaced by the latest compaction summary. Tool calls, thoughts and file contents are not replayed; the agent re-reads files it needs.
- `buildSubAgentPrompt` in the frontend goes away. Transcript and brief are built in the backend.
- The structured Hand off dialog (ADR-0038.D5) is unchanged and still sends only its envelope.
