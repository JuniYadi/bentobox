---
adr: ADR-0093
decisions:
  D1:
    title: Store per-rule allow_shell_operators flag on permission_rules in SQLite
    state: accepted
    paths: ["src-tauri/src/db/mod.rs", "src-tauri/src/runner/permissions.rs", "src/features/settings/api.ts"]
    protected: false
    use_cases: []
  D2:
    title: Evaluate shell operators per matched command rule with global permissions.allow_shell_operators as an allow-all override
    state: accepted
    paths: ["src-tauri/src/runner/mod.rs", "src-tauri/src/runner/permissions.rs"]
    protected: false
    use_cases: []
  D3:
    title: Group per-rule Shell operators toggle with Remove action and tooltip in Settings Permissions
    state: accepted
    paths: ["src/features/settings/PermissionsSection.tsx"]
    protected: false
    use_cases: []
---

# ADR-0093: Per-Rule Shell Operators Toggle with Global Allow-All Override

Extends [ADR-0079](./0079-acp-permission-rules-and-history.md) and [ADR-0088](./0088-mcp-tool-permission-rules.md).

## Context

Currently, `permissions.allow_shell_operators` is a single global boolean setting (`src-tauri/src/settings/mod.rs`) read in `src-tauri/src/runner/mod.rs` before calling `permissions::parse_command_tokens(cmd, allow_shell_operators)`.

This creates an all-or-nothing trade-off:
- Turning it **OFF** blocks multiline arguments, pipes (`|`), chaining (`&&`, `;`), redirections, and subshells for *every* saved rule—even trusted commands like `gh pr create` or `gh issue create` that routinely pass multiline bodies.
- Turning it **ON** exposes *every* saved rule (including `git`, `rm`, `curl`, etc.) to command chaining or piping risks.

Users want fine-grained control: keep shell operators **off by default**, enable them per `Allow` command rule where needed, and retain the global toggle as an explicit **allow-all** override.

## Decision

### D1: Per-rule `allow_shell_operators` column on `permission_rules`
- Add `allow_shell_operators INTEGER NOT NULL DEFAULT 0` to `permission_rules` via an additive migration in `src-tauri/src/db/mod.rs`, so all existing rules remain fail-closed (`false`).
- Expose `allow_shell_operators: bool` on `PermissionRule` (`src-tauri/src/runner/permissions.rs` and `src/features/settings/api.ts`) and add a Tauri command to update a rule's `allow_shell_operators` flag (plus optional initial flag when adding a command rule).

### D2: Per-rule evaluation with global allow-all override
- In `src-tauri/src/runner/mod.rs` (`Incoming::Permission`), first parse with `parse_command_tokens(cmd, false)` (strict).
- If strict parsing returns `None` (the command contains newlines, pipes, chaining, redirections, or subshells), parse with `parse_command_tokens(cmd, true)` to check whether a rule matches.
- Auto-apply the matched command rule only if:
  - the command parsed strictly (`parse_command_tokens(cmd, false)` succeeded), **or**
  - the global `permissions.allow_shell_operators` setting is `true`, **or**
  - the matched rule has `allow_shell_operators == true`.
- Otherwise fail closed and prompt the user. MCP rules (`mcp:*`) are unaffected because they do not go through shell tokenization.

### D3: Grouped action controls and tooltip in Settings -> Permissions
- In `src/features/settings/PermissionsSection.tsx`, reframe the top switch as **Allow shell operators for all rules** (the global allow-all override).
- On each `Allow` + `Command` rule row (excluding `MCP` and `Deny` rules), place a **Shell operators** switch grouped on the right edge next to **Remove**, with a tooltip explaining what it permits (`Allow multiline, pipes (|), chaining (&&, ;), redirections, or subshells`).
- When the global allow-all switch is enabled, per-rule switches reflect the global override (checked and disabled with a tooltip/indicator that all rules are allowed globally).

## Consequences
- Users can safely allow multiline/piped usage on specific commands (e.g., `gh pr create`, `gh issue create`) without weakening all other permission rules.
- Global `permissions.allow_shell_operators` remains backwards-compatible as an explicit allow-all override.
- Tests must prove:
  - Existing and newly created rules default to `allow_shell_operators: false` and fail closed on pipes/chaining/newlines when global is `false`.
  - Enabling `allow_shell_operators` on a specific `Allow` command rule permits pipes/chaining/newlines for that rule while other rules still prompt.
  - Enabling global `permissions.allow_shell_operators` overrides per-rule `false` settings.
  - `PermissionsSection` renders the `Shell operators` toggle next to `Remove` only for `Allow` command rules, with tooltip and global override state.
