---
adr: ADR-0070
decisions:
  D1:
    title: A tagged harness's prompt is shown on its Subagent card, never as a user bubble in the main chat
    state: accepted
    paths: ["src/features/session/ChatView.tsx", "src/features/agent-detail/SubAgentCard.tsx", "src/components/agents/subagent.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: Long user prompts, agent replies and sub-agent briefs collapse behind a Show more control
    state: accepted
    paths: ["src/components/ui/collapsible-content.tsx", "src/features/session/ChatView.tsx", "src/features/agent-detail/AgentDetailView.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D3:
    title: The main chat and the sub-agent view share one scroller with jump to top, jump to bottom, a turn rail and a wider scrollbar
    state: accepted
    paths: ["src/components/ui/message-scroller.tsx", "src/components/ui/scroll-rail.tsx", "src/features/session/ChatView.tsx", "src/features/agent-detail/AgentDetailView.tsx", "src/styles/globals.css"]
    protected: false
    use_cases: []
    supersedes: []
  D4:
    title: Subagent is a collapsible Trace holding the prompt, tool calls and result, with a live status line
    state: accepted
    paths: ["src/components/agents/subagent.tsx", "src/features/agent-detail/SubAgentCard.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D5:
    title: File preview highlights every supported language, tokenizes large files in chunks and reports load failures
    state: accepted
    paths: ["src/lib/highlighter.tsx", "src/hooks/use-highlighted-code.ts", "src/features/files/FilesPanel.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D6:
    title: ADR-0059 status is corrected; Queue, Chain of Thought, Context, Checkpoint, Terminal, Test Results and Questionnaire are deferred, not done
    state: accepted
    paths: ["docs/adr/0059-ai-elements-agents.md"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0070: Long content, scroll navigation and the Subagent card

## Context

Release feedback found four UI problems, and a review of ADR-0057 to 0059 against the shadcn docs found that ADR-0059 over-reports what shipped.

- A prompt sent to a tagged harness appears in the main chat as a user bubble. `ChatView` adds each sub-agent's first `user_message` to the chat timeline (`subPrompts`), and de-duplicates it only against the preceding primary message.
- Long prompts and replies cannot be collapsed. The sub-agent view is a plain `overflow-y-auto` div with no jump controls, and the 10px scrollbar leaves a thumb of about 6px.
- Opening a JSON file in the Files tab shows no colors, although `json` is registered. `useHighlightedCode` swallows load errors, and a 256 KiB file is tokenized in one pass.
- `Subagent` is a bordered box with a header, not the shadcn collapsible Trace. `Queue`, `Chain of Thought`, `Context`, `Checkpoint`, `Terminal`, `Test Results` have no component, and `Questionnaire` is installed but unused, yet ADR-0059 is marked "code and test present".

shadcn's Message Scroller (`@shadcn/react/message-scroller`) is a headless primitive. It provides `Button direction="start" | "end"`, `useMessageScrollerScrollable()` and `useMessageScrollerVisibility()` (`currentAnchorId`, `visibleMessageIds`), and `Item scrollAnchor`. It provides no rail or minimap, and the shadcn Message page does not cover collapsing long content. Those two parts are ours to build.

## Decision

D1: The main chat shows only what the user typed. A sub-agent's first prompt is removed from `chatItems`. Its card shows the prompt in a collapsed "Prompt" section, replacing the "Brief from main chat" `<details>` in the agent view. The card keeps its position in the timeline, anchored to the first event of the task.

D2: A `CollapsibleContent` wrapper limits height to about 25 lines for user prompts and 40 for agent replies and sub-agent briefs, with a fade and a Show more / Show less button. The button appears only when the content overflows. A streaming reply stays expanded until its turn ends. The expanded state is kept per message id. Copy always copies the full text.

D3: The sub-agent view moves onto `MessageScroller`, as the main chat already is. Both views get a `MessageScrollerButton direction="start"` (jump to top) next to the existing jump to latest. A `ScrollRail` along the edge draws one tick per user turn (`scrollAnchor` items), highlights `currentAnchorId` from `useMessageScrollerVisibility`, and scrolls to a turn when its tick is clicked. The scrollbar becomes 14px wide with a larger thumb, reconciling the `scrollbar-width` and `::-webkit-scrollbar` rules in `globals.css`.

D4: `Subagent` is built from `TraceCollapsible`, as in shadcn. The trigger line shows status, title, team, harness and elapsed time. The content shows the prompt (D1), the tool calls so far and the final result. Stop, Hand off and Open agent, and the rules of ADR-0059.D1, keep their behavior.

D5: The file preview passes every extension that Shiki supports and adds `jsonc`, `toml`, `rust` and `go`. The hook reports a language load failure instead of swallowing it, and shows plain text with a notice. Files above 5,000 lines are tokenized in chunks of 2,000 lines using the grammar state the hook already carries, and above 20,000 lines highlighting is skipped with a note. The root cause of the missing JSON colors must be reproduced and fixed, not only worked around.

D6: ADR-0059.D1 and D2 are annotated to state what exists: Subagent (rebuilt by D4), Confirmation, Code Block (diff), File Tree. Queue, Chain of Thought, Context, Checkpoint, Terminal, Test Results and Questionnaire are marked deferred. The ADR must not claim code that does not exist. Each deferred item gets its own later ADR when it is built.

## Consequences

The main chat reads as a conversation, and sub-agent work lives on its card. Long content is bounded and navigable in both views. Any test that expects the sub-agent prompt in the main chat must be updated (`ChatView.features2.test.tsx`, `SubAgentCard.behavior.test.tsx`). Tests must prove that a tagged prompt is absent from the main chat and present on the card, that content collapses only when it overflows, that jump to top and bottom work in both views, that the rail highlights the visible turn, that a JSON file renders colored tokens, and that a failed language load shows a notice. The scroll rail is our own component; if shadcn adds one later it replaces ours.
