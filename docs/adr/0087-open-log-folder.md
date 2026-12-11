---
adr: ADR-0087
decisions:
  D1:
    title: Settings shows the diagnostic log path and an Open log folder action
    state: proposed
    paths: ["src/features/settings/**", "src/features/storage/**"]
    protected: false
    use_cases: []
---

# ADR-0087: Open Log Folder

## Context
ADR-0005.D1 writes masked diagnostic logs with `tauri-plugin-log` to the OS log directory: `~/Library/Logs/com.juniyadi.bentobox/bentobox.log` on macOS. When the file reaches 5 MB it rotates, and the newest 5 files are kept.

The app never tells the user where these files are, so a user asked to attach logs to a bug report cannot find them.

## Decision
D1: Settings → Data & Retention (ADR-0086.D4) shows the log folder path, the current log size, and an **Open log folder** button that opens the folder with `tauri-plugin-opener`. If the folder does not exist yet, the button is disabled and says no logs have been written.

## Consequences
- Users can find and attach logs without searching the file system.
- Test: the section shows the resolved log path, and the button state follows whether the folder exists.
