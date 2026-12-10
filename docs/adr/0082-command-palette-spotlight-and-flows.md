---
adr: ADR-0082
decisions:
  D1:
    title: Upgrade CommandPalette into a Spotlight-style two-pane launcher with scoped prefixes, live preview pane, and per-item action menu
    state: accepted
    paths: ["src/features/session/CommandPalette.tsx", "src/features/session/CommandPaletteFlow.test.tsx", "src/App.tsx", "src-tauri/src/session/mod.rs"]
    protected: false
    use_cases: []
  D2:
    title: Add multi-step in-palette flows for Add Project, New Session, and filtered Find Session with session, git, file, and app actions
    state: accepted
    paths: ["src/features/session/CommandPalette.tsx", "src/features/session/CommandPaletteFlow.test.tsx", "src/App.tsx"]
    protected: false
    use_cases: []
  D3:
    title: Adapt all CommandPalette shortcuts and UI hints across platforms using Meta on macOS and Ctrl on Windows/Linux
    state: accepted
    paths: ["src/components/layout/keyboard.ts", "src/features/session/CommandPalette.tsx", "src/components/layout/Shortcuts.behavior.test.tsx"]
    protected: false
    use_cases: []
---

# ADR-0082: Spotlight-Style Command Palette and Multi-Step Flows

## Context

`CommandPalette` (`src/features/session/CommandPalette.tsx`, introduced in ADR-0037.D5) currently provides a basic single-column search dialog over `session_search` results and a flat list of `actions`. While `⌘K` (macOS) / `Ctrl+K` (Windows/Linux) opens search and `⌘N` / `Ctrl+N` triggers a new session, users still have to leave the keyboard or navigate multiple dialogs/menus to:

1. **Add a new project** (browse a local folder, clone from a Git URL, or pick a recent unregistered folder).
2. **Start a new session** with project, agent/model, and optional git worktree selection.
3. **Find and act on sessions** with status awareness (running, needs input, archived) and context preview without opening each session first.

Additionally, keyboard hints and new palette shortcuts (`⌘↵` open in new tab, `⌘P` open file, `⌘K` item action menu) must work consistently on macOS (`⌘` / `Meta`) and Windows/Linux (`Ctrl`).

Design reference: `.design/frames/command-palette.html`.

## Decision

- **D1:** Replace the single-list `CommandPalette` layout with a Spotlight-style two-pane launcher:
  - **Left pane:** Mixed, ranked results across recent/pinned sessions, projects, message matches, and commands, supporting scope prefixes (`>` commands, `@` projects, `#` message content) and an empty-result fallback offering to start a new session using the typed query as the initial prompt.
  - **Right pane:** Live contextual preview for the highlighted item (session status, branch, agent, model, PR link, and last two messages; or project/action details).
  - **Keyboard & action menu:** Full keyboard navigation (`↑`/`↓`, `↵` execute/open, `⌘↵`/`Ctrl+↵` open in new tab, `⌘K`/`Ctrl+K` on a selected item to open its per-item action menu, `⌫` on empty sub-query to step back, `Esc` to close).
- **D2:** Support multi-step in-palette flows and expanded actions:
  - **Add Project flow:** Pick local folder, clone from Git URL, or select from recent unregistered directories.
  - **New Session flow (also directly reachable via `⌘N` / `Ctrl+N`):** Step-by-step selection of project → agent/model → optional worktree toggle → launch.
  - **Find Session flow:** Filter pills (`All`, `Running`, `Needs input`, `Archived`) switchable via `Tab`, plus per-session actions (Fork, Hand off, Switch model, Stop agent, Rename, Archive, Copy link, Open in new tab) alongside file navigation (`⌘P` / `Ctrl+P`), Git actions (Fetch, Pull, Push, Stage all, Create PR), and app actions (Toggle sidebar/panel, Settings, Shortcuts, Usage, Check for updates).
- **D3:** Derive all palette shortcuts and displayed keycap hints from `isMacPlatform()`, `defaultShortcuts(mac)`, and `formatShortcut()` in `src/components/layout/keyboard.ts`, mapping `Meta` (`⌘`) on macOS to `Ctrl` on Windows and Linux.

## Consequences

- **Faster keyboard-only workflow:** Adding projects, launching configured sessions, and triaging active/waiting sessions happen inside one unified launcher without mouse navigation.
- **Cross-platform parity:** Windows and Linux users receive native `Ctrl`-based bindings and hints (`Ctrl+K`, `Ctrl+N`, `Ctrl+Enter`, `Ctrl+P`) automatically without duplicating platform logic in components.
- **Increased palette state complexity:** Multi-step navigation stack (`stack` / `step`) and scoped filtering must reset cleanly on close and handle async `session_search` / git / project calls without stale results.
- **Tests must prove:**
  - Scope prefixes (`>`, `@`, `#`), `Tab` filter switching in Find Session, `⌫` step-back navigation, and per-item action menu (`⌘K` / `Ctrl+K`) update state and invoke the expected actions.
  - Multi-step Add Project and New Session flows complete end-to-end via keyboard and mouse.
  - Platform modifier resolution (`MacIntel` → `⌘`, `Win32` / `Linux x86_64` → `Ctrl`) triggers and renders the correct shortcuts in `CommandPalette`.
