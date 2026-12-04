---
adr: ADR-0045
decisions:
  D1:
    title: Register Google Antigravity as a native ACP harness launched with `agy acp`, with an executable-only path override
    state: accepted
    paths: ["src-tauri/src/agent/**", "src-tauri/src/harness_paths/**", "src/features/harness-paths/**", "src/features/project/**"]
    protected: false
    use_cases: ["AGY-1", "AGY-2", "AGY-3", "AGY-4"]
  D2:
    title: Trust `agy`'s advertised modes, models and thought levels per session, and keep every permission request answered through the existing Allow and Deny controls
    state: accepted
    paths: ["src-tauri/src/runner/**", "src/features/runner/**", "src/features/agent-detail/**"]
    protected: false
    use_cases: ["AGY-5"]
  D3:
    title: Sign in through `agy acp --login` and derive the Antigravity auth state from the model probe, never from stored Google credentials
    state: accepted
    paths: ["src-tauri/src/auth/**", "src/components/layout/StatusBar.tsx", "src/features/auth/**"]
    protected: false
    use_cases: ["AGY-6"]
  D4:
    title: Give Antigravity the same enablement, default effort and concurrency settings as the other ACP harnesses, and widen the stored effort value set to what a harness advertises
    state: accepted
    paths: ["src-tauri/src/settings/**", "src-tauri/src/runner/**", "src/features/settings/**"]
    protected: false
    use_cases: ["AGY-7"]
---

# ADR-0045: Add Google Antigravity (`agy acp`) as a Native ACP Harness

## Context

BentoBox detects five harnesses: `claude`, `codex`, `omp`, `pi` and `opencode` (`src-tauri/src/agent/mod.rs`, `ADAPTERS`). The Google Antigravity CLI (`agy`) is installed on this machine and ships its own ACP stdio server behind `agy acp`, so it is an ACP-native agent like `omp` and `opencode`, not an adapter like `claude` and `codex`. It is absent from the registry, so the app neither detects it nor offers it.

A live probe of `agy` 1.5.23 (raw JSON-RPC and the pinned `agent-client-protocol` 5.6.1 crate) established what the integration can rely on. The full evidence is in [`docs/research/agy-acp-integration.md`](../research/agy-acp-integration.md).

- `agy --version` prints `1.5.23` and exits 0, so the existing version probe and the `--version`-validated path override work unchanged.
- `initialize` returns `authMethods` `oauth-personal`, `oauth-business`, `gemini-api-key`, `agent-platform`, and `agentInfo` `Antigravity ACP Server 1.5.23`.
- `session/new` returns a session, `models`, `modes` (`default`, `accept-edits`, `auto`, `plan`) and `configOptions` for `model`, `thought_level` (low, medium, high, xhigh) and `mode`. The pinned crate already parses the model and effort catalogs.
- `session/prompt` streams `agent_message_chunk`, `tool_call`, `tool_call_update`, `usage_update` and `session_info_update`, and ends with a stop reason. `usage_update` already becomes an `acp_usage_snapshot` event.
- An edit emits `session/request_permission` with exactly `allow_once` and `reject_once`, which the existing Allow and Deny controls already map. `tool_call.content` carries a diff, which the existing `file_changed` writer already reads.
- `session/cancel` returns `cancelled` and the process stays alive; a second `session/new` on one process works, so title generation works; three concurrent `agy acp` processes all completed.
- Signed out, `session/new` fails with `-32000` (`AUTH_REQUIRED`) and a non-empty `authMethods` list, which the runner and the model probe already classify as `authentication_required` and `auth_required`.
- In `accept-edits`, `auto` and `default`, an edit still requests permission. The mode changes approval policy, not whether the client is asked.

Two limits of that evidence are recorded rather than assumed: the ACP `authenticate` method was not exercised (only `agy acp --login`), and `agy` advertises no account quota — `_meta.antigravity.tier` is a subscription tier name, not remaining allowance.

## Decision

D1: **Register `agy` as a native ACP harness.** One `DeclaredAdapter` in `ADAPTERS`: id `agy`, display name `Antigravity`, executable `agy`, transport `Acp`, `transport_args = ["acp"]`.

- No adapter package and no launcher. `claude` and `codex` start through `npx`; `agy` is started directly, so `launch_spec` must not take the `npx` branch and `validate_harness_kind` must reject a `Launcher` path for it. The Settings card shows only an executable path.
- Detection, version probe, model catalog probe, harness settings listing, the composer picker, plan tasks, inline routing, teams and `runnable_harnesses` come from the existing generic paths. No per-harness code is added for them.
- The Settings list and the onboarding pills include `agy`: the harness list count and order in `harness_paths_test.rs` change from five to six, and the hardcoded onboarding pill array gains Antigravity or is driven from the detected list.
- Because `agy` needs no launcher, it never appears in the `claude` and `codex` login and launcher branches.

