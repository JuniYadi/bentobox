---
adr: ADR-0091
decisions:
  D1:
    title: Move ScrollRail to the left edge and reserve content clearance so ticks never overlap message text or the right scrollbar
    state: accepted
    paths: ["src/components/ui/scroll-rail.tsx", "src/features/session/ChatView.tsx", "src/features/agent-detail/AgentDetailView.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: Thicken active and focused ScrollRail ticks, show user-turn prompt previews on hover/focus, and bound tick density on long conversations
    state: accepted
    paths: ["src/components/ui/scroll-rail.tsx", "src/features/session/ChatView.tsx", "src/features/agent-detail/AgentDetailView.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D3:
    title: Style MessageScrollerButton jump controls with elevated surface theme tokens so floating buttons stay distinct from the chat background
    state: accepted
    paths: ["src/components/ui/message-scroller.tsx", "src/features/session/ChatView.tsx", "src/features/agent-detail/AgentDetailView.tsx"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0091: Left-Edge ScrollRail, Active Tick Emphasis, Turn Previews, and Floating Jump Contrast

Extends [ADR-0070](./0070-chat-long-content-scroll-navigation-and-subagent-card.md) (`D3`).

## Context

Feedback on the scroll navigation introduced in `ADR-0070.D3` identified three usability issues in long conversations:

1. **Right-edge collision and text overlap:** `ScrollRail` is positioned at `absolute right-4` inside `MessageScroller`, placing it next to the right-hand scrollbar and directly over message text on narrower viewports or full-width `AgentDetailView` layouts because no horizontal clearance is reserved.
2. **Low legibility and scalability of ticks:** Every turn renders as an identical 1px `border-t` (`h-2 w-4`) with only a subtle color shift for `currentAnchorId`. There is no thickness/width emphasis for the active or keyboard-focused tick, no preview of which turn a tick represents, and long conversations render a tall scrollable stack of indistinguishable lines.
3. **Low-contrast floating jump buttons:** `MessageScrollerButton` (`Jump to top` and `Jump to latest`) uses `bg-background` (`#09090b`) and `border-border` (`#27272a`)—the same color as the chat viewport—causing the floating pills to blend into the background and underlying text.

## Decision

- **D1:** Move `ScrollRail` from the right edge (`right-4`) to the left edge (`left-2.5` / `left-3`) so the right side remains dedicated to the scrollbar. Reserve left clearance on `MessageScrollerContent` when turns are present (and/or hide the rail below narrow breakpoints) in both `ChatView` and `AgentDetailView` so ticks never overlap message text.
- **D2:** Differentiate the active (`aria-current="true"`) and `:focus-visible` tick with greater thickness and width (e.g. a `3px`-tall / `w-5` bar in `bg-foreground` vs a thinner, shorter muted bar for inactive turns) inside an accessible clickable target. Pass optional turn labels/snippets so hovering or focusing a tick shows a concise preview of the user turn's prompt, and bound/sample displayed ticks when turn count exceeds ~20 (preserving the first turn, a window around the active turn, and the last turn) so the rail itself does not require scrolling.
- **D3:** Update `MessageScrollerButton` in `src/components/ui/message-scroller.tsx` to use elevated surface theme tokens (`bg-popover`, `border-input`, `text-foreground`, `shadow-md`, `hover:bg-accent`) instead of `bg-background` and `border-border`, ensuring `Jump to top` and `Jump to latest` remain clearly legible over any scrolling content while staying aligned with `src/styles/tokens.css`.

## Consequences

- **No overlap with text or scrollbar:** Moving `ScrollRail` to the left with reserved clearance keeps the right scrollbar unobstructed and prevents ticks from covering message content.
- **Scannable turn navigation:** Active/focused ticks stand out visually, hover/focus previews tell users what each tick jumps to, and bounded sampling keeps the rail compact on very long sessions.
- **Consistent floating button contrast:** Elevated surface tokens separate floating jump controls from `#09090b` without introducing off-theme colors.
- **Tests must prove:**
  - `ScrollRail` renders on the left edge, thickens/highlights the active turn (`aria-current="true"`), exposes turn preview labels, and bounds rendered ticks on long turn lists while still navigating to turns on click.
  - `MessageScrollerButton` uses elevated surface classes rather than `bg-background` so `Jump to top` and `Jump to latest` remain distinct from the chat background.
