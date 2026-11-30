---
adr: ADR-0037
decisions:
  D1:
    title: Provide first-run onboarding with native folder picker and detected harness status
    state: proposed
    paths: ["src/features/project/**", "src/features/agent/**", "src-tauri/src/agent/**", "src-tauri/src/lib.rs", "src/App.tsx"]
    protected: false
    use_cases: [ONB-1, ONB-2]
  D2:
    title: Require explicit confirmation before destructive team deletion and agent execution cancellation
    state: proposed
    paths: ["src/features/teams/**", "src/features/runner/**", "src-tauri/src/teams/**", "src-tauri/src/runner/**", "src/App.tsx"]
    protected: false
    use_cases: [ONB-3, ONB-4]
  D3:
    title: Render neutral skeleton layout loaders during project tree, chat, and agent panel initialization
    state: proposed
    paths: ["src/components/ui/skeleton.tsx", "src/features/project/**", "src/features/session/**", "src/features/agent-detail/**", "src/App.tsx"]
    protected: false
    use_cases: [ONB-5]
  D4:
    title: Provide accessible icon controls, global shortcut listeners, and a keyboard shortcuts cheat sheet
    state: proposed
    paths: ["src/components/**", "src/features/favorites/**", "src/features/settings/**", "src/App.tsx"]
    protected: false
    use_cases: [ONB-6, ONB-7, ONB-8, ONB-13]
  D5:
    title: Introduce a universal ⌘K command palette with full-text search across sessions, messages, and projects
    state: proposed
    paths: ["src/features/session/**", "src-tauri/src/session/**", "src-tauri/src/db/**", "src/App.tsx"]
    protected: false
    use_cases: [ONB-9]
  D6:
    title: Dispatch native desktop notifications for permission requests and expose row context action menus
    state: proposed
    paths: ["src-tauri/src/runner/**", "src-tauri/src/session/**", "src/features/runner/**", "src/features/session/**", "src/features/project/**", "src/App.tsx"]
    protected: false
    use_cases: [ONB-10, ONB-11, ONB-12]
---

# ADR-0037: Onboarding and Dialogs Specification

## Context

ADR-0026.D1 and D2 define the interaction polish, bug fixes, and UX backlog items for BentoBox, specifying the [approved frame](../../.design/frames/onboarding-and-dialogs.html) as the visual reference. Its behavior specification is captured in the [exported design spec](../design/onboarding-and-dialogs.md).

Prior to this specification, several critical interaction states were incomplete:
1. First run showed an empty project tree where the "New session" action failed silently without a project (U3).
2. Destructive actions like deleting a team configuration or stopping an active agent acted immediately upon button press without a safety confirmation prompt (U1).
3. Data and session loading rendered raw "Loading…" text strings causing sudden layout shifts once data arrived (U8).
4. Icon-only controls lacked accessible `aria-label` names and hover tooltips for screen readers and keyboard users (U10).
5. Keyboard shortcuts were undocumented in-app and Enter / Shift+Enter key behaviors were inconsistent (U2).
6. Search was restricted to local exact string matches on session titles and project names without full-text search (E2).
7. Runner permission requests scrolled off-screen when the application was in the background, appearing hung without system notification alerts (E6).
8. Project and session rows had no contextual secondary management menus (Rename, Archive, Delete session, Remove project) (E7).

This builds on ADR-0026 (precheck backlog items U1, U2, U3, U8, U10, E2, E6, E7), ADR-0016.D2 (project tree and sidebar navigation), and ADR-0019.D1 (native directory picker integration). It supersedes none of those decisions.

## Decision

D1: **Provide first-run onboarding with native folder picker and detected harness status.** ONB-1 provides an empty-state card when no projects exist, offering an "Add project" button that triggers the native OS directory picker, validates git repository status, and navigates to the project tree upon creation. ONB-2 probes system `PATH` and configured executable overrides on initial startup, displaying status badge chips for detected harnesses (Claude Code, Codex, omp) with direct navigation to Settings if an expected harness is missing.

D2: **Require explicit confirmation before destructive team deletion and agent execution cancellation.** ONB-3 requires confirmation through a modal dialog before deleting any team, clearly stating that configuration is removed while existing sessions are preserved, and preventing double-clicks while the request is in flight. ONB-4 requires confirmation before stopping an active agent, explaining that the current execution halts while completed work remains saved, and sending the cancellation signal to the ACP runner upon confirmation.

D3: **Render neutral skeleton layout loaders during project tree, chat, and agent panel initialization.** ONB-5 replaces raw text loading indicators with layout-accurate, neutral surface-elevated skeleton bars across the project tree, chat stream, and agent panel columns, preserving `aria-busy="true"` semantics and eliminating visual layout shifts.

D4: **Provide accessible icon controls, global shortcut listeners, and a keyboard shortcuts cheat sheet.** ONB-6 equips the sidebar collapse/expand toggle with explicit `aria-label="Expand sidebar ⌘B"` and matching hover tooltips. ONB-7 provides an in-app cheat sheet modal dialog detailing BentoBox keyboard bindings (⌘K, ⌘N, ⌘B, ⌥⌘B, ⌘,, Enter, Shift+Enter, ⌘/). ONB-8 ensures model favorite toggle buttons include the full model name in their accessible labels. ONB-13 provides global window keyboard listeners that route navigation shortcuts while bypassing keystrokes inside text inputs.

D5: **Introduce a universal ⌘K command palette with full-text search across sessions, messages, and projects.** ONB-9 opens a centered command palette modal upon pressing ⌘K or clicking Search in the sidebar header, providing typeahead matching with marked highlights over sessions, message bodies, and projects, navigable via keyboard arrow keys and dismissed with Escape.

D6: **Dispatch native desktop notifications for permission requests and expose row context action menus.** ONB-10 dispatches native OS notifications when an agent requests tool/path permissions while BentoBox is unfocused, offering direct "Allow" and "Open" actions. ONB-11 provides right-click context menus on session rows for Rename, Archive, and Delete actions. ONB-12 provides right-click context menus on project rows to unregister the project from BentoBox without deleting files on disk.

## Open tasks

- ONB-9: Implement full-text search Tauri command in `src-tauri/src/session/` indexing session messages and project names in the SQLite database.
- ONB-10: Integrate desktop notification dispatch in `src-tauri/src/runner/` for pending ACP permission requests when the window is inactive.
- ONB-11: Implement `session_rename`, `session_archive`, and `session_delete` commands in `src-tauri/src/session/` with database migrations.

## Open questions

None.

## Consequences

Tests must prove:
- First-run view displays when the project list is empty and navigates to the project tree once a project is added.
- The folder picker is invoked and canceled pickers leave state intact without throwing unhandled exceptions.
- Detected harnesses render correct checkmark or warning states based on probe results.
- Destructive actions (Delete team, Stop agent) cannot be executed without confirmation, and clicking Cancel or pressing Escape aborts without side effects.
- In-flight confirmation actions disable trigger buttons to prevent duplicate IPC submissions.
- Skeletons render during pending asynchronous loads and unmount once data resolves without layout thrashing.
- Icon-only buttons contain non-empty accessible `aria-label` attributes and keyboard shortcuts sheet opens with ⌘/ and closes with Escape.
- Command palette filters and highlights matches, routes selection to the appropriate session, and dismisses on Escape.
- No implementation of these proposed decisions is authorized until accepted.
