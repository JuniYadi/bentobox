---
adr: ADR-0054
decisions:
  D1:
    title: The composer is one CodeMirror 6 Markdown editor with live preview, replacing the Write and Preview tabs
    state: accepted
    paths: ["src/components/markdown/PromptEditor.tsx", "src/features/session/ChatView.tsx", "src/test-utils/prompt.ts"]
    protected: false
    use_cases: []
---

# ADR-0054: CodeMirror live-preview composer

## Context

ADR-0050.D1 added Write and Preview tabs to the composer. Authors had to switch tabs to see the rendered draft, which broke the flow of typing. A WYSIWYG editor (Tiptap/ProseMirror) would render as you type, but it stores a document tree, so the prompt text could change silently and BentoBox-specific behavior (`@route` completion, Enter to send, attachment chips) would need to be rebuilt as extensions. A prompt for an agent must stay exactly the text the author typed.

## Decision

D1: Replace the Write and Preview tabs and the plain-text input with a single CodeMirror 6 editor (`PromptEditor`) using `@codemirror/lang-markdown`. Headings, bold, italic, inline code and links are styled as you type, and Markdown marks are hidden on every line except the one holding the caret. Fenced code block marks stay visible. The document remains a plain Markdown string, so the `prompt` value and the backend contract do not change. `@route` completion, Enter to send, Shift+Enter for a newline, and IME composition (Enter confirms the candidate, it does not send) keep their existing behavior. Colors use `currentColor` with opacity, not theme variables.

## Consequences

Writing and previewing happen in one place and the sent text is exactly the typed text. The app gains six `@codemirror/*` and `@lezer/highlight` dependencies. Code outside the editor can no longer find the input with `textarea[aria-label="Prompt"]`; focus lookups target the editor instead, and tests read and write the draft through `src/test-utils/prompt.ts`. Block-level rendering (tables, rendered code blocks) is not live; it appears only in sent messages. ADR-0050.D1 is superseded; ADR-0050.D2 is unchanged. Tests must prove that marks are hidden off the caret line, edits are reported once, and the Write/Preview buttons no longer exist.
