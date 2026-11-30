---
adr: ADR-0027
decisions:
  D1:
    title: Render projects and nested sessions in the sidebar tree with native folder adding, session creation, search, and settings navigation
    state: accepted
    paths: ["src/components/layout/ProjectTree.tsx", "src/features/project/**", "src-tauri/src/project/**", "src/features/teams/**", "src/features/settings/**"]
    protected: false
    use_cases: ["TREE-1", "TREE-2", "TREE-3", "TREE-4", "TREE-5"]
  D2:
    title: Support resizable, collapsible three-column layout geometry with proportional window scaling, keyboard toggles, and persisted state
    state: accepted
    paths: ["src/components/layout/geometry.ts", "src/components/layout/keyboard.ts", "src/components/layout/RightPanel.tsx", "src/components/layout/Shell.tsx", "src/features/settings/**", "src-tauri/src/settings/**"]
    protected: false
    use_cases: ["TREE-6", "TREE-7"]
  D3:
    title: Render session chat and agent activity with in-line permission actions, composer routing, picker selection, and worktree isolation toggle
    state: accepted
    paths: ["src/features/session/**", "src-tauri/src/session/**", "src/features/runner/**", "src-tauri/src/runner/**", "src/features/routing/**", "src/features/picker/**", "src/features/agent/**"]
    protected: false
    use_cases: ["TREE-8", "TREE-9", "TREE-10", "TREE-11", "TREE-12", "TREE-13"]
  D4:
    title: Inspect GitHub issues and pull requests in contextual right panel tabs with browser opening and item actions
    state: accepted
    paths: ["src/features/github/**", "src-tauri/src/github/**"]
    protected: false
    use_cases: ["TREE-14", "TREE-15", "TREE-16"]
  D5:
    title: Display live harness readiness, token context usage, account quota, and GitHub CLI identity in the status bar
    state: accepted
    paths: ["src/components/layout/StatusBar.tsx", "src/features/agent/**", "src/features/usage/**", "src/features/github/**", "src-tauri/src/agent/**", "src-tauri/src/usage/**", "src-tauri/src/github/**"]
    protected: false
    use_cases: ["TREE-17"]
---

# ADR-0027: App Shell and Project Tree Behavior Specification

## Context

BentoBox's central desktop interface is specified by the approved design frame `.design/frames/project-tree-shadcn.html` and its exported behavior specification `docs/design/project-tree-shadcn.md`.

This decision builds on:
- ADR-0016.D2: three-column responsive app shell layout (projects tree, chat, contextual right panel, status bar)
- ADR-0019.D1 & D2: native operating system directory chooser for adding projects, and non-git project support
- ADR-0008.D1: local GitHub CLI (`gh`) integration for querying issues, pull requests, browser opening, and status detection
- ADR-0011.D1 & D2: teams fallback chains and subscription-generated teams
- ADR-0012.D1 & D2: inline per-message routing via `@harness/model:effort` and `@team:name`
- ADR-0018.D1 - D5: direct run execution, multi-turn ACP session continuity, chat conversation, and background title generation
- ADR-0021.D1 & D2: harness model catalog probing and per-session model persistence
- ADR-0022.D1 & D2: effort options and inline route resolution
- ADR-0024.D1 & D2: two-pane composer picker popover and favorite presets

The design frame has been upgraded to design-studio 2.0.0 Tailwind utility markup and annotated with discrete behavior feature IDs (`TREE-1` through `TREE-17`). This ADR formalizes the cohesive behavior groups, data contracts, and implementation boundaries.

## Decision

D1: **Sidebar Projects Tree and Navigation** (`TREE-1`, `TREE-2`, `TREE-3`, `TREE-4`, `TREE-5`)
- Browse projects and their nested sessions (`TREE-1`): projects render collapsible rows showing branch and state summaries; sessions show status glyphs (`needs-approval`, `running`, `planning`, `failed`, `done`, `idle`) and selecting a session activates its chat.
- Add project (`TREE-2`): opens the native operating system directory picker (`addProjectFromPicker`); non-git directories register with an explicit warning that worktree isolation is unavailable.
- Create session (`TREE-3`): "New session" under a project initiates a session referencing the parent project ID.
- Search sessions (`TREE-4`): session search filter invoked via the search bar or ⌘K keyboard shortcut.
- Team and settings navigation (`TREE-5`): team rows in the sidebar footer and the Settings button navigate to the Settings view (`settings-teams`), preselecting the appropriate section.

