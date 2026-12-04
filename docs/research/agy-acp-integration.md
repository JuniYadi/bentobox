# Adding the Antigravity CLI (`agy acp`) as a harness

Research note, 2026-12-04. Verified against `agy` 1.5.23 on macOS arm64, with raw JSON-RPC probes and with a throwaway Rust client built on `agent-client-protocol =5.6.1` (the pinned crate). Not a decision: per `.decision-protocol`, the code change needs an ADR (see §7).

## 1. What `agy` is

`agy` is the Antigravity CLI binary (`/Users/juniyadi/.local/bin/agy`, 234 MB Mach-O, `agy --version` prints `1.5.23`). It exposes an ACP stdio server:

```
agy acp [--agent NAME] [--model ID] [--effort low|medium|high|xhigh|max]
        [--mode accept-edits|auto|plan] [--add-dir DIR]...
        [--dangerously-skip-permissions] [--sandbox] [--login]
```

ACP flags that matter: `--stdio` (default), `--process-per-session`, `--sandbox`, `--login` (interactive OAuth in a terminal, then exit), `--dangerously-skip-permissions`, `--log-file`.

**It is not `opencode`-shaped.** Verified ACP surface below.

## 2. Verified protocol behavior

All of the following were observed live, not inferred. Identity: `agentInfo = { name: "Antigravity ACP Server", version: "1.5.23" }`.

| Probe | Result |
|:--|:--|
| `initialize` (protocolVersion 1, `terminal:false`) | ok; `authMethods = [oauth-personal, oauth-business, gemini-api-key, agent-platform]`; `sessionCapabilities = {resume, close, load, list, additionalDirectories, fork}`; `promptCapabilities = {image:true, audio:false, embeddedContext:true}` |
| `session/new` (absolute cwd, `mcpServers: []`) | ok, ~1.4 s. Returns `sessionId`, `models{availableModels,currentModelId}`, `modes{availableModes:[default, accept-edits, auto, plan]}`, `configOptions`, `_meta.antigravity.tier` |
| `configOptions` | `model` (category `model`), `thought_level` (category `thought_level`, low/medium/high/xhigh), `mode` (category `mode`) |
| `session/set_config_option` `thought_level` / `model` | ok, echoes full `configOptions` |
| `session/set_mode` `accept-edits`, `auto`, `default` | ok, `{}` result |
| `session/prompt` simple | `stopReason: end_turn`, `usage{inputTokens,outputTokens,cachedReadTokens,cachedWriteTokens,thoughtTokens,totalTokens}` in the **result** |
| `session/prompt` tool use | `tool_call` / `tool_call_update` notifications, `session/request_permission` with `options = [{optionId:"allow", kind:"allow_once"}, {optionId:"deny", kind:"reject_once"}]`, `toolCall.kind = "edit"`, `content = [{type:"diff", path, newText}]` |
| `session/cancel` mid-turn | `stopReason: cancelled` within ~3 s; process stays alive |
| Multi-turn same session | memory retained across `session/prompt` calls |
| Second `session/new` on one process | ok (title-generation pattern works) |
| Three concurrent `agy acp` processes | all three answered (`end_turn`) |
| stdin closed | exits 0, no further stdout |
| Unauthenticated (`HOME` empty → `-32000 Authentication required` on `session/new`) | exact code `-32000` = `ErrorCode::AUTH_REQUIRED`, with non-empty `authMethods` |
| `agy acp --login` | prints Google OAuth URL, prompts for the code on stdin, exits |
| Version probe | `agy --version` → `1.5.23`, 0.2 s, exit 0 (so `probe_version` works unchanged) |
| cwd side effects | none: no files written into `session/new` cwd; probe temp dir stayed empty |
| Session update stream | `available_commands_update`, `usage_update{used,size}`, `session_info_update{title}`, `agent_message_chunk`, `tool_call`, `tool_call_update`. All variants exist in the pinned crate's `SessionUpdate` enum (discriminants observed map to `AvailableCommandsUpdate`=8, `SessionInfoUpdate`=11, `ToolCall`=2, `ToolCallUpdate`=3/4, `AgentMessageChunk`). |
| Mode vs prompting | `accept-edits`, `auto` and `default` all **still** emitted `session/request_permission` for `write_file`. Mode changes auto-approval policy, not whether the client gets asked. |

The pinned crate deserializes this without error: `NewSessionResponse.models` and the unknown `_meta` are tolerated by `DefaultOnError` / skip-invalid-item serde attributes, and `session_capabilities` simply deserializes into `AgentCapabilities` without a typed field. The crate-based run printed `session modes=[default, accept-edits, auto, plan]` and `configs=[(model, Model), (thought_level, ThoughtLevel), (mode, Mode)]`, so model and effort catalogs are already parsed by `parse_model_catalog` / `parse_effort_catalog` with no changes.

