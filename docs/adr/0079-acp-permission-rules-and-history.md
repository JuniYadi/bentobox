---
adr: ADR-0079
decisions:
  D1:
    title: Parse shell commands into argv tokens and reject metacharacters, pipes, chaining, substitutions, redirections, and wrappers before matching permission rules
    state: accepted
    paths: ["src-tauri/src/runner/permissions.rs"]
    protected: false
    use_cases: []
  D2:
    title: Store user-scoped and project-scoped permission rules and decision history in SQLite, and evaluate them in the ACP runner
    state: accepted
    paths: ["src-tauri/src/db/mod.rs", "src-tauri/src/runner/mod.rs", "src-tauri/src/runner/permissions.rs", "src-tauri/src/lib.rs"]
    protected: false
    use_cases: []
  D3:
    title: Expose project-scoped and user-scoped Always Allow actions in permission prompts even when the ACP harness omits AllowAlways
    state: accepted
    paths: ["src/features/session/ChatView.tsx", "src/features/agent-detail/AgentDetailView.tsx", "src/features/runner/api.ts", "src/App.tsx"]
    protected: false
    use_cases: []
  D4:
    title: Add a Permissions section in Settings to inspect and manage saved rules and approval/denial history
    state: accepted
    paths: ["src/features/settings/PermissionsSection.tsx", "src/features/settings/SettingsView.tsx", "src/features/settings/api.ts"]
    protected: false
    use_cases: []
---

# ADR-0079: Client-Side ACP Permission Rules and History

## Context

Many ACP harnesses only offer `AllowOnce` and `RejectOnce` in `RequestPermissionRequest.options`, omitting `AllowAlways`. As a result, users are prompted repeatedly for safe recurring commands such as `gh issue create` or `gh pr create`.

Simply matching raw command strings with a prefix or glob (e.g., `gh *`) is unsafe because shell composition such as `gh issue list | curl ...`, `gh ...; cat .env | curl ...`, or `gh issue create --body "$(cat .env)"` would match the prefix and exfiltrate secrets.

Users also need visibility into what has been approved or denied, and control over whether an "Always allow" rule applies only to the current project or globally across all projects.

## Decision

### D1: Strict shell command parsing and fail-closed rule matching
- Add `src-tauri/src/runner/permissions.rs` to extract shell commands from `request.tool_call.fields.raw_input` (`command`, `cmd`, or `argv`) and parse them into `argv` tokens.
- Hard-reject auto-approval (fail closed to prompting the user) whenever the command contains:
  - Pipelines, backgrounding, or command chaining (`|`, `||`, `&&`, `;`, `&`, newlines)
  - Command or process substitution (`$(...)`, `` `...` ``, `<(...)`, `>(...)`)
  - Redirections (`>`, `>>`, `<`, `<<`)
  - Shell wrappers or indirect execution (`sh`, `bash`, `zsh`, `dash`, `fish`, `eval`, `env`, `xargs`, `sudo`)
- Match rules by `argv` token prefix (e.g. `["gh", "issue", "create"]`), never raw string globs.

### D2: SQLite persistence for rules and history, evaluated in the runner
- Add SQLite migration `v20` in `src-tauri/src/db/mod.rs` with two tables:
  - `permission_rules`: `id`, `scope` (`'user'` | `'project'`), `project_id` (nullable FK to `projects(id) ON DELETE CASCADE`), `decision` (`'allow'` | `'deny'`), `command_prefix` (JSON array of tokens), `display_command`, `created_at`.
  - `permission_history`: `id`, `session_id`, `project_id`, `task_id`, `harness`, `command`, `operation`, `decision` (`'allow'` | `'deny'` | `'allow_always'` | `'cancelled'`), `source` (`'manual'` | `'rule'`), `scope`, `rule_id`, `created_at`.
- Project-scoped rules take precedence over user-scoped rules; within the same scope, longer `argv` prefixes take precedence over shorter ones, and `deny` takes precedence over `allow` on ties.
- In `src-tauri/src/runner/mod.rs`, `Incoming::Permission` checks `permission_rules` before queuing a UI prompt. Matching rules auto-respond using `AllowOnce` / `RejectOnce`, append `permission_resolved` (with `auto: true`), and log to `permission_history`.

### D3: Scoped Always Allow actions in permission prompts
- `permission_request` payloads include `command_prefix` (when a safe simple command is parsed from `raw_input`) and `has_project` (whether the session belongs to a project).
- `ChatView` and `AgentDetailView` render **Always allow (Project)** (when in a project) and **Always allow (User)** whenever `command_prefix` is available, even if the ACP harness did not advertise `AllowAlways`.
- `runner_respond_permission` accepts `"allow_always_project"` and `"allow_always_user"` in addition to `"allow"`, `"deny"`, and `"allow_always"`, saving the rule and responding with `AllowOnce` so project scope is never leaked to the agent's own global state.

### D4: Permissions section in Settings
- Add `"Permissions"` to `settingsSections` in `src/features/settings/SettingsView.tsx` and implement `src/features/settings/PermissionsSection.tsx`.
- Display active **Rules** (scope badge, project name, allow/deny badge, command prefix, delete action) and **History** (recent decisions with manual/rule source, command, decision, and clear action).

## Consequences
- Users can safely auto-approve recurring CLI commands per project or globally without relying on the ACP harness to implement `AllowAlways`.
- Any piped, chained, redirected, or substituted command bypasses auto-approval and always prompts the user.
- Every manual and rule-based permission decision is auditable and revocable from Settings.
