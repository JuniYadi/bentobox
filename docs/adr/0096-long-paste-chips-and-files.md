---
adr: ADR-0096
decisions:
  D1:
    title: A paste over 30 lines or 2,000 characters becomes a composer chip and is still sent inline
    state: accepted
    paths: ["src/features/session/**", "src/components/composer/**"]
    protected: false
    use_cases: [CHAT-11]
    amends: [ADR-0048.D2]
  D2:
    title: A paste over 20,000 characters is saved to a file and sent as a path reference with a short head and tail excerpt
    state: accepted
    paths: ["src/features/session/**", "src-tauri/src/attachments/**"]
    protected: false
    use_cases: [CHAT-11]
    amends: [ADR-0048.D1]
  D3:
    title: Every paste chip opens a text preview, in the composer and in the sent message
    state: accepted
    paths: ["src/features/session/**", "src/components/composer/**"]
    protected: false
    use_cases: [CHAT-11]
---

# ADR-0096: Long pastes as chips and files

## Context

A long paste fills the composer and the sent bubble. Line count alone is a poor measure: one line of minified JSON can outweigh hundreds of log lines. Sending a path instead of text saves context, but the agent then has to read the file and may read only part of it. See PRD use case CHAT-11.

## Decision

D1: A plain-text paste with more than 30 lines or more than 2,000 characters becomes a chip instead of editor text. The chip shows line and character counts and that it is sent inline. At send time the full text follows the typed text, between delimiters carrying a random id so pasted content cannot close its own block. The chip can be removed, or turned back into editable editor text. Smaller pastes behave as today.

D2: A paste with more than 20,000 characters, whatever its line count, is written to a `.txt` file in the app data directory. The message carries the `[attached: <path>]` line plus the first and last 500 characters, cut by characters so a single long line is not repeated whole. The chip says it is sent as a file. ADR-0048.D1's 10 MB and 10-attachment caps apply. If the file cannot be written, the paste stays an inline chip and the failure is shown.

D3: Clicking a paste chip opens a modal with the text in monospace, scrollable, with line and character counts, a copy action and, for files, the path. It works in the composer and on the sent message, like the image preview. It is read-only. A file that can no longer be read shows the reason.

## Consequences

- The composer and transcript stay readable, and most pastes reach the model without a tool call.
- The thresholds are starting values; changing them needs an amendment.
- Inline pastes still occupy context in later turns.
- Saved paste files accumulate; cleaning them up is not decided here. An agent sandboxed to the workspace may be unable to read them.
- Tests must prove both boundaries, the single-long-line excerpt, delimiter safety, the write-failure fallback and preview after sending.