## 3. Integration plan in this codebase

Everything `agy` needs already exists; the change is a registry entry plus the handful of places that hardcode the harness id list.

### 3.1 Registry entry (the actual feature)

`src-tauri/src/agent/mod.rs` — add to `static ADAPTERS`:

```rust
DeclaredAdapter {
    id: "agy",
    name: "Antigravity",
    executable: "agy",
    transport: TransportKind::Acp,
    transport_args: &["acp"],
},
```

That alone makes `CapabilityRegistry::detect`, `launch_spec`, `harness_settings_list`, `list_detected_harnesses`, `agent_list_models` (probe + cache), the composer picker, StatusBar readiness, plan tasks and `runnable_harnesses` all see `agy`. Nothing in those paths is per-harness.

### 3.2 Places that hardcode the list (must be updated or `agy` is half-wired)

| File | Line | Current | Needed |
|:--|:--|:--|:--|
| `src-tauri/src/runner/mod.rs` | 336 | `matches!(id, "claude" \| "codex" \| "omp" \| "opencode" \| "pi")` for `harness.<id>.concurrency` | add `"agy"` (otherwise `agy` silently falls back to `MAX_RUNNING=3` and the per-harness concurrency setting never applies) |
| `src-tauri/src/settings/mod.rs` | 36-60 | `harness.{claude,codex,omp,opencode,pi}.{enabled,effort,concurrency}` registry keys | add the three `harness.agy.*` entries. Note: `.effort` validation only accepts `default\|low\|medium\|high` (line 182) — `agy` advertises `xhigh`, so `xhigh` cannot be stored as a default effort today (see §5) |
| `src-tauri/src/settings/mod.rs` | — | `harness.model_efforts` validation | also `default\|low\|medium\|high`; same `xhigh` gap |
| `src/features/harness-paths/monogram.ts` | 1-16 | switch | add `case "agy": return "Ag"` (default would already give `ag`; a distinct monogram matches the pattern) |
| `src/features/settings/HarnessesSection.tsx` | 78-88 `getLauncherHint`, 547 auth buttons, 80/82 monogram-adjacent switch | no launcher for `agy`; correct — `agy` is a native ACP binary, no `npx` stage | no launcher; leave out of the `claude|codex` login/l­auncher branches |
| `src/features/project/Onboarding.tsx` | 14 | `[["claude","Claude Code"],["codex","Codex"],["omp","omp"]]` hardcoded pills | either add `agy` or (better) drive from the detected list |
| `src-tauri/src/auth/mod.rs` | 85, 89-125, 192-195 | `claude|codex` only; everything else → `AuthState::Unknown` | see §4; `agy` currently shows "Authentication status unavailable" in StatusBar |
| `src-tauri/src/harness_paths/mod.rs` | 84, 131 | launcher only for `claude|codex` | no change; `agy` needs only an executable path override |

### 3.3 Behavior that already works once registered

- **Model catalog**: `session/new` returns both `models` (legacy `availableModels`/`currentModelId`) and `configOptions[category=model]`; `parse_model_catalog` reads the config option, and the crate's `SessionConfigOption` covers `category: "model"`. The 20 advertised models (gemini-4-neon/carbon/hydrogen × low/medium/high/xhigh, orchestrator, claude-opus-5-5, claude-sonnet-5-5) show in the picker. Cache key `acp_models_v2:agy:1.5.23` invalidates on version change (ADR-0021.D1).
- **Effort**: `thought_level` is category `ThoughtLevel` with values `low, medium, high, xhigh`; `parse_effort_catalog` picks it up and `session/set_config_option` accepts each. `xhigh` works live.
- **Modes**: `session.modes.available_modes` = `default, accept-edits, auto, plan`. ADR-0018.D3's policy picks `auto` first (it exists), then falls back. So a fresh `agy` run will be put in `auto` mode. Live test shows `auto` still asks permission for edits, so this is safe.
- **Permission cards**: `allow`/`deny` are exactly `AllowOnce`/`RejectOnce`, which `runner/mod.rs:1266-1268` already maps. No `AllowAlways` option is offered, so "Always allow" correctly stays disabled.
- **Diff display**: `tool_call.content = [{type:"diff", path, newText}]` is already consumed by `events.rs` `record_diffs`, so `file_changed` events appear for `agy` edits.
- **Usage**: `usage_update` snapshots map to `acp_usage_snapshot` events and the status bar context meter. The per-turn `usage` object in the prompt result is **not** read — it lives in a crate field gated behind `unstable_end_turn_token_usage`, which the repo does not enable. That matches ADR-0002.D1: usage is shown only from what the agent reports, and the snapshot is enough.
- **Title generation** (ADR-0018.D5): model match table only covers claude (haiku), codex (luna), opencode (free). `agy` falls through to the agent default model for the title session — works, just not the cheapest model. Optional follow-up: match a `*-low` or `flash` id (the catalog has `gemini-4-neon-low` etc.). No `session/close` call is made anywhere today, so the title session stays until process exit; `agy` supports `session/close` but the repo does not call it.
- **Cancellation / Stop**: `session/cancel` → `cancelled` verified.
- **Concurrency**: three parallel `agy acp` processes all reached `end_turn`, so `MAX_RUNNING=3` (or the configured per-harness limit) is safe. `--process-per-session` is available if a single process must be isolated per session; not needed with the current one-process-per-run design.

