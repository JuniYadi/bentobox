---
adr: ADR-0012
decisions:
  D1:
    title: Inline per-message routing via @harness/model[:effort] or @team:name overrides the session team
    state: accepted
    paths: ["src/features/routing/**", "src-tauri/src/routing/**", "src/features/session/**", "src-tauri/src/settings/**"]
    protected: false
    use_cases: []
  D2:
    title: Effort in an inline route is any value the harness advertises
    state: accepted
    paths: ["src/features/routing/**", "src/features/session/**"]
    protected: false
    use_cases: []
  D3:
    title: An inline route in a chat with a main task spawns a parallel sub-agent seeded with the chat so far
    state: accepted
    paths: ["src/features/session/**", "src/App.tsx", "src/features/agent-detail/**", "src-tauri/src/session/**", "src-tauri/src/runner/**", "src-tauri/src/project/**", "src-tauri/src/lib.rs"]
    protected: false
    use_cases: []
  D4:
    title: A message may contain several inline routes, each spawning its own sub-agent
    state: accepted
    paths: ["src/features/routing/**", "src/features/session/**", "src/App.tsx"]
    protected: false
    use_cases: []
  D5:
    title: Agent status, sub-agent cards and tool activity live in the timeline, at the bottom, not above it
    state: accepted
    paths: ["src/features/session/**"]
    protected: false
    use_cases: []
  D6:
    title: A running main agent shows live progress at the bottom, and tool activity follows the reply
    state: accepted
    paths: ["src/features/session/**"]
    protected: false
    use_cases: []
  D7:
    title: A finished sub-agent hands its result back to the main agent, which orchestrates
    state: accepted
    paths: ["src/features/session/**", "src/App.tsx", "src/features/agent-detail/**", "src-tauri/src/runner/**", "src-tauri/src/session/**"]
    protected: false
    use_cases: []
  D8:
    title: Tool activity is a summary with failures highlighted, and sub-agent navigation is clickable
    state: accepted
    paths: ["src/features/session/**", "src/features/agent-detail/**"]
    protected: false
    use_cases: []
  D9:
    title: A routed message goes to the main agent as a normal message; the main agent starts, watches and steers the sub-agents
    state: accepted
    paths: ["src/features/session/**", "src/features/routing/**", "src/App.tsx", "src-tauri/src/runner/**", "src-tauri/src/session/**", "src-tauri/src/orchestration/**", "src/features/runner/**", "src-tauri/src/lib.rs"]
    protected: false
    use_cases: []
---

# ADR-0012: Inline Harness Routing Syntax

## Context
Users sometimes know which harness should handle a task, for example "this one goes to Codex at high effort". Opening settings or changing the session's team for one message is slow, and it also changes the team for every later message.

## Decision
D1: A message can contain one **Inline Route**:
- `@harness/model[:effort]`, for example `@codex/gpt-6.1:high`
- `@team:name`, for example `@team:cheaper`

Effort is `low`, `medium` or `high`. If effort is omitted, the model's default effort from Settings is used. The route applies to the tasks created from that message only and overrides the session team for them. If the routed harness is unavailable, BentoBox follows a user setting: ask the user (default), or fall back to the session team's chain. The composer autocompletes after `@` using detected harnesses, models and their availability.

D2: **Effort in an inline route is any value the harness advertises.** This supersedes only the sentence in D1, "Effort is `low`, `medium` or `high`." Agents advertise their own effort values (for example `minimal` or `xhigh`), so the parser accepts any `:token` after the model and the composer checks it against the probed catalog for that harness (ADR-0022.D2). An effort the harness does not advertise is an error shown before sending. It is never dropped or mapped to a nearby value. A valid routed effort applies to the tasks created from that message only. The settings key `routing.default_effort` keeps its `low`, `medium`, `high` values.

D3: **An inline route in a chat that already has a main task spawns a sub-agent automatically.** The syntax is unchanged: `@{harness}/{model}[:{effort}]` (effort optional) or `@team:name`; no slash command is added. The session's main agent (the orchestrator) keeps its harness, model, picker selection and running state. The routed message becomes an extra task in the same plan (id prefix `sub-`, pinned to the routed harness, model and effort) that runs in parallel, like a branch off the main branch, and its first prompt includes the previous messages of the chat followed by the new request. The route is validated first (availability, model, effort). Only sub-agents are shown as cards with an "Open agent" action; the main agent's status bar has no such toggle. A routed message in a chat with no main task still becomes the main run, and a message without a route still goes to the main agent. This supersedes the earlier rule that blocked routed messages while a task was active.

D4: **A message may contain any number of inline routes.** This supersedes only D1's "one Inline Route" limit. Each distinct route (`@{harness}/{model}[:{effort}]` or `@team:name`) in the message spawns its own parallel sub-agent as in D3; all sub-agents receive the same request text, which is the message with every route token removed, preceded by the chat history. Identical routes are collapsed into one. Harness and team routes may be mixed. Every route is validated first (availability, model, effort); if any fails, nothing is spawned and the error names that route. In a chat with no main task, the first route becomes the main run and the remaining routes spawn as sub-agents. There is no cap on the number of routes.

D5: **Everything about running agents lives in the chat timeline, with the newest at the bottom; nothing is pinned above the conversation.** (a) Sub-agent cards are placed in the timeline where they were spawned, ordered with the chat messages by when the sub-agent's first event was recorded; a just-spawned sub-agent (no events yet) is shown at the end, below the latest message. (b) The main agent's status row (status, Hand off, Stop) is shown at the end of the timeline, below the latest message or card, instead of above the conversation. (c) Tool activity ("Used N tools") is shown as its own block between the user's message and the agent's reply, not inside the user's message bubble, and updates live while the agent works. A multi-task plan keeps its task cards above the conversation.

