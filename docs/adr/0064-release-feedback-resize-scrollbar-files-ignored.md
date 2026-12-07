---
adr: ADR-0064
decisions:
  D1:
    title: The panel resize handles have a wide hit area and capture the pointer, and native scrollbars are visible on the dark theme
    state: accepted
    paths: ["src/styles/**", "src/components/layout/**"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: The Files tab shows ignored files by default, remembers the Show ignored choice, and shows a spinner while it refreshes
    state: accepted
    paths: ["src/features/files/**"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0064: Release feedback: resize, scrollbar, Files tab

## Context
Feedback on the latest release: the right sidebar could not be resized in practice (4 px handle), the dark theme's native scrollbar was dark on dark so long chats could not be tracked, and the Files tab had Show ignored off, did not remember it, and gave no feedback on refresh.

## Decision
D1: Handles keep a 4 px visible bar but get a wider invisible hit area, `touch-none`, pointer capture and no text selection while dragging. `color-scheme` follows the theme and scrollbars use a muted thumb on a transparent track.

D2: Show ignored defaults to on and persists in `localStorage` (`bentobox:files:showIgnored`). Refresh disables the button and spins the icon for at least 400 ms.