D2: **Resizable, Collapsible Three-Column Shell** (`TREE-6`, `TREE-7`)
- Panel toggling and resizing (`TREE-6`): the left sidebar toggles between 256px and a 52px icon rail via ⌘B or footer button; the right panel toggles via ⌥⌘B or the top-bar button. Draggable dividers resize the sidebar (clamped 200–420px) and the inspector (clamped 280–640px), and double-clicking resets each panel to its default width.
- Responsive geometry and persistence (`TREE-7`): the shell fills 100vw × 100vh without page scroll; panel widths are stored and restored as fractional window proportions (`--fw`); on windows narrower than 1200px, the right panel defaults to collapsed.

D3: **Chat Conversation, Agent Activity, and Composer Routing** (`TREE-8`, `TREE-9`, `TREE-10`, `TREE-11`, `TREE-12`, `TREE-13`)
- Conversation and activity (`TREE-8`): renders the user prompt and assistant stream; agent progress card shows duration, files touched, and an "Open agent" action targeting the agent detail view.
- In-line permission requests (`TREE-9`): file write and command execution requests present View diff, Deny, and Allow buttons that dispatch to `runnerRespondPermission`.
- Message dispatch (`TREE-10`): Send button or Enter in the composer submits the prompt, creating a run or continuing an active turn.
- Team and harness picker (`TREE-11`): composer dropdown configures the active team or single harness for the session.
- Inline routing (`TREE-12`): typing `@` opens autocomplete for `@harness/model:effort` or `@team:name`, updating the inline route chip and overriding session defaults for that turn.
- Worktree isolation switch (`TREE-13`): toggles per-session git worktree isolation, disabled with an explanatory tooltip when the project is not a git repository.

D4: **GitHub Issue and Pull Request Inspector** (`TREE-14`, `TREE-15`, `TREE-16`)
- Tabbed inspector (`TREE-14`): renders compact tabs for active issues and pull requests with primer status indicators, switching between item summaries on selection.
- Open in browser (`TREE-15`): external browser action opens the canonical GitHub URL via `openGitHubUrl`.
- Contextual actions (`TREE-16`): provides item actions including "Use as prompt", "Ready for review", "Resolve with agent", "Remove worktree", "Review with agent", and "Reopen".

D5: **Harness and Account Status Bar** (`TREE-17`)
- Status indicators (`TREE-17`): 28px bottom status bar displays live harness detection status dots, active session token context usage, quota availability, and local `gh` user login. Unavailable states are explicitly labeled rather than hidden.

## Open Tasks

Features with incomplete backend implementations:
1. `TREE-4`: Implement full-text session search and keyboard navigation index (`session_search`).
2. `TREE-9`: Implement inline diff preview modal or popover for pending permission requests before granting file write authorization.
3. `TREE-14`: Extend GitHub CLI queries to fetch full issue/PR markdown descriptions, author metadata, draft flags, mergeability conflict state, and CI check statuses.
4. `TREE-16`: Implement GitHub item mutation actions ("Use as prompt", "Ready for review", "Resolve with agent", "Remove worktree", "Review with agent", "Reopen").

## Open Questions

None. All behaviors and fallbacks are defined by existing accepted ADRs and design frame specifications.

## Consequences

- The application shell visual implementation strictly adheres to the tokens defined in `DESIGN.md` and the canonical utility classes in `local://ds2-brief.md`.
- Behavior specification is completely mapped to testable feature IDs (`TREE-1` through `TREE-17`).
- Tests must prove:
  - Sidebar collapses to 52px rail and expands cleanly via button click and ⌘B shortcut
  - Right panel toggles via ⌥⌘B and button click, and defaults to collapsed below 1200px viewport width
  - Non-git projects disable the worktree switch with explanatory text
  - Composer inline routing parses valid `@harness/model:effort` routes and displays the override chip
  - Session state glyphs match the `sessionGlyph` mapping rules
  - Missing or unauthenticated GitHub CLI state displays actionable guidance
