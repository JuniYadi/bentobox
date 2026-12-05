---
adr: ADR-0050
decisions:
  D1:
    title: Preview the composer's Markdown with the chat renderer
    state: superseded
    superseded_by: ADR-0054.D1
    paths: ["src/features/session/ChatView.tsx", "src/components/markdown/**"]
    protected: false
    use_cases: []
  D2:
    title: Use highlight.js default colors for diff additions and deletions
    state: accepted
    paths: ["src/styles/globals.css"]
    protected: false
    use_cases: []
---

# ADR-0050: Markdown composer preview and diff highlighting

## Context

Chat messages already render Markdown, but authors cannot see the rendered result before sending. Highlight.js recognizes fenced diff blocks, while the existing monochrome styles obscure additions and deletions.

## Decision

D1: Keep the plain-text composer and add Write and Preview controls. Preview uses the same Markdown renderer as sent messages, so the draft remains unchanged and rendering follows the same rules. This avoids introducing a separate rich-text format or editor.

D2: Import highlight.js's default stylesheet and allow its addition and deletion colors to apply, without defining custom diff colors. Existing application syntax styles remain in place for other tokens.

## Consequences

Authors can check Markdown before sending while retaining normal text editing and routing. Diff colors follow the installed highlight.js theme; their contrast depends on the application background.
