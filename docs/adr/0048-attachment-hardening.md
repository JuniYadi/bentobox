---
adr: ADR-0048
decisions:
  D1:
    title: Attachments are validated against an extension allow-list (images, documents, code) and a 10 MB per-file, 10-file cap before they reach the message
    state: accepted
    paths: ["src/features/session/attachments.ts", "src/features/session/ChatView.tsx", "src/features/session/api.ts", "src-tauri/src/attachments/**"]
    protected: false
    use_cases: []
    supersedes: ["ADR-0046.D2"]
  D2:
    title: The composer holds attachments as removable chips and composes their marker lines only when the message is sent
    state: accepted
    paths: ["src/features/session/attachments.ts", "src/features/session/ChatView.tsx"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0048: Attachment hardening and composer chips

## Context

ADR-0046.D2 appended `[attached: <path>]` lines into the prompt as soon as the native picker returned, and relied on the picker's `filters` list to keep files small and textual. A native filter is a convenience, not a rule: a path can still be typed in, a platform may offer "all files", and nothing checked size at all. Writing the markers into the prompt also meant picking a file silently edited the text the user was composing, so an attachment could not be mentioned in a sentence.

## Decision

D1: Every picked path is reviewed before it becomes an attachment. A path is accepted only when its extension is in the allow-list owned by `src/features/session/attachments.ts` (images, documents, plus `ts tsx js jsx mjs cjs json csv`), the backend reports it as a regular file, its size is at most 10 MB, and at most 10 attachments are held at once. Rejected paths never enter the message; each is reported to the user with its file name and the reason. The frontend never stats files itself and the backend never holds the extension list, so the policy lives in one module and filesystem facts come from `attachment_stats`, which only reports `size` and `file`.

D2: The composer holds attachments in application state and renders them as chips showing each file's base name with a remove control. Picking or removing a file never changes the typed text and never sends. The `[attached: <path>]` marker lines are composed only when the message is sent, from the typed text plus the attached paths, so the user can write context around the attachment and the agent still receives readable path references.

## Consequences

- The allow-list and the caps are enforced where they are declared, not by whichever dialog the platform renders.
- A rejected file is always named in the UI; it is never silently dropped.
- Attachment content is still never copied or uploaded: the agent reads the path with its own tools, and a file it cannot read is still only a path reference.
