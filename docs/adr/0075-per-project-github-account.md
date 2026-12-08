---
adr: ADR-0075
decisions:
  D1:
    title: Each project can run GitHub CLI as a chosen logged-in account via a per-account GH_CONFIG_DIR, with no token in the environment and no global account switch
    state: accepted
    paths: ["src-tauri/src/github/**", "src-tauri/src/agent/**", "src-tauri/src/project/**", "src-tauri/src/runner/**", "src-tauri/src/settings/**", "src-tauri/src/db/**", "src/features/github/**", "src/features/settings/**"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: Settings lists every logged-in gh account and lets the user mark one as the BentoBox default account
    state: accepted
    paths: ["src-tauri/src/github/**", "src-tauri/src/settings/**", "src-tauri/src/db/**", "src/features/settings/**", "src/features/github/**"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0075: Per-project GitHub account

## Context
`gh` can be logged in to several accounts (for example personal and work). Some projects must run as one, some as the other. `gh` has no per-command account flag. `gh auth switch` changes the account globally (it affects concurrent sessions and the user's terminal), and `GH_TOKEN`/`GITHUB_TOKEN` would put a token in process environments where it can leak.

## Decision
D1: A project may store a `github_account`. The account is resolved as project account, then the BentoBox default (D2), then the `gh` active account. BentoBox runs its own `gh` calls and spawns harness sessions with `GH_CONFIG_DIR` pointing to a BentoBox-managed folder for that account, plus `BENTOBOX_GH_ACCOUNT=<login>` so the harness knows which account it runs as. The folder holds copies of the user's `hosts.yml` (only `user:` set to the account) and `config.yml`, refreshed from the real `gh` config at each session start. Tokens stay in the OS keyring: no `GH_TOKEN`, no `GITHUB_TOKEN`, no `gh auth switch`. If `hosts.yml` contains an inline token (`oauth_token`), BentoBox does not copy it, shows a warning and falls back to the `gh` active account.

D2: Settings → GitHub lists every logged-in account with a "Set as default" button. The default is stored as the BentoBox setting `github.default_account`. If the saved account is no longer logged in, the UI warns and resolution falls back to the `gh` active account.

## Consequences
- Two projects on different accounts can run at the same time without interfering.
- SSH push identity is out of scope; it is not controlled by the `gh` account.
- Tests must prove: resolution order; generated `hosts.yml` has only `user:` changed; no token appears in generated files or the spawn environment; inline-token `hosts.yml` falls back with a warning.
