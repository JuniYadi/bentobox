---
adr: ADR-0025
decisions:
  D1:
    title: Let the user override each harness executable and adapter launcher path, validated with --version before saving
    state: accepted
    paths: ["src-tauri/src/agent/**", "src-tauri/src/harness_paths/**", "src-tauri/src/db/**", "src-tauri/src/lib.rs", "src/features/settings/**", "src/features/agent/**", "src/features/harness-paths/**"]
    protected: false
    use_cases: []
---

# ADR-0025: Harness Executable Overrides

## Context

Harness detection (ADR-0001.D1) and the ACP launch spec resolve binaries through the process `PATH`, which ADR-0023 extends with the login shell's `PATH`. Some installs still sit outside that `PATH`: a version manager shim, a binary under `~/.bun/bin` that only an interactive shell exports, or a second build kept for testing. Today the user cannot fix that. Settings → Harnesses only lists harnesses that were already detected, so an undetected harness has no row to edit.

The approved frame is `.design/frames/settings-harnesses.html`.

## Decision

D1: **Let the user override each harness executable and adapter launcher path, validated with `--version` before saving.**

- **Resolution order.** A saved override is used first. Without an override the existing `PATH` lookup runs, so detection stays automatic by default.
- **Two paths.** Every harness has an `executable` path. `claude` and `codex` also have a `launcher` path, which replaces the `npx` lookup, because the adapter launcher is what actually starts those agents and the harness binary is only used for detection and its version. The Settings card shows the launcher under an "Advanced" disclosure.
- **Validation.** Saving runs `<path> --version` with the existing probe deadline. The path is saved only if the process exits successfully. Otherwise the command returns the error and nothing is stored. A launcher is validated the same way.
- **Storage.** Overrides are rows in the `harness_paths` table, keyed by `(harness_id, kind)` with `kind` either `executable` or `launcher`. Migration v9 creates it.
- **Commands.** `harness_settings_list` returns one entry for every adapter in the registry, detected or not, with the effective and auto-detected paths, version, transport, runnable flag, launch note and any override. `harness_path_set(harnessId, kind, path)` validates and saves. `harness_path_clear(harnessId, kind)` removes an override. Both return the updated entry.
- **Where overrides apply.** Detection, `launch_spec`, the auth probe and the model probe all resolve through the same function, so an override cannot apply in one place and not another. The model catalog cache is keyed by harness and binary version (ADR-0021.D1), so a new path invalidates it without extra code.
- **Settings UI.** All five harnesses are always listed. The path field shows an Auto or Custom tag, Browse (native file picker) and Reset. A failed validation shows the error inline and keeps the previous value.
- **Composer.** After an override changes, the detected harness list in the composer refreshes without restarting the app.

This extends ADR-0001.D1 and ADR-0023.D1 and supersedes nothing.

## Considered Options

- **Free-form `PATH` additions.** Rejected: the user thinks in terms of one binary, and a `PATH` list changes detection for every harness at once.
- **Detection-only override for `claude` and `codex`.** Rejected: the launcher would still come from `npx`, so a custom path would change what is shown but not what runs.
- **Save without validation.** Rejected: a typo would show a harness as detected and fail at the first prompt.
- **Store overrides in the `settings` table.** Rejected: that registry holds a fixed set of keys, and overrides are per harness and per kind.

## Consequences

- A user-supplied path is executed. It is run only after the user typed or picked it, with `--version`, and never with shell interpolation.
- An override that later disappears makes the harness undetected until the user resets it; the card shows the error from the failed probe.
- **Tests must prove:**
  - an override wins over `PATH`, and clearing it returns to `PATH` detection
  - a path that fails `--version` is rejected and nothing is stored
  - a path that is not an executable file is rejected
  - the `claude` and `codex` launcher override changes the program in `launch_spec`
  - `harness_settings_list` returns every adapter, including undetected ones
  - overrides persist across reopen, and migration v9 preserves existing rows
  - the model catalog cache key changes when the overridden binary reports a different version
