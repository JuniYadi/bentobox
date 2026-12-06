---
adr: ADR-0055
decisions:
  D1:
    title: Settings → Harnesses compares each installed harness version with the latest published one and shows when an update is available
    state: accepted
    paths: ["src-tauri/src/harness_update/**", "src/features/harness-update/**", "src-tauri/src/agent/**", "src-tauri/src/lib.rs", "src-tauri/src/settings/**", "src/features/settings/**", "src/features/agent/**"]
    protected: false
    use_cases: []
  D2:
    title: Install and Update open the harness's own command in a terminal, chosen by how the harness was installed, and re-detect afterwards
    state: accepted
    paths: ["src-tauri/src/harness_update/**", "src/features/harness-update/**", "src-tauri/src/agent/**", "src-tauri/src/auth/**", "src-tauri/src/lib.rs", "src/features/settings/**", "src/features/agent/**"]
    protected: false
    use_cases: []
  D3:
    title: The update check is the only harness network call, it is opt-in, cached for six hours, and fails silently
    state: accepted
    paths: ["src-tauri/src/harness_update/**", "src/features/harness-update/**", "src-tauri/src/settings/**", "src-tauri/src/agent/**", "src/features/settings/**"]
    protected: false
    use_cases: []
---

# ADR-0055: Harness update check and install

## Context

ADR-0025 lets the user point BentoBox at a harness binary, and detection reads `<binary> --version` (`probe_version`). The result is shown on the card and used as the model-catalog cache key (ADR-0021.D1). Nothing compares it with a newer release, so a stale harness is invisible. Agent CLIs change quickly, and an old one can lack models, effort levels or ACP fixes. The only "Update available" prompt is for BentoBox itself (ADR-0013.D4, D6).

An undetected harness has a row (ADR-0025.D1) but no way to get installed. The user must find the install command outside the app. Login already solves a similar problem by opening the agent's own CLI flow in a terminal (ADR-0004.D1, `auth::open_terminal`).

## Decision

D1: **Show when an update is available.** Each adapter in the registry declares an optional release source: an npm package name or a GitHub `owner/repo`. A `harness_check_updates` command reads the latest version from the npm registry (`/<package>/latest`) or the GitHub releases API, extracts a semver from both the detected `binary_version` text and the latest tag, and returns `{ harness_id, installed, latest, update_available }` per harness. A version that cannot be parsed on either side gives `update_available: false` and shows no badge, never a guess. The card shows `v2.1.334 → v2.1.340` with an **Update** button, and the collapsed row shows a dot. The existing **Re-check** button also forces a fresh lookup.

D2: **Install and Update open a terminal.** Each adapter declares install and update commands per package manager (`npm`, `bun`, `brew`, `native`). The manager is chosen from the resolved executable path: `.nvm`, `node_modules` or `/lib/node_modules` mean npm, `.bun` means bun, `/opt/homebrew` or `/usr/local/Cellar` mean brew, and a vendor self-update command (such as `claude update`) is used where the harness has one. For an undetected harness there is no path, so the card lists the available commands and the user picks one; npm is the default when `npx` is on the login-shell `PATH`. If the manager cannot be determined, the card shows the command with a copy button and does not run anything. The command runs in a terminal through the same helper as login, so the user sees the output and can answer a `sudo` prompt. BentoBox never runs the install silently and never uses elevated rights itself. When the terminal is closed, or the user presses **Re-check**, detection and the update check run again and the card refreshes. The command comes from the registry, never from user or network input, and is passed as arguments, not interpolated into a shell string.

D3: **Opt-in, cached, silent on failure.** A `harness_update_check` setting, default off, in the settings registry turns the lookup on. While it is off no request is made, and cards show the installed version only. Results are cached for six hours per package, keyed by source. The request has a short deadline. Offline, a timeout, a non-200 response or a rate limit (GitHub) leave the card as it was and are not shown as errors. The request sends only the package or repository name and a generic client name, never harness paths, project names, or user details. The check runs when Settings → Harnesses opens, not at app start.

This extends ADR-0025.D1 and ADR-0004.D1 and supersedes nothing. It does not change detection, launch, or the model cache.

### UI sketch

Each harness is a collapsible card. The collapsed row carries the status, so update and login needs are visible without opening anything. Installed and not-installed harnesses are separate groups.

