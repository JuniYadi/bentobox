---
adr: ADR-0033
decisions:
  D1:
    title: Render harness inventory cards with transport, detection state, and auth status
    state: accepted
    paths: ["src/features/settings/**", "src/features/harness-paths/**", "src/features/auth/**"]
    protected: false
    use_cases: [HARN-1, HARN-7]
  D2:
    title: Validate executable overrides via --version before saving and permit resetting to PATH auto-detection
    state: accepted
    paths: ["src/features/settings/**", "src/features/harness-paths/**", "src-tauri/src/harness_paths/**"]
    protected: false
    use_cases: [HARN-2, HARN-3, HARN-4, HARN-8]
  D3:
    title: Configure and validate adapter launcher overrides under advanced disclosure for wrapped ACP agents
    state: accepted
    paths: ["src/features/settings/**", "src/features/harness-paths/**", "src-tauri/src/harness_paths/**", "src-tauri/src/agent/**"]
    protected: false
    use_cases: [HARN-5]
  D4:
    title: Provide settings pane navigation and return flow to composer session picker
    state: accepted
    paths: ["src/features/settings/**"]
    protected: false
    use_cases: [HARN-6]
---

# ADR-0033: Settings Harnesses Executable and Launcher Overrides

## Context

BentoBox allows users to configure and run multiple agent harnesses (Claude Code, OpenAI Codex, Oh My Pi, OpenCode, and pi). While ADR-0023.D1 imports login-shell `PATH` environments to automatically detect CLI executables, users frequently use alternative runtime installations (such as version manager shims or standalone binaries) or run agents via wrapper launchers like `npx`.

ADR-0025.D1 introduced the foundational backend and schema support for overriding harness paths with mandatory `--version` validation before persisting overrides in SQLite. This ADR records the design-studio 2.0.0 specification and behavior contract for the Settings → Harnesses screen represented in frame `.design/frames/settings-harnesses.html` and its exported behavior specification in `docs/design/settings-harnesses.md`.

This decision builds on:
- **ADR-0016.D5**: Settings as a full-width view persisted in SQLite.
- **ADR-0021.D1**: Dynamic probing and invalidation of model options keyed by binary version.
- **ADR-0024.D1**: Return navigation to the composer picker.
- **ADR-0025.D1**: Core harness executable and adapter launcher path overrides with `--version` validation.

## Decision

### D1: Render harness inventory cards with transport, detection state, and auth status
- The Settings → Harnesses view always lists every registered adapter in the system, even when not present on the system `PATH`.
- Each card presents the harness monogram, display name, transport protocol badge (`ACP` or `Native process`), and detection status dot (`ok` for detected and runnable, `warn` for detected but non-runnable, `bad` for not found).
- Card footers display provenance (e.g. `v2.1.4 · found on login-shell PATH` or `Nothing named “opencode” on the login-shell PATH`) and agent CLI authentication status probed asynchronously via `getAuthStatus`.
- Cites feature ids: `HARN-1`, `HARN-7`.

### D2: Validate executable overrides via `--version` before saving and permit resetting to PATH auto-detection
- Users can manually enter a path or choose a file via the native file browser dialog (`open`).
- When a path is committed, BentoBox executes `<path> --version` with a probe deadline. The override is written to the SQLite `harness_paths` table only if validation exits 0.
- If validation fails, an inline error is displayed, the input border is styled with `border-danger`, and the existing configuration is preserved without storing bad paths.
- Successful overrides update the path badge to `Custom` and emit a change event that invalidates cached model and effort options for that harness in the composer picker.
- Clicking `Reset` removes the database override row, restoring auto-detection from the login-shell `PATH` and setting the badge back to `Auto`.
- Cites feature ids: `HARN-2`, `HARN-3`, `HARN-4`, `HARN-8`.

### D3: Configure and validate adapter launcher overrides under advanced disclosure for wrapped ACP agents
- For agents requiring an external runner script (such as Claude Code and OpenAI Codex running through ACP adapters via `npx`), an collapsible `Advanced · adapter launcher` disclosure is provided.
- Launcher inputs allow custom binary paths, validated against `--version` identical to executable paths.
- The launcher binary executes the agent session while the primary executable binary is preserved for version probe and capability verification.
- Cites feature id: `HARN-5`.

### D4: Provide settings pane navigation and return flow to composer session picker
- Provides top-bar and tabbed navigation between settings sections (Harnesses, Teams, Updates, GitHub).
- The `Back to session` header button and composer picker inline link return focus directly to the composer and session views.
- Cites feature id: `HARN-6`.

## Open tasks

None. All backend commands (`harness_settings_list`, `harness_path_set`, `harness_path_clear`, and `get_auth_status`) are implemented in `src-tauri/src/harness_paths/` and wrapped in `src/features/harness-paths/api.ts`.

## Open questions

None.

## Consequences

- Test suites must prove:
  - Entering an executable path triggers `--version` verification and only stores validated binaries.
  - Resetting a custom override restores PATH auto-detection without restarting the desktop application.
  - Changing an executable path triggers composer model catalog invalidation.
  - Launcher path configuration correctly overrides the execution command for ACP adapters.
