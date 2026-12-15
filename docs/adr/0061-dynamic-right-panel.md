---
adr: ADR-0061
decisions:
  D1:
    title: Right-panel tabs come from a registry, and the panel opens on the tab that matches what is happening, without overriding a manual choice
    state: accepted
    paths: ["src/components/layout/RightPanel.tsx", "src/features/right-panel/**"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: Tabs show live signals (changed-file count, a writing indicator, PR check state) and link to each other
    state: accepted
    paths: ["src/features/right-panel/**", "src/features/changes/**", "src/features/files/**", "src/features/github/**", "src/features/session/ChangedFiles.tsx"]
    protected: false
    use_cases: []
    supersedes: []
  D3:
    title: The panel is resizable, expandable to full width, keyboard-addressable, and its tab order, visibility and width persist per project
    state: accepted
    paths: ["src/components/layout/**", "src/features/right-panel/**"]
    protected: false
    use_cases: []
    supersedes: []
  D4:
    title: The floating agent rail never shifts the composer; the composer and the messages stay in one centered column and the rail overlays or collapses when space is short
    state: accepted
    paths: ["src/features/session/ChatView.tsx", "src/features/session/AgentRail.tsx"]
    protected: false
    use_cases: []
    supersedes: ["ADR-0046.D1"]
---

# ADR-0061: Dynamic right panel

## Context

ADR-0060 adds Files and Changes next to GitHub (ADR-0041). Three fixed tabs in `RightPanel.tsx` do not scale to more panels, do not react to what the agent is doing, and give no signal on an inactive tab.

Separately, a layout bug: when the floating agent rail (ADR-0046.D1) is visible and the right sidebar is closed, the composer moves to the right edge and no longer lines up with the messages. Cause: the composer wrapper in `ChatView.tsx` is `mx-auto ... me-[308px]`. `me-[308px]` replaces the right auto margin, so the left auto margin takes all free space and pushes the composer right, while the message column above stays centered. On a wide window the composer sits under the rail's column and looks off-screen; on a narrow window it can be clipped.

## Decision

D1: Tabs are entries in a registry (`id`, `title`, `icon`, `badge`, `render`, `visible(context)`). GitHub, Files and Changes are the first three entries; later panels (Terminal, Usage, Plan) add one entry each.
- Auto-focus: the panel opens on **Changes** while an agent is running or when a turn just ended; on **Files** when the user clicks a file path in chat; on **GitHub** when the user clicks a PR or issue link.
- A manual tab choice wins until the turn ends, so the panel never switches under the pointer. Auto-focus never opens a closed panel; it only changes the tab, and a badge signals news on a closed panel's toggle.

D2: Live signals and links.
- Changes: a count badge, plus a pulsing dot while an agent is writing files. GitHub: a dot for PR check state (pending, failing, passing). Files: no badge. Dots follow `DESIGN.md` (small dot, no fills) and are static under `prefers-reduced-motion`.
- Cross-links: a file in Changes opens in Files and the reverse; the change letter (M, A, ?) also shows in the Files tree; a diff line can insert `@path:line` in the composer; a file in the chat's `ChangedFiles` (ADR-0053.D2) opens in Changes. Changes can filter by "this turn", "by agent" or "all" from the events `ChangedFiles` already tracks.

D3: Layout and persistence.
- Resizable with a remembered width, an expand-to-full-width mode for long diffs, and a split view of tree and diff in that mode.
- Shortcuts: toggle panel, and one per tab (⌘1, ⌘2, ⌘3), registered in the existing shortcut table and shown in tooltips.
- Users can reorder and hide tabs; order, visibility, width and last tab persist per project. GitHub's own sub-tab memory (ADR-0041.D3) is unchanged.

D4: Fix the composer shift and make the rail adaptive.
- The composer wrapper and the message column share one centered column. The rail's reserved space moves to an outer padding (`pe-[308px]` on the outer row, with the `mx-auto max-w` column inside it), never to a margin on the centered element, so both stay aligned.
- When the chat area is narrower than the column plus the rail (about 720 + 308 px of content), the rail overlays the top-right corner instead of reserving space, and the composer takes the full column. It also gets a collapse control that shrinks it to a count chip.
- Opening or closing the right panel recomputes this with no layout jump of the composer.
- Supersedes only the "chat column reserves space for the rail" part of ADR-0046.D1; the rail's content and behavior are unchanged.

## Consequences

New panels become one registry entry, and the panel reflects live agent state. Auto-focus is the main risk (surprising tab changes), so it stays limited to the manual-choice rule above. The D4 fix removes the misaligned composer and the clipped input at narrow widths.

Tests must prove:
- The registry renders tabs in saved order, hides hidden tabs, and falls back to GitHub when a saved tab no longer exists.
- Auto-focus switches to Changes when a turn starts, does not switch after a manual choice in the same turn, and never opens a closed panel.
- Badge counts and the writing dot update from events; PR check dot maps pending, failing and passing; reduced motion disables the pulse.
- Cross-links select the right tab and file; `@path:line` inserts the right reference.
- Width, order and visibility persist per project; ⌘1 to ⌘3 and the toggle work and do not clash with existing shortcuts.
- D4: with the rail visible and the right panel closed, the composer's left and right edges equal the message column's; the same with the right panel open; and at a narrow width the composer is fully inside the viewport and the rail overlays instead of shifting it (DOM geometry test, like `layout-geometry.test.tsx`).

Build order: D4 first (it is a small bug fix and can ship alone), then the registry with ADR-0060's tabs, then D2, then D3.

## Amendments

- 2026-12-12, D3 shortcuts: ⌘1 to ⌘9 stay with the main chat (center) tabs, so right-panel tabs use ⌘⇧1 to ⌘⇧8 (Ctrl+Shift on Windows and Linux), with ⌘⇧9 for the last tab. Decided by the project owner.