### 3.4 Launch command

`program = <agy path>`, `args = ["acp"]`. No `npx`, no adapter download, no extra args. Optional hardening flags worth a decision (not needed for parity): `--sandbox`, `--disable-telemetry`, `--dangerously-skip-permissions` (do NOT default this on — it bypasses the permission cards the app relies on).

## 4. Authentication is the one real gap

`agy` reports four auth methods and returns `-32000 Authentication required` from `session/new` when not logged in. The repo already handles that exact case: `runner/mod.rs:1422` and `agent/mod.rs:429` set `authentication_required` / `status: "auth_required"` when `error.code == AUTH_REQUIRED && !auth_methods.is_empty()`. So an unauthenticated `agy` fails honestly, and the composer shows "Sign in to list models".

What is missing:

- **No `authenticate` call.** The repo never sends `session/authenticate` / ACP `authenticate`. `agy`'s `oauth-personal` method is a browser OAuth flow that is not `agy acp`'s `--login` path; the ACP `authenticate` method was not exercised. [INFERENCE] It likely triggers the same Google OAuth, but this is unverified.
- **No auth status.** `auth::status_with_path` returns `Unknown` for anything but `claude`/`codex`, so StatusBar shows "authentication unavailable" even when `agy` is logged in. `agy` has no `auth status` subcommand (`agy --version` works, `agy version` does not). Two options:
  1. `agy acp --login` is a terminal flow (prints a URL, reads a code). Wire it as a login action like `claude auth login` (auth/mod.rs `start_flow`). Status remains `Unknown` unless a probe is added.
  2. Better: treat `auth_required` from the model probe as the status source — the picker already does this (`ComposerPicker.tsx:153`). StatusBar could reuse the catalog status for `agy` instead of a shell probe. That is a small, honest change and avoids inventing a status command `agy` does not have.
- **Login UX.** `agy acp --login` needs an interactive stdin (code paste). `open_terminal` in `auth/mod.rs` already opens Terminal on macOS and runs the binary, so `("agy", false) => &["acp","--login"]` fits the existing shape. `auth_logout` has no `agy` equivalent.

## 5. Known mismatches / risks

1. **`xhigh` effort cannot be a stored default.** `settings/mod.rs:182` and `harness.model_efforts` only accept `default|low|medium|high`; `agy` advertises `xhigh`. Per-session/inline `@agy/model:xhigh` works because `apply_effort` validates against the advertised catalog (`effort_advertises`), not the settings list. Only the Settings dropdown and per-model defaults are limited. Fix requires widening the settings allow-list — a decision (it changes validation for every harness).
2. **Title model heuristic** does not know `agy`; title generation uses the agent default (one of the bigger models) instead of a cheap one. Cost-only, not a correctness bug.
3. **`Access to session/close`, `session/load`, `session/resume`, `additionalDirectories`** are advertised by `agy` and unused by the repo. `session/load` resume is explicitly out of scope in ADR-0017. `--add-dir` would be the way to expose `additionalDirectories`; not needed for worktree-per-task.
4. **Mode policy puts `agy` in `auto`**, and `auto` still prompts for edits (verified). Docs in ADR-0018.D3 say `auto`/`acceptEdits` "should not prompt" — for `agy` that claim is false; edits still prompt. No code fix, but the ADR's unverified note should name `agy`.
5. **`session/new` is ~1.4 s and `agy` starts a language server**; the first prompt took ~4-6 s warm. The 120 s handshake timeout and 90 s probe timeout are ample.
6. **`authMethods` include `gemini-api-key` and `agent-platform`**, which would let a user run without Google OAuth. Not wired; would need an `authenticate` implementation.
7. **No account quota.** `get_account_quota` returns Unavailable for every harness absent a connector; `agy`'s `_meta.antigravity.tier` (e.g. "Google AI Pro") is tier metadata, not remaining quota/rate limit. Must not surface it as quota (ADR-0002.D1).
8. **Binary size and telemetry.** `agy` is a 234 MB binary that phones home (telemetry flags exist). No app change; worth a note in docs. The app must not run it with `--dangerously-skip-permissions`.

