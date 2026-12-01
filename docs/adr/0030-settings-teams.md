---
adr: ADR-0030
decisions:
  D1:
    title: Navigate full-width settings from the workspace shell
    state: accepted
    paths: ["src/features/settings/**", "src/features/project/**", "src/features/workspace/**"]
    protected: false
    use_cases: [TEAMS-1, TEAMS-2, TEAMS-3]
  D2:
    title: Edit and generate role-based fallback teams with explicit preview
    state: accepted
    paths: ["src/features/settings/**", "src/features/teams/**", "src-tauri/src/teams/**", "src-tauri/src/runner/**"]
    protected: false
    use_cases: [TEAMS-4, TEAMS-5]
  D3:
    title: Configure general preferences and detected harnesses
    state: accepted
    paths: ["src/features/settings/**", "src/features/harness-paths/**", "src-tauri/src/settings/**", "src-tauri/src/agent/**"]
    protected: false
    use_cases: [TEAMS-6, TEAMS-7]
  D4:
    title: Configure routing, GitHub, worktrees and keyboard bindings
    state: accepted
    paths: ["src/features/settings/**", "src/features/teams/**", "src/features/github/**", "src/features/workspace/**", "src-tauri/src/settings/**", "src-tauri/src/workspace/**", "src-tauri/Cargo.toml"]
    protected: false
    use_cases: [TEAMS-8, TEAMS-9, TEAMS-10, TEAMS-11]
---

# ADR-0030: Settings Teams and Preferences

## Context

The approved [settings teams frame](../../.design/frames/settings-teams.html) and its [exported behavior spec](../design/settings-teams.md) describe full-width settings and ordered team fallback chains. This proposal builds on ADR-0011.D1, ADR-0011.D2 and ADR-0016.D5; it does not supersede them.

## Decision

D1: **Navigate full-width settings from the workspace shell** (TEAMS-1, TEAMS-2, TEAMS-3). Preserve workspace navigation and sidebar collapse, make the settings section addressable by fragment, and return to the previous session when settings closes.

D2: **Edit and generate role-based fallback teams with explicit preview** (TEAMS-4, TEAMS-5). Expose role defaults and ordered harness/model chains, advancing when a step is unavailable. Generation previews additions, changes and warnings; only Apply writes the generated teams. Validate names, steps and maximum depth and keep failed edits recoverable.

D3: **Configure general preferences and detected harnesses** (TEAMS-6, TEAMS-7). Present application preferences and harness detection, authentication, model and concurrency controls. Harnesses own authentication; save only validated settings and show actual probe and save failures.

D4: **Configure routing, GitHub, worktrees and keyboard bindings** (TEAMS-8, TEAMS-9, TEAMS-10, TEAMS-11). Persist supported defaults, validate limits and shortcut conflicts, and expose actionable loading, empty and error states. Never prune an active worktree or claim a failed write succeeded.

## Open tasks

- TEAMS-1 and TEAMS-3: provide persisted sidebar visibility and previous-session navigation state.
- TEAMS-6: provide general preference registry, login integration and update channel settings.
- TEAMS-7: provide harness enablement, per-model effort, concurrency and custom harness configuration.
- TEAMS-8: provide approval settings and default-team settings UI integration beyond existing routing preferences.
- TEAMS-9: provide GitHub settings persistence.
- TEAMS-10: provide worktree preferences and settings-screen inventory and prune integration.
- TEAMS-11: provide keybinding registry, conflict validation and persistence.

## Open questions

- Which OS-reserved key combinations and worktree cleanup confirmations should each supported platform use?

## Consequences

Tests must prove section navigation and return behavior, sidebar keyboard operation, chain order and unavailable-step fallback, preview/discard without writes and explicit apply, validation and error recovery, and persistence across restart. They must also prove unavailable controls are disabled for a stated reason, active worktrees are not pruned, and conflicting shortcuts cannot replace an existing binding.
