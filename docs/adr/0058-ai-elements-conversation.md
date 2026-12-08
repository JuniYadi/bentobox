---
adr: ADR-0058
decisions:
  D1:
    title: Chat messages, turn dividers and scrolling use shadcn Message, Marker and Message Scroller
    state: accepted
    paths: ["src/features/session/ChatView.tsx", "src/features/session/AnswerAnchor.tsx", "src/components/ui/message.tsx", "src/components/ui/bubble.tsx", "src/components/ui/marker.tsx", "src/components/ui/message-scroller.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: The composer shell, attachments and model picker use shadcn Prompt Input, Attachment and Model Selector around the existing CodeMirror editor and routing logic
    state: accepted
    paths: ["src/features/session/ChatView.tsx", "src/features/picker/ComposerPicker.tsx", "src/features/session/attachments.ts", "src/components/ui/attachment.tsx", "src/components/composer/PromptShell.tsx", "src/components/composer/AttachmentChips.tsx"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0058: AI Elements, phase 2: conversation

## Context

`ChatView.tsx` is about 1,000 lines and hand-builds message bubbles, turn separators, scroll-to-latest and the composer. ADR-0057 introduces Trace and related elements for activity; this phase covers the surrounding conversation. See `docs/research/shadcn-ai-elements-mapping.md`.

## Decision

D1: Render user and assistant messages with **Message** (or **Bubble**), separators and notes between turns with **Marker**, and scroll handling with **Message Scroller**.
- The "Jump to latest" control, the scroll-to-answer rule from ADR-0057.D1 and the "don't auto-scroll when the user scrolled up" rule move into Message Scroller usage; behavior stays the same.
- Scroll-to-answer applies only when the final answer is taller than the viewport. A shorter answer follows the end, because anchoring it to the top leaves a blank spacer below that the reader must scroll past.
- Markdown rendering stays `react-markdown` (`src/components/markdown/Markdown.tsx`).

D2: Wrap the composer with **Prompt Input**, show attachments with **Attachment**, and replace the picker presentation with **Model Selector**.
- The CodeMirror live-preview editor (ADR-0054) stays; Prompt Input only provides the shell, toolbar and submit/stop slot.
- Inline routing (`@harness/model:effort`, ADR-0012), effort flyout and favorites (ADR-0024, ADR-0032) and attachment hardening (ADR-0048) keep their behavior. Only markup changes.

## Consequences

`ChatView.tsx` shrinks and shares components with the rest of the app. DOM-level tests in `ChatView.features*.test.tsx` and `ComposerPicker.behavior.test.tsx` need updating, but their behavioral assertions (routing, effort selection, attachment limits, scroll rules) must still pass unchanged. If an element does not fit the CodeMirror editor or the two-pane picker, keep the current component and record why in this ADR rather than forcing the swap.

Registry finding: only Message, Bubble, Marker, Message Scroller, Attachment, Code Block, Questionnaire and Trace are installable (see ADR-0057). Prompt Input, Model Selector, Subagent, Queue, Chain of Thought, Confirmation, Context, Checkpoint, File Tree, Terminal and Test Results are recipes: build them locally from the installed primitives and existing `src/components/ui` components, and keep any that do not fit as they are.