D6: **While the main agent is running, the bottom of the timeline shows a live indicator**: a spinner with "Thinking..." or, when a tool is in progress, that tool's name, with Stop beside it. **When the main agent is idle (task status "review" or "completed") no status row is shown**; its raw status text is never displayed. Hand off for the main agent moves to the composer's "..." menu. **The "Used N tools" block is shown after the agent's reply text of its turn**, not before it. This supersedes D5(b) and D5(c) where they conflict.

D7: **The main agent is the orchestrator: when a sub-agent finishes its turn (task reaches "review", or "failed"/"cancelled"), its result is handed back to the main agent, which summarizes the sub-agent's work for the user.** The result is the sub-agent's complete final reply, with no length cap, together with its label, harness, model, outcome and duration. The message to the main agent ends with an instruction to summarize the sub-agent's inspection or work, say what it found or changed, and compare results when several sub-agents ran. It is delivered exactly once per sub-agent turn, as a recorded `subagent_result` event on the main task and as a message queued to the main agent. If the main agent is running, the message is queued behind its current turn; if it is idle, it starts a new turn. If several sub-agents finish together, their results are delivered in one combined message, in the order they finished. The chat timeline shows one result entry per finished sub-agent: label, harness, outcome, duration, a collapsible preview of the reply, and an "Open agent" link. A sub-agent that fails or is cancelled is reported the same way with its error.

D8: **Tool activity is a summary.** The block reads "Ran N tools: bash x30, read x20, grep x14" (counts by tool name, most used first) and highlights the number of failed tools. Expanding it lists each tool as its name, its target and its outcome (ok, failed, running); the list never shows a generic "Tool action". **Sub-agent navigation:** the whole sub-agent card opens the agent when clicked (buttons inside it keep their own action). In the agent view, the breadcrumb segments for project and session are links; the session link returns to the chat.

D9: **A routed message is sent to the main agent like any other message. The main agent, not the UI, starts the sub-agents and supervises them.** This supersedes D3's and D4's "the routed message spawns the sub-agent directly with the request text" and keeps their syntax, validation, duplicate collapsing and "no main task" rules. Reported from use (2026-12-06): the text of `@codex/gpt-6-luna ...` went straight to the sub-agent, so the main agent could not steer it, notice that it was queued or failed to start, or review its work.
- **Delivery.** After validation (D4: availability, model, effort), the message is sent to the main agent as the user's text with the route tokens removed, followed by a short, fixed **routing note** that names each requested target (`harness/model[:effort]` or `team:name`) and says the user asked for it to do the work. If there is no main task, the first route no longer becomes the main run; the main run uses the session's own harness, and every route is a sub-agent target. If the main agent is running, the message queues behind its turn as today.
- **Tools.** The main agent gets a BentoBox **orchestration tool set** for the session: `spawn_subagent(target, request)`, `list_subagents()`, `subagent_status(id)`, `read_subagent(id)` (events and latest reply), `steer_subagent(id, text)`, `stop_subagent(id)`. It is exposed to the agent as an MCP server on a localhost port with a per-session token, passed in ACP `session/new` `mcpServers`. The tools only act on sub-agents of that session, are not file-write or shell tools, and so keep the orchestrator read-only (ADR-0010.D1). `spawn_subagent` takes the same validated target as D4 and creates the same `sub-` task as D3, so cards, the handoff brief (ADR-0049.D2), results (D7) and Stop (ADR-0053.D1) are unchanged.
- **Watching.** D7 delivers a result when a sub-agent finishes. D9 adds delivery of lifecycle events to the main agent as synthetic messages: **started**, **queued for more than 30 s** (with the reason from ADR-0056.D3), **failed to start** (handshake timeout, not runnable, authentication required), **stopped**, and **no output for 120 s**. The main agent can then steer, stop, respawn on another target, or tell the user. These events are recorded as `subagent_event` and shown in the timeline as a one-line status on the sub-agent's card.
- **Fallback.** If the session's main harness does not accept MCP servers, or the orchestration server cannot start, the app falls back to D3/D4 (direct spawn) and shows a one-line notice. This must be checked per harness; see Unverified.
- **No auto-retry loop.** The main agent may respawn at most twice per sub-agent request, and each spawn needs a target the user named or the session team's fallback chain (ADR-0011.D1). It never picks an unnamed harness.

### Unverified for D9

Whether each ACP harness (Claude Code, Codex, OpenCode, pi, Oh My Pi, Antigravity) honors `mcpServers` in `session/new` and shows tool results the model can act on. To be checked with a real run per harness before D9 is accepted; the result goes in this ADR.

## Considered Options
- **Slash commands (`/route codex …`)**: clashes with agent-native slash commands passed through to harnesses.
- **A picker only**: no keyboard flow, and it cannot express a per-message intent.
- **`@` mention grammar (chosen)**: familiar from chat tools, typed inline, and machine-parseable.

## Consequences
- The grammar becomes a user-facing contract. Changing it later breaks saved prompts and habits.
- `@` followed by text that is not a known route stays plain text, so it does not conflict with agent prompts that mention `@file` paths. Only exact `harness/model` or `team:` forms are parsed.
- Tests must cover parsing, fallback for omitted effort, and the unavailable-harness behaviour.
