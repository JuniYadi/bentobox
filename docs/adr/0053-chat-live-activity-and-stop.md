---
adr: ADR-0053
decisions:
  D1:
    title: Chat shows live agent work as an animated retro activity line and offers a Stop control for the main agent and every running sub-agent
    state: accepted
    paths: ["src/features/session/ChatView.tsx", "src/features/agent-detail/SubAgentCard.tsx", "src/styles/globals.css"]
    protected: false
    use_cases: ["CHAT2-12", "CHAT2-13"]
    supersedes: []
  D2:
    title: Chat shows which files an agent changed, per turn and in the agent rail, and the rail keeps a stopped or finished agent until dismissed
    state: accepted
    paths: ["src/features/session/changes.ts", "src/features/session/ChangedFiles.tsx", "src/features/session/AgentRail.tsx", "src/features/session/ChatView.tsx"]
    protected: false
    use_cases: ["CHAT2-14", "CHAT2-15"]
    supersedes: []
---

# ADR-0053: Live agent activity and stop controls in chat

## Context

Three problems showed up in the main chat:

1. The tool-call summary ("Ran 3 tools: WebFetch x2, Agent x1") is a plain static pill with a bulleted list. While an agent works it does not look alive, so it carries no information.
2. Stopping was hard to find. The main agent could only be stopped from the composer (when it was empty) or a status row that appears only for some plans. A running sub-agent card in the chat had no Stop at all. A cancelled sub-agent was shown with the same grey dot as an idle one.
3. The sidebar could not tell running chats from others. That part is in ADR-0052.D5.

## Decision

D1: While a turn is in progress, the chat activity summary is animated in a deliberately 1990s style, and it carries a Stop button.

Activity line (use case `CHAT2-12`):
- A monospace pill with a green marching-stripe background, an ASCII spinner (`| / - \`, about 8 frames a second) and a blinking `_` cursor after the count.
- Each tool row is prefixed `[>>]` (blinking, amber) while running, `[OK]` (green) when done and `[!!]` (red) when failed. The prefixes are `aria-hidden`; the written status ("running", "ok", "failed") stays in the text, so meaning never relies on color or glyph.
- When the turn ends the pill goes back to the plain, static style. Under `prefers-reduced-motion` nothing animates.
- This refines ADR-0034.D3: the quiet summary stays, but live turns are animated.

Stop (use case `CHAT2-13`):
- The in-progress activity pill has a Stop button for the turn's task. It does not toggle the details open or closed.
- A running sub-agent card in the chat has a Stop button and a pulsing green dot. Both use the same stop path as the main agent (`onStop`, which asks for confirmation).
- A cancelled sub-agent shows an amber dot, not grey. Grey means queued or idle only.

D2: The chat shows what an agent changed and does not go blind when it stops.

Changed files (use case `CHAT2-14`):
- Each turn that produced `file_changed` events ends with a "Changed N files +A −D" block. It lists the files (path, `+additions −deletions`, newest first); each file expands inline to its numbered diff, or "Diff unavailable". No separate panel is opened.
- The active-agent rail card lists the same files for the agent's current turn (up to 5, then "+N more").
- Data comes only from the existing `file_changed` events; no backend change. Edits that emit no such event (for example shell commands) are still not listed. A disk-level fallback is out of scope here.

Recent agents (use case `CHAT2-15`):
- When an agent leaves `running`/`queued` while the chat is open, its rail card stays with a status chip (`DONE`, `STOPPED`, `FAILED`), its elapsed time and its changed files. This refines ADR-0046.D1, which hid such agents.
- A recent card has a dismiss control and is cleared when the agent starts again or a new turn begins. Recent cards have no Stop button.

## Consequences

Users can see that an agent is working, stop it from the place where they are looking, and see what it changed once it finishes. Tests assert that the in-progress pill has an accessible Stop button wired to `onStop`, that the sub-agent card shows Stop only while running, and that the cancelled dot is not grey. The animation is CSS plus one small interval timer that exists only while a turn is running.