D2: **Trust what `agy` advertises, per session.**
- Modes come from `session.modes.available_modes`. ADR-0018.D3's ordering picks `auto` when it is advertised, which `agy` does. The ADR's unverified claim that `auto` and `acceptEdits` stop edit prompts is **false for `agy`**: edits still prompt in every mode, verified. The permission cards therefore stay the only gate, and the ADR text is amended to name `agy`.
- Models and thought levels come from `configOptions`. `xhigh` is advertised and applies with `session/set_config_option`.
- Allow and Deny send the `allow_once` and `reject_once` options `agy` offers. `agy` offers no `allow_always`, so the session-scoped Always allow action stays disabled for it, as the existing code already does when an option is absent.
- Usage is recorded only from the `usage_update` snapshots the agent sends. The per-turn `usage` object in the prompt result is behind the crate's `unstable_end_turn_token_usage` feature and is not read. No quota is derived from the tier metadata.

D3: **Authentication stays agent-owned.** ADR-0004.D1 applies unchanged.
- Sign-in runs `agy acp --login` in a terminal through the existing `open_terminal` flow, which prints the Google URL and reads the pasted code. It is the only sign-in path this decision covers; the ACP `authenticate` method is not implemented here.
- A signed-out `agy` is reported as `authentication_required` on a run and `auth_required` in the model catalog, both of which already exist. The composer shows "Sign in to list models" and the Settings card shows the catalog reason.
- StatusBar readiness for `agy` comes from the catalog status rather than a new shell probe, because `agy` has no `auth status` command. When the probe has not run, the state is the existing unavailable wording, never a guess.
- No Google credential is read, stored or forwarded. Logout has no `agy` equivalent and is not offered.

D4: **Give `agy` the same per-harness settings, and stop capping stored effort below what an agent advertises.**
- The settings registry gains `harness.agy.enabled`, `harness.agy.effort` and `harness.agy.concurrency`, and the concurrency branch that names each harness in `runner/mod.rs` gains `agy`. Without both, `agy` silently falls back to the fixed concurrency limit and its Settings controls have no key to write.
- `harness.*.effort` and `harness.model_efforts` currently accept only `default`, `low`, `medium` and `high`. `agy` advertises `xhigh`, so the value a user sees in the picker cannot be saved as a default. This decision widens the accepted set to the values the model catalog reports for that harness, validated when the setting is written. A value that is not advertised by the harness at save time is rejected, as today.
- The default effort is applied only when a task and the session carry none, through the existing `session_effort` path. This decision adds no new effort precedence.

## Considered Options

- **A custom harness entry instead of a registry entry.** Rejected. `harness.custom` requires an absolute executable path and is designed for harnesses the app cannot name. `agy` is a first-class ACP agent with a stable id, a version probe and an advertised catalog, so it belongs in `ADAPTERS` like `omp`.
- **Ship the `npx` adapter route.** Rejected. `agy` is a native ACP server; wrapping it in `npx` would add a download and a second failure mode with no benefit.
- **Implement ACP `authenticate`.** Deferred, not rejected. The method exists in `initialize` and was not exercised; `agy acp --login` already covers sign-in through the app's terminal flow. A later decision can replace the terminal flow when `authenticate` is verified.
- **Default `agy` to `accept-edits` or `--dangerously-skip-permissions` to reduce prompts.** Rejected. Every mode still prompts for edits, so it would not reduce prompts, and skipping permissions would remove the control the agent detail view exists to provide.
- **Probe `agy` with a new auth subcommand.** Rejected. The binary has no such subcommand; the model probe already reports the signed-out state authoritatively.
- **Treat `_meta.antigravity.tier` as quota.** Rejected by ADR-0002.D1. It names the subscription plan, not remaining allowance or reset time.

## Consequences

- `agy` becomes the sixth harness in detection, Settings, the composer picker, the status bar, plan task assignment, inline routing and team generation. Harnesses without the binary still show as not detected or unavailable.
- The `agy` process is started once per run, as every ACP harness is. Its ~1.4 s `session/new` and language-server start fit the existing 120 s handshake and 90 s probe timeouts.
- A 234 MB third-party binary runs with the user's Google session. It is started only when the user chooses `agy`, and never with `--dangerously-skip-permissions`, `--sandbox` or any flag that changes its behavior; those can follow in their own decision.
- Title generation keeps working for `agy` but uses the agent default model, because the title heuristic in ADR-0018.D5 names only Claude, Codex and OpenCode. A cheap-model match for Antigravity is left open, not silently invented.
- `session/load`, `session/resume`, `session/close`, `additionalDirectories` and `--add-dir` stay unused, as ADR-0017.D1 already says for resume. Worktree isolation continues to rely on `cwd` and the agent's own permissions, not on a backend boundary.
- **Tests must prove:**
  - `launch_spec("agy", …)` resolves the `agy` binary with args `["acp"]` and no `npx`; a launcher path for `agy` is rejected.
  - detection reads `agy --version`, and an override wins over `PATH` while clearing it returns to `PATH`.
  - the Settings list contains six harnesses in registry order, including `agy`, and `agy` has no launcher field.
  - a scripted fake `agy` ACP agent drives a prompt to `end_turn` and its permission request is answered by Allow, and by Stop with `cancelled`.
  - the model probe reports `ready` with the advertised models and `xhigh`, and `auth_required` when the agent answers `-32000`.
  - a stored `xhigh` default effort is accepted for a harness that advertises it and rejected for one that does not.
  - `harness.agy.concurrency` is read for `agy`, not the fixed constant.
  - an unauthenticated run fails with `authentication_required`, and an adopted `agy` session on startup is not left `running`.