```
┌─ Harnesses ───────────────────────────────────────── [Back to session] ─┐
│ Agent CLIs BentoBox can start. Auth is managed by each agent's own login.│
│ [x] Check for harness updates  (contacts npm / GitHub; off by default)   │
│                                                                          │
│ INSTALLED (3)                                         [↻ Re-check all]   │
│ ┌──────────────────────────────────────────────────────────────────────┐ │
│ │ [Cl] Claude Code  ACP  v2.1.334 → v2.1.340  ● Update   [ON ⏽●] [ ⌄ ]│ │
│ ├──────────────────────────────────────────────────────────────────────┤ │
│ │  Update available: v2.1.340                                          │ │
│ │  [ Update ]                        runs  claude update  in terminal  │ │
│ │                                                                      │ │
│ │  ────────────────────────────────────────────────────────────────    │ │
│ │                                                                      │ │
│ │  Defaults                                                            │ │
│ │  Effort             [ Use agent's default ⌄ ]                        │ │
│ │  Parallel sessions  [ 3 ]                                            │ │
│ │                                                                      │ │
│ │  ────────────────────────────────────────────────────────────────    │ │
│ │                                                                      │ │
│ │  ▸ Installation        /Users/me/.local/bin/claude · Auto            │ │
│ │  ▸ Per-model effort (2 set)                                          │ │
│ │  ▸ Adapter launcher                                                  │ │
│ └──────────────────────────────────────────────────────────────────────┘ │
│ ┌──────────────────────────────────────────────────────────────────────┐ │
│ │ [Cx] OpenAI Codex ACP  v0.172.0  ● Up to date           [ON ⏽●] [ ⌄ ]│ │
│ └──────────────────────────────────────────────────────────────────────┘ │
│ ┌──────────────────────────────────────────────────────────────────────┐ │
│ │ [om] Oh My Pi     ACP  v1.4.0    ◐ Login needed         [ON ⏽●] [ ⌄ ]│ │
│ └──────────────────────────────────────────────────────────────────────┘ │
│                                                                          │
│ NOT INSTALLED (1)                                                        │
│ ┌──────────────────────────────────────────────────────────────────────┐ │
│ │ [Gm] Gemini CLI   ACP  ○ Not found                                   │ │
│ │  Install with  (•) npm   ( ) brew        [ Install ]  [ Set path… ]  │ │
│ │     opens a terminal and runs:  npm i -g @google/gemini-cli   [Copy] │ │
│ └──────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────┘
```

Rules the sketch shows:
- An expanded card keeps the primary action and **Defaults** in view. Executable path (with Browse, Reset and Re-check), per-model effort and the adapter launcher are each one collapsed summary line, and the path is readable on that line. Groups are separated by a divider and padding, and opening one card collapses the others.
- The primary action is Update, Log in… or Install depending on state. With nothing to do, the block is absent.
- The badge is one of **Update** (version change shown), **Up to date**, **Login needed**, or no badge when the update check is off or the version cannot be parsed.
- The command that will run is always shown before the terminal opens. It is never hidden behind the button.
- When the package manager cannot be determined from the path, the card shows the command with **Copy** and no Update or Install button.
- With the toggle off, rows show the installed version only and no update state.
- A disabled harness is dimmed, and its update state still shows.

## Considered Options

- **Install silently in the background.** Rejected: `npm -g` often needs sudo, a wrong package manager can create a second copy that is not on `PATH`, and the user could not see failures. The terminal shows exactly what runs.
- **Always check at app start.** Rejected: it adds network traffic the user did not ask for, and BentoBox has no other harness requests.
- **Bundle and manage the harness binaries ourselves.** Rejected: ADR-0004.D1 leaves each agent in control of its own install and login.
- **Compare version strings as text.** Rejected: `claude --version` prints `2.1.334 (Claude Code)`, and `codex --version` prints `codex-cli 0.172.0`. Parsing to semver is needed.

## Consequences

- The registry gains `release_source`, and per-manager install and update commands, for each adapter. Adapters with no known source show no update state and keep the current card.
- Another `settings` registry key and a Settings toggle are added.
- Package names and install commands can go out of date and must be reviewed when an adapter is added (ADR-0045 is the pattern).
- Custom harnesses (`custom-*`) have no release source and no install command, and are skipped.
- **Tests must prove:**
  - version extraction from `2.1.334 (Claude Code)`, `codex-cli 0.172.0` and a bare `1.4.0`, and that an unparseable string gives no update
  - `update_available` is true only when latest is greater than installed, and false for equal, older, or pre-release versions
  - with `harness_update_check` off, no request is made
  - a second check inside six hours uses the cache, and a failed request leaves the previous result and shows no error
  - the package manager is chosen from `.nvm`, `.bun` and `/opt/homebrew` paths, and an unknown path gives copy-only
  - the install command is taken from the registry and is passed as arguments, and an unknown harness id is rejected
  - the card shows the version change and the Update button only when `update_available`, and an undetected harness shows Install
  - detection runs again after the terminal flow and **Re-check**, and the model cache key follows the new version (ADR-0021.D1)
