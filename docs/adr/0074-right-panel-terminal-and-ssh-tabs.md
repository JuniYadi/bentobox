---
adr: ADR-0074
decisions:
  D1:
    title: The right panel can open Terminal tabs that run the login shell in the project directory
    state: accepted
    paths: ["src/features/terminal/**", "src-tauri/src/terminal/**", "src/features/right-panel/**"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: An SSH tab connects to a host chosen from ~/.ssh/config (or typed) by running the system ssh in a PTY
    state: accepted
    paths: ["src/features/terminal/**", "src-tauri/src/terminal/**"]
    protected: false
    use_cases: []
    supersedes: []
  D3:
    title: Terminals are app-level and survive project switches; closing the tab, or quitting the app, kills its shell or ssh process
    state: accepted
    paths: ["src/features/terminal/**", "src-tauri/src/terminal/**"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0074: Right-panel Terminal and SSH tabs

## Context
Users want a shell next to the chat without leaving the app, and a way to reach remote servers.

## Decision
D1: xterm.js in a right-panel tab talks to a Rust PTY (`portable-pty`) started in the project directory.
D2: SSH reuses the system `ssh`, so config, keys, agent and known_hosts work unchanged; host names are validated before use.
D3: Closing the tab and app exit kill the child process.

## Consequences
SSH sessions start in the local project directory (the remote directory is the remote's default). Terminal state is not kept across a tab close or project switch.
