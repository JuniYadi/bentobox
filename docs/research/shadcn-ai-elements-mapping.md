# shadcn AI Elements: mapping to the BentoBox UI

Date: 2026-12-06. Source: component lists read from `ui.shadcn.com/docs/components` and `elements.ai-sdk.dev`. Install commands, registry names and sub-component APIs were **not** verified per component; each phase ADR must confirm them before installing.

## Findings

- AI Elements (Vercel) is moving into shadcn/ui. The `elements.ai-sdk.dev` site announced deprecation at the end of November 2026. Use the shadcn registry (`ui.shadcn.com/docs/ai-elements`), not the Vercel one.
- Two groups exist:
  - shadcn base components: Trace, Message, Bubble, Marker, Message Scroller, Attachment, Code Block, Questionnaire.
  - AI Elements: Chain of Thought, Chat, Checkpoint, Confirmation, Context, File Tree, Inline Citation, Message, Model Selector, Plan, Prompt Input, Queue, Reasoning, Sources, Stack Trace, Subagent, Suggestion, Task, Terminal, Test Results, Tool.
- Several elements are typed against AI SDK types (`UIMessage`, `ToolUIPart`, `FileUIPart`). BentoBox uses its own `DbEvent` and `PlanTask`, so each element needs a small adapter.
- Voice, Workflow/Canvas, Web Preview, JSX Preview, Sandbox, Artifact, Persona and Open In Chat do not apply to a desktop agent shell.

## Mapping

| Current UI | File | Replace with | Phase |
|---|---|---|---|
| Tool-call log (`Ran N tools`, `[OK] Bash · ok`) | `src/features/session/ChatView.tsx` | Trace + Tool | 1 |
| Live "Puzzling 1m 23s" line, `RetroSpinner` | `ChatView.tsx` | Shimmer / Reasoning | 1 |
| Plan checklist | `src/features/session/PlanCard.tsx` | Plan + Task | 1 |
| Chat bubbles | `ChatView.tsx` | Message / Bubble | 2 |
| Scroll-to-bottom, "Jump to latest" | `ChatView.tsx` | Message Scroller | 2 |
| Turn dividers, notes | `ChatView.tsx` | Marker | 2 |
| Composer input and attachments | `ChatView.tsx` (`RouteInput`), `session/attachments.ts` | Prompt Input + Attachment | 2 |
| Model and effort picker | `src/features/picker/ComposerPicker.tsx` | Model Selector | 2 |
| Pending task queue | `AgentRail.tsx`, `PlanCard.tsx` | Queue | 3 |
| Sub-agent card | `src/features/agent-detail/SubAgentCard.tsx` | Subagent | 3 |
| Agent run timeline | `agent-detail/timeline.ts`, `AgentDetailView.tsx` | Chain of Thought + Trace | 3 |
| Permission prompts, Stop dialog | `ChatView.tsx`, `StopDialog.tsx` | Confirmation | 3 |
| Questions to the user | `ChatView.tsx` | Questionnaire | 3 |
| Changed files list | `session/ChangedFiles.tsx` | File Tree | 3 |
| Diff view | `workspace/WorktreeDiffView.tsx`, `agent-detail/diff.ts` | Code Block | 3 |
| Token and compaction counts | `ChatView.tsx` | Context | 3 |
| Fork / checkpoint | `AgentRail.tsx` | Checkpoint | 3 |
| Bash and test output | inside tool rows | Terminal, Test Results, Stack Trace | 3 |

Kept as is: `Markdown.tsx` (react-markdown), `PromptEditor.tsx` (CodeMirror, ADR-0054; Prompt Input may only wrap it), `CommandPalette.tsx`, and all settings, teams, GitHub, worktree and sidebar screens (plain shadcn base components, not AI Elements).

## Risks

- Coupling to AI SDK types: one adapter per element.
- `DESIGN.md` rules (no fills behind status text, no brand colors, 28–32px rows, 14/12/11px type scale) mean installed components must be edited after copy-in.
- `ChatView` (about 1,400 test lines) and `PlanCard` (about 600) assert on DOM; phasing keeps each change reviewable.

## Phases

1. ADR-0057: Activity (Trace, Tool, Shimmer, Plan, Task).
2. ADR-0058: Conversation (Message, Message Scroller, Marker, Prompt Input, Attachment, Model Selector).
3. ADR-0059: Agents (Queue, Subagent, Chain of Thought, Confirmation, Questionnaire, Context, Checkpoint, File Tree, Code Block, Terminal, Test Results).
