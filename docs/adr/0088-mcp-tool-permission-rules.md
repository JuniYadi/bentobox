---
adr: ADR-0088
decisions:
  D1:
    title: Extract canonical MCP tool identifiers when no shell command is present in permission requests
    state: accepted
    paths: ["src-tauri/src/runner/permissions.rs", "src-tauri/src/runner/mod.rs"]
    protected: false
    use_cases: []
  D2:
    title: Reuse permission_rules and permission_history in SQLite with a namespaced MCP prefix and the same precedence rules
    state: accepted
    paths: ["src-tauri/src/runner/permissions.rs", "src-tauri/src/runner/mod.rs"]
    protected: false
    use_cases: []
  D3:
    title: Expose project-scoped and user-scoped Always Allow actions for MCP tool calls in permission prompts
    state: accepted
    paths: ["src/features/session/ChatView.tsx", "src/features/session/permission.ts", "src/features/agent-detail/AgentDetailView.tsx", "src/features/runner/api.ts"]
    protected: false
    use_cases: []
  D4:
    title: Support creating and displaying MCP tool rules in Settings Permissions
    state: accepted
    paths: ["src/features/settings/PermissionsSection.tsx", "src/features/settings/api.ts"]
    protected: false
    use_cases: []
---

# ADR-0088: Extend ACP Permission Rules to MCP Tool Calls

Extends [ADR-0079](./0079-acp-permission-rules-and-history.md).

## Context

ADR-0079 added client-side `permission_rules` and `permission_history`, but `extract_raw_command` in `src-tauri/src/runner/permissions.rs` only inspects `raw_input.command` and `raw_input.cmd` and parses them as shell `argv` tokens.

ACP harnesses (such as `agy`) also emit `RequestPermissionRequest` prompts for MCP tool calls (for example `MCP Tool read_subagent`, `MCP Tool subagent_status`, and `MCP Tool spawn_subagent`). Their `raw_input` holds structured MCP arguments rather than a shell command, so `command_prefix` is always `None`. As a result:
- `match_permission_rule` never matches MCP calls.
- `ChatView` and `AgentDetailView` cannot offer scoped **Always allow (Project)** / **Always allow (User)** actions.
- Settings -> Permissions only supports shell command prefixes.

## Decision

### D1: Canonical MCP tool identifier extraction
- Add an MCP tool extractor in `src-tauri/src/runner/permissions.rs` that runs only when `extract_raw_command` returns `None` (keeping shell command parsing strictly fail-closed).
- Derive a canonical token prefix from the ACP `tool_call` fields (e.g., `title` matching `"MCP Tool <name>"` or `mcp__<server>__<tool>`):
  - `["mcp", "<tool_name>"]` (or `["mcp", "<server>", "<tool_name>"]` when a server name is available).
  - Wildcards (`["mcp", "*"]` or `["mcp", "<server>", "*"]`) are only allowed when explicitly added in Settings, never auto-derived from a chat permission prompt.
- Reject empty or control-character tool names (fail closed to prompting the user).

### D2: Reuse `permission_rules` storage and precedence
- Store MCP rules in the existing `permission_rules` table from ADR-0079 using the `"mcp"` namespace prefix in `command_prefix` (e.g., `["mcp", "read_subagent"]`) and a readable `display_command` (e.g., `mcp:read_subagent`), avoiding a schema migration or collision with shell executables.
- Evaluate MCP rules in `Incoming::Permission` (`src-tauri/src/runner/mod.rs`) using `match_permission_rule` with the same precedence: `project` > `user`, exact tool match > wildcard, `deny` > `allow`, newer > older.
- Auto-respond with `AllowOnce` / `RejectOnce`, emit `permission_resolved` (`auto: true`), and record `source: "rule"` in `permission_history`.

### D3: Scoped Always Allow actions in permission prompts
- Populate `command_prefix` (or an explicit `rule_prefix` / `mcp_tool` display label) in `permission_request` payloads when an MCP tool identifier is extracted.
- `ChatView` and `AgentDetailView` render **Always allow (Project)** (when in a project) and **Always allow (User)** for MCP tool calls via the existing `runner_respond_permission` `"allow_always_project"` / `"allow_always_user"` flow.

### D4: MCP rule management in Settings -> Permissions
- Extend `src/features/settings/PermissionsSection.tsx` with a rule type selector (`Command` vs `MCP Tool`) or normalized `mcp:<tool_name>` input so users can create, inspect, and delete MCP allow/deny rules alongside shell command rules.

## Consequences
- Users can auto-approve or auto-deny recurring MCP tool calls per project or globally without relying on the ACP harness to provide `AllowAlways`.
- Shell command rule matching remains isolated and fail-closed; `"mcp"`-namespaced rules never match shell commands.
- Tests must prove:
  - `MCP Tool read_subagent` extracts `["mcp", "read_subagent"]` when `raw_input` has no `command`/`cmd`, and auto-approves on subsequent calls when a matching rule exists.
  - Project-scoped MCP rules override user-scoped MCP rules, and `deny` overrides `allow`.
  - Shell commands containing `mcp` or metacharacters are not matched by MCP rules.
