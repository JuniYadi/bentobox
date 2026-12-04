---
adr: ADR-0044
decisions:
  D1:
    title: A running sub-agent is visible in a lane-fixed agent rail and a composer chip; the timeline keeps the user's prompt and renders each result once
    state: accepted
    paths: ["src/features/session/**", "src/features/agent-detail/timeline.ts", "src-tauri/src/runner/**"]
    protected: false
    use_cases: []
    supersedes: ["ADR-0012.D8"]
---

# ADR-0044: Sub-agent visibility in the chat

Approved by the owner on 2026-12-04 after reviewing `.design/frames/chat-subagent-rail.html` and `.design/proposal-chat-subagent-rail.md` (the CHAT-RAIL proposal, changes C1–C4).

## Context

With one main task and a routed sub-agent, the chat showed the same reply up to three times and lost the prompt:

- `report_subagent_result` (`src-tauri/src/runner/mod.rs`) records the sub-agent's full reply as a `user_message` on the main task, so it rendered as the *user's* bubble; the same reply also rendered as a `subagent_result` "View reply", and the main agent then summarised it.
- The inline route never records the user's prompt on the main task (`src/App.tsx` spawn path), so the only copy of the text was the sub-agent card's title: sending a routed message made the message disappear into a card.
- The composer only read the single primary task, so nothing showed that a sub-agent was still running.

ADR-0018.D4 already requires those events to collapse under Activity and for the timeline to show user messages and agent text; ADR-0012.D5 requires sub-agent cards to sit at the bottom of the timeline. The code contradicted both.

## Decision

D1: The chat keeps the user's prompt, shows one rendering per result, and surfaces running sub-agents next to the composer.

- **Prompt kept.** A routed prompt renders as the user's message bubble. The spawn is a compact anchor card placed *after* that bubble in the timeline, for single-task and multi-task plans alike; the card never replaces the message.
- **One rendering.** The handback prompt written on the main task for a sub-agent is marked `synthetic` in its event payload and is never rendered. A finished sub-agent renders exactly once, as its collapsed Activity row (`Sub-agent finished · <label> · <duration> · <tools>`), whose disclosure opens the agent detail view. This supersedes ADR-0012.D8's sub-agent cards in the timeline; navigation moves to the Activity row and the rail.
- **Agent rail.** A lane-fixed rail sits beside the chat lane (absolute inside the chat region, 296px wide, 12px inset, reserved space in the chat column), never inside the transcript's scroll container. It lists `Running` (running or queued, with elapsed time and Stop), then `Main`, then a collapsed `Previous`. Selecting a row opens the agent detail view. Below ~1180px it is hidden.
- **Composer chip.** While at least one sub-agent is `running` or `queued`, a chip centred on the composer's top edge shows `N agent(s) running · mm:ss` with a Stop action. It is absolutely positioned so the textarea does not move, and the bottom bar keeps the harness picker, the overflow menu and Send unchanged.

## Consequences

- The transcript is shorter: one row per sub-agent instead of a duplicate reply plus a summary.
- The backend emits one extra payload key (`synthetic`) on internal handback messages; the UI drops those events from both the chat and activity lists.
- The rail duplicates roster state that also exists in agent detail; it shows status only, never message text, so there is no second copy of content.
- A test must prove: a routed prompt yields one user bubble and one anchor card; a finished sub-agent yields one Activity row and no `synthetic` event in the chat; the composer chip appears only while a sub-agent runs and does not change the composer's layout; the rail orders running before previous and hides below its breakpoint.
