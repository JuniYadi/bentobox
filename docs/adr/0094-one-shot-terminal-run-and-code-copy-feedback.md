---
adr: ADR-0094
decisions:
  D1:
    title: Support one-shot shell execution in the right-panel terminal without sending output back to the chat session
    state: accepted
    paths: ["src/features/terminal/**", "src/components/layout/RightPanel.tsx", "src/components/markdown/Markdown.tsx", "src/features/session/ChatView.tsx"]
    protected: false
    use_cases: []
  D2:
    title: Show animated Copied confirmation on Markdown code block copy buttons
    state: accepted
    paths: ["src/components/markdown/Markdown.tsx"]
    protected: false
    use_cases: []
---

# ADR-0094: One-Shot Terminal Run and Code Block Copy Feedback

Extends [ADR-0034](./0034-markdown-rendering.md) and [ADR-0074](./0074-right-panel-terminal-and-ssh-tabs.md).

## Context

1. Shell code blocks in chat currently expose only a single **Run** action (`onRunCommand`), which executes the command via `runCommandInSession` using start/end markers, waits for the process to exit, and posts the captured output back into the chat session (`runnerSend`). For interactive commands (such as `ssh-keygen`) or long-running background servers (such as dev servers), users want to launch the command in the right-panel terminal with one click without capturing markers or sending its output back to the chat when it stops.
2. The **Copy** button on Markdown `CodeBlock` components writes to `navigator.clipboard` but provides no visual confirmation or animation when copying succeeds.

## Decision

### D1: One-shot terminal execution (`onRunInTerminal` / `sendToSidebarTerminal`)
- Add `sendCommandToSession` in `src/features/terminal/run.ts`, which awaits `session.ready` and writes the command (prefixed with `cd -- <cwd>` when provided) directly to the PTY without start/end capture markers or exit waiting.
- Add `registerTerminalSendHandler` and `sendToSidebarTerminal` in `src/features/terminal/runner.ts`, wired in `src/components/layout/RightPanel.tsx` to open/reveal the right-panel terminal tab and invoke `sendCommandToSession`.
- Expose an optional `onRunInTerminal` prop on `Markdown` and `CodeBlock` in `src/components/markdown/Markdown.tsx` so runnable shell blocks render a **Run in terminal** button alongside **Run**, showing a brief **Sent** state without posting output back to `ChatView`.

### D2: Animated copy feedback on Markdown `CodeBlock`
- Track a `copied` state (resetting after 2000 ms) in `CodeBlock` (`src/components/markdown/Markdown.tsx`).
- On clipboard write success, swap the icon to `Check` with a short zoom/fade animation (`motion-reduce:animate-none`) and update the label to **Copied**; on failure, continue rendering the `Copy unavailable` alert.

## Consequences
- Users can run interactive or background commands from chat directly in the right-panel terminal without polluting the chat session with terminal logs.
- Existing **Run** behavior (capture and send output back to chat) remains unchanged for workflows where the agent needs command output.
- Copying code blocks provides immediate visual feedback consistent with other copy controls in the app.