## 6. Test surface that pins the list

- `src-tauri/src/harness_paths/harness_paths_test.rs:162-164` asserts `entries.len() == 5` and the exact id order `["claude","codex","omp","pi","opencode"]`.
- `src-tauri/src/agent/agent_test.rs:94` iterates `["omp","opencode","claude","codex","pi"]` for launch specs; `:207-224` iterates `ADAPTERS` (self-adjusting) and compares detected order to `ADAPTERS` order (fine).
- `src/features/picker/ComposerPicker.behavior.test.tsx:29-30` and `src/features/settings/HarnessCards.behavior.test.tsx:17` build fixture lists manually; no count assertion, so adding `agy` is additive.
- No frontend test asserts the total harness count.

So the only test that must change is the settings-list count/order (5 → 6, insert `agy` in registry order). The registry order in `ADAPTERS` is alphabetical-ish by id today (`claude, codex, omp, pi, opencode`), so `agy` would sort first; alternatively append it last and update the test to match insertion order.

## 7. Decision-protocol steps required

`decision-protocol.config.json` governs `src-tauri/src/**/*.rs` and `src/**/*.{ts,tsx,...}`, and `src-tauri/src/agent/**` is ADR-0001.D1 territory. Adding a harness is new behavior, so:

1. PRD (docs/PRD.md §4.1 table) gains an Antigravity row; §7 source links gain the Antigravity CLI.
2. New ADR `0045-agy-acp-harness.md` with state `proposed` (a human accepts it):
   - D1: register `agy` as a native ACP harness (`agy acp`), executable-only path override, no launcher.
   - D2: widen the per-harness settings list and concurrency branch to include `agy`; note the `xhigh` default-effort gap and decide whether to widen `harness.*.effort` to the advertised set.
   - D3: authentication — `agy acp --login` as the login action, `auth_required` from the model probe as the status source; no `authenticate` call in this slice.
3. Governed files get `@adr ADR-0045.Dn` tags: `src-tauri/src/agent/mod.rs`, `src-tauri/src/runner/mod.rs` (concurrency branch), `src-tauri/src/settings/mod.rs` (registry), `src-tauri/src/auth/mod.rs` (if login is wired), `src/features/harness-paths/monogram.ts`, `src/features/project/Onboarding.tsx`.
4. Tests: update `harness_paths_test.rs` count/order; add a launch-spec assertion `launch_spec("agy") args == ["acp"]`; add a fake-`agy` ACP scenario test reusing `runner_test.rs`'s scripted agent, if a per-harness behavior needs pinning.
5. `node .decision-protocol/dp.mjs check`, then `status`, commit `feat(ADR-0045.D1): ...`.

## 8. Minimal diff, if accepted

1. `ADAPTERS` += `agy` (id/name/executable/`["acp"]`).
2. `runner/mod.rs:336` add `"agy"`.
3. `settings/mod.rs` REGISTRY += `harness.agy.{enabled,effort,concurrency}`.
4. `monogram.ts` += `"agy" -> "Ag"`.
5. `auth/mod.rs` `start_flow` += `("agy", false) => &["acp","--login"]` (optional slice); StatusBar status from probe (optional).
6. `Onboarding.tsx` pill list += `agy` (or derive from detected).
7. `harness_paths_test.rs` 5 → 6 and ordered ids.
8. ADR-0045 + PRD row + `@adr` tags.

Everything else — model catalog, effort, modes, permissions, diffs, usage snapshots, cancel, title generation, concurrency, worktrees, teams, inline routing — works through existing generic code paths, verified against a live `agy` 1.5.23.

## 9. Sources

- Local binary: `agy --version`, `agy help`, `agy acp --help` (evidence in this note is from live probes, 2026-12-04).
- ACP crate pinned by this repo: `agent-client-protocol =5.6.1` (`src-tauri/Cargo.toml`); schema `agent-client-protocol-schema-1.22.0`.
- Repo decisions: ADR-0001.D1 (registry), ADR-0017.D1-D3 (ACP execution), ADR-0018.D3-D5 (modes, title), ADR-0021.D1 (catalog cache), ADR-0022.D1 (effort), ADR-0025/0033 (paths), ADR-0002.D1 (usage vs quota).
