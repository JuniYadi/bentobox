---
adr: ADR-0059
decisions:
  D1:
    title: Sub-agent cards, the agent rail and the agent timeline use shadcn Subagent, Queue and Chain of Thought
    state: accepted
    paths: ["src/features/agent-detail/SubAgentCard.tsx", "src/features/agent-detail/AgentDetailView.tsx", "src/features/session/AgentRail.tsx", "src/features/session/PlanCard.tsx", "src/components/agents/subagent.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: Confirmations, questions, context usage, checkpoints, changed files, diffs and command output use shadcn Confirmation, Questionnaire, Context, Checkpoint, File Tree, Code Block, Terminal and Test Results
    state: accepted
    paths: ["src/features/agent-detail/StopDialog.tsx", "src/features/session/ChatView.tsx", "src/features/session/ChangedFiles.tsx", "src/features/workspace/WorktreeDiffView.tsx", "src/features/agent-detail/diff.ts", "src/components/agents/confirmation.tsx", "src/components/agents/diff-block.tsx", "src/components/chat/confirmation.tsx", "src/components/chat/context.tsx", "src/components/ui/code-block.tsx", "src/components/ui/questionnaire.tsx", "src/hooks/use-highlighted-code.ts", "src/lib/highlighter.tsx"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0059: AI Elements, phase 3: agents

## Context

After ADR-0057 and ADR-0058, the remaining hand-built agent UI is the sub-agent card, the active-agent rail, the agent detail timeline, the Stop and permission dialogs, the changed-files list, diffs, token counts and raw command output. shadcn has matching elements. See `docs/research/shadcn-ai-elements-mapping.md`.

## Decision

D1: Present agents with **Subagent** (card, replacing `SubAgentCard`), **Queue** (queued tasks in the rail and plan) and **Chain of Thought** with Trace (agent detail timeline).
- Stop, fork, copy-reply and dismiss actions, recent-agent retention (ADR-0053.D2, ADR-0046, ADR-0047) and queued-task Stop and idle eviction (ADR-0056) keep their behavior.

D2: Replace per-feature widgets with:
- **Confirmation** for the Stop dialog and permission prompts, **Questionnaire** for questions the agent asks the user.
- **Context** for token and compaction counts, **Checkpoint** for fork points.
- **File Tree** for `ChangedFiles`, **Code Block** for diffs (keeping the highlighting from ADR-0050), **Terminal** and **Test Results** for command and test output inside Tool rows.

Each element is adopted only if it can be adapted to our event and plan types without changing behavior. Elements that do not fit stay as they are, with the reason recorded here.

## Consequences

Agent UI shares one visual grammar with chat. Tests in `SubAgentCard.behavior.test.tsx`, `AgentDetailView.dom.test.tsx`, `AgentRightPanel.dom.test.tsx` and `PlanCard.behavior.test.tsx` must keep proving the same behaviors (Stop only while running, cancelled is not grey, queued tasks can be stopped, recent agents persist until dismissed) against the new markup.

Registry finding: only Message, Bubble, Marker, Message Scroller, Attachment, Code Block, Questionnaire and Trace are installable (see ADR-0057). Prompt Input, Model Selector, Subagent, Queue, Chain of Thought, Confirmation, Context, Checkpoint, File Tree, Terminal and Test Results are recipes: build them locally from the installed primitives and existing `src/components/ui` components, and keep any that do not fit as they are.

## Implementation status (corrected by ADR-0070.D6, 2026-12-07)

Built: Subagent (header only, no collapsible content; rebuilt by ADR-0070.D4), Confirmation, Code Block for diffs (`diff-block.tsx`), File Tree (Files tab).

Not built, deferred to later ADRs: Queue (the rail and plan list use plain rows), Chain of Thought (the agent timeline is hand-built), Context, Checkpoint, Terminal, Test Results. Questionnaire is installed in `src/components/ui/questionnaire.tsx` but nothing uses it.

Until those exist, this ADR's "code present" status for D1 and D2 only applies to the items listed as built.
