---
adr: ADR-0023
decisions:
  D1:
    title: Import the login shell PATH at startup so harnesses installed outside the system PATH are detected when the app is launched from the GUI
    state: accepted
    paths: ["src-tauri/src/shell_env/**", "src-tauri/src/lib.rs"]
    protected: false
    use_cases: []
---

# ADR-0023: Login Shell PATH for GUI Launches

## Context

Harness detection (ADR-0001.D1), auth checks (ADR-0004.D1) and the ACP runner (ADR-0017.D1) all resolve binaries through the process `PATH`. An app opened from Finder, the Dock or a Linux desktop launcher inherits a minimal `PATH` (macOS: `/usr/bin:/bin:/usr/sbin:/sbin`) instead of the one the user's shell builds. Observed on macOS with v0.0.2: launched from `/Applications`, no harness was detected. Launched from a terminal with `/Applications/BentoBox.app/Contents/MacOS/bentobox`, all were. `which claude codex omp` resolved to `~/.local/bin` and `~/.nvm/versions/node/*/bin`, neither of which a GUI launch sees. Claude and Codex launch through `npx` (`launch_spec`), so `npx` must resolve too.

## Decision

D1: **Import the login shell `PATH` at startup so harnesses installed outside the system `PATH` are detected when the app is launched from the GUI.** On Unix, as the first call in `run()` and before the Tauri builder runs, run `$SHELL -ilc` (fallback `/bin/zsh`) to print `$PATH` between fixed markers. Set the process `PATH` to the login directories first, followed by any inherited directory not already listed. Use only the text between the markers, so output an rc file prints is ignored. Read the output only up to the closing marker, not to EOF, so a background process an rc file leaves holding the pipe cannot cost the full timeout. The shell is killed after 5 seconds. On a timeout, a spawn failure or a missing marker, leave `PATH` unchanged. Windows is unchanged, because GUI launches there inherit the user's full `PATH`.

## Considered Options

- **Option B: Hardcode extra search directories** (`~/.local/bin`, `/opt/homebrew/bin`, nvm). Rejected: nvm and other version managers use versioned paths, and the list would drift from what the user's shell resolves.
- **Option C: Resolve each binary with `$SHELL -ilc 'command -v <bin>'`.** Rejected: one shell spawn per lookup on every detection pass, and the runner still needs the `PATH` for child processes such as `npx`.
- **Option D: Let the user configure a `PATH` or binary location in Settings.** Rejected for now: it asks the user to repeat what their shell already knows. It remains an option if the import proves insufficient.

## Consequences

- Detection, auth status and spawned agents see the same `PATH` the user's terminal has. Agent child processes inherit it too.
- Startup runs an interactive login shell once and waits up to 5 seconds. A slow rc file (for example nvm) delays the first window by that time at most. After a timeout the app falls back to the minimal `PATH` and harnesses stay undetected until the next launch.
- Interactive login shells can run rc-file side effects, such as prompts or banners. stdin is `/dev/null` and stderr is discarded. Only the marked segment of stdout is read.
- `std::env::set_var` is unsafe in edition 2024. The call is sound only while no other thread reads or writes the environment. It stays first in `run()`. The only other thread is the short-lived pipe reader, which never touches the environment.
- A shell that is not POSIX-like (for example fish) may not support `-ilc` with `printf` and `$PATH`. It then yields no marker, and `PATH` is left unchanged.
- **Unverified.** Behaviour of the installed bundle launched from the Dock, and rc files that block on input.
- **Tests must prove:**
  - login directories come first, inherited-only directories follow, and duplicates collapse
  - output before or after the markers is ignored
  - a missing marker or an empty PATH produces no change
  - reading stops at the closing marker without waiting for EOF
  - an empty inherited `PATH` adds no empty entry, which Unix reads as the current directory
