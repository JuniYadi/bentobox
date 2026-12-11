---
adr: ADR-0085
decisions:
  D1:
    title: Browse MCP servers from the official MCP Registry, cached locally, with a bundled Recommended list and custom servers
    state: proposed
    paths: ["src-tauri/src/mcp/**", "src/features/mcp/**", "src-tauri/src/db/mod.rs"]
    protected: false
    use_cases: []
  D2:
    title: Installed MCP servers attach to every ACP session through session/new mcp_servers, filtered by the harness's advertised mcpCapabilities
    state: proposed
    paths: ["src-tauri/src/mcp/**", "src-tauri/src/runner/mod.rs"]
    protected: false
    use_cases: []
  D3:
    title: MCP servers are enabled per scope (user, project, Team), and installing a server requires explicit approval of its run command
    state: proposed
    paths: ["src-tauri/src/mcp/**", "src/features/mcp/**", "src-tauri/src/db/mod.rs"]
    protected: false
    use_cases: []
  D6:
    title: Trust is layered by source tier, an exact pin with integrity hash, a declared-env allowlist, and a hash of the server's tool descriptions
    state: proposed
    paths: ["src-tauri/src/mcp/**", "src/features/mcp/**"]
    protected: false
    use_cases: []
  D7:
    title: MCP activity is audited in a separate audit SQLite database with 90-day / 10,000-row retention and best-effort writes
    state: proposed
    paths: ["src-tauri/src/mcp/audit.rs", "src-tauri/src/db/**", "src/features/mcp/**"]
    protected: false
    use_cases: []
  D4:
    title: MCP server secrets live in the OS keychain, never in SQLite or logs
    state: proposed
    paths: ["src-tauri/src/mcp/**"]
    protected: false
    use_cases: []
  D5:
    title: Skills are a BentoBox library of SKILL.md folders served to every harness through list_skills and read_skill tools on the bentobox MCP server
    state: proposed
    paths: ["src-tauri/src/skills/**", "src/features/skills/**", "src-tauri/src/runner/orchestration.rs", "src-tauri/src/runner/mod.rs"]
    protected: false
    use_cases: []
---

# ADR-0085: MCP Catalog and Skills Across Harnesses

## Context
Users want extra tools (MCP servers) and reusable instructions (skills) in BentoBox sessions. They want them to work the same way on every harness: Claude, Codex, omp, agy and any later ACP agent. Today each harness has its own MCP config file and its own skills folder, or no skills support at all. A user who switches harness, or whose Team falls back to another harness (ADR-0011), loses their tools.

BentoBox already has a harness-neutral seam. Every ACP `session/new` takes an `mcp_servers` list, and the runner already attaches the `bentobox` orchestration server through it (`src-tauri/src/runner/mod.rs`, ADR-0012.D9). The runner only attaches it when the agent's `initialize` advertises `mcpCapabilities.http`.

ACP has no field for passing skills.

The official MCP Registry (`registry.modelcontextprotocol.io`) is run by the MCP project's registry working group, is permissively licensed (`github.com/modelcontextprotocol/registry`), and has a public REST API (`GET /v0/servers`) described by an OpenAPI spec. It stores metadata only: packages live on npm, PyPI or OCI registries. It is in preview, may break or reset data before GA, is not designed to be self-hosted, and does not vet quality.

## Decision

### D1: Catalog from the official MCP Registry
- The official MCP Registry is the only remote catalog source. BentoBox reads from it and does not fork or self-host it.
- Registry results are cached in SQLite with a `synced_at` time. The catalog works offline from the cache and shows "last synced" plus any sync error (no silent failure). A registry reset or schema change makes sync fail visibly and keeps the last good cache.
- A small Recommended list ships with the app and is shown above the registry results.
- **Add custom server** accepts a stdio command or an HTTP/SSE URL for servers not in the registry.
- Commercial aggregators (Smithery, Glama, mcp.so) are not used as data sources.

### D2: Attach through ACP to every harness
- At `session/new`, the runner sends every enabled server in `mcp_servers`, next to `bentobox`.
- Each server is checked against the agent's advertised `mcpCapabilities` (stdio is always supported; `http` and `sse` only when advertised). A server the harness cannot use is not sent, and the session shows it as skipped with the reason.
- The session shows which servers attached and which were skipped. BentoBox does not see MCP start failures inside the agent; when the agent reports a tool error, it shows up as normal tool activity.
- BentoBox never writes harness-native MCP config files (`~/.claude.json`, `~/.codex/config.toml`, and so on).

### D3: Scope and trust
- A server is installed once and enabled per scope: user (all sessions), project, or Team. A Sub-Agent gets the servers of its Team's scope, so cheap Sub-Agents do not inherit every tool by default.
- Installing a server shows its source (registry, Recommended or custom), package and exact run command, and needs explicit approval. A stdio server is local code with the user's permissions.
- A changed run command or package version after a registry sync needs approval again before the server is attached.

### D4: Secrets
- Env values and headers marked secret are stored in the OS keychain under a BentoBox service name and are read only when a session starts. SQLite stores only the key names.
- Secret values are masked in logs and events (ADR-0005).
- This does not change ADR-0004. Agent credentials stay agent-owned. These secrets belong to third-party tools that BentoBox launches, so no harness owns them.

### D5: Skills served over the bentobox MCP server
- A skill is a folder with a `SKILL.md` (frontmatter `name` and `description`) plus optional files. This is the same format several harnesses use natively.
- The library lives in the BentoBox app-data folder, with optional project skills in `<project>/.bentobox/skills/`. Project skills override user skills of the same name.
- The `bentobox` MCP server gains `list_skills` (name and description) and `read_skill` (the `SKILL.md` body, or a named file in the skill folder). A one-line note in the session instructions tells the agent that skills exist and how to load them.
- If a harness cannot take the `bentobox` server (no `mcpCapabilities.http`), the session shows that skills are unavailable for that harness.
- Writing skills into harness-native folders ("install natively") is out of scope and needs its own decision.

### D6: Trust layers
The registry proves who published a server, not that it is safe. The UI never labels a server "safe". It only shows facts.

**Source tier.** The install dialog always shows the tier:

| Tier | Meaning | Install |
|---|---|---|
| Recommended | Shipped with BentoBox, reviewed by us, version pinned | One click |
| Registry, verified | Namespace verified by the registry (GitHub login or the publisher's domain), and the package declares the same server name | Review the command, then approve |
| Custom | A command or URL the user typed in | Full review with a strong warning |

Registry entries that are deprecated or deleted are hidden from search. Installed servers in that state show a warning.

**Pin.**
- The exact package version is stored together with its integrity value: the npm or PyPI hash, or the OCI digest.
- `@latest` and version ranges are never run.
- An update shows a diff of the command, version and env, and needs approval again (D3).

**Env allowlist.**
- A server receives only the env keys it declares, plus keys the user adds explicitly. It never gets the user's shell env.
- Remote servers must use `https://`, and the UI always shows their domain.

**Tool inspection.**
- After approval, BentoBox starts the server once by itself and calls `tools/list`. The user sees each tool's name and description and can turn tools off.
- BentoBox stores a hash of the enabled tools' names, descriptions and input schemas.
- On each attach, BentoBox inspects again. If the hash changed, the server is not attached until the user approves the new tool list. This catches instructions hidden in tool descriptions and servers that change after approval.
- If inspection fails, the server is not attached, and the error is shown.

**Tool calls.** Tool calls still go through the harness's permission prompts and the ADR-0079 rules.

**Sandboxing.** Docker or OS sandboxing of stdio servers is deferred. The agent, not BentoBox, launches stdio servers, so sandboxing would need a wrapper command and its own decision.

### D7: Audit in a separate database
- MCP audit rows live in their own file: `audit.sqlite`, or `audit-dev.sqlite` in debug builds (following ADR-0071). They are not in the main database, because their growth is unbounded and hard to predict. If this file bloats or breaks, sessions, chats and projects keep working.
- The file follows ADR-0086.D1 (WAL, incremental auto_vacuum).
- **Recorded:** time, session, project, harness, server, tool, event, and version or hash. Events are `installed`, `approved`, `attached`, `skipped`, `tool_changed`, `disabled` and `tool_called`.
- **Never recorded:** tool arguments, results and secret values.
- **Retention.** Uses the MCP audit retention setting from ADR-0086.D5: a number of days or Never, default 90, plus a cap of the newest 10,000 rows. Cleanup and **Clean now** are on Settings → Data & Retention, which also has the audit History tab (ADR-0086.D4).
- **Corruption.** If `quick_check` fails at open, the file is renamed to `audit.corrupt-<UTC time>.sqlite`, a fresh file is created, and a banner says the audit history was reset.
- **Best-effort writes.** If an audit write fails (disk full, locked), the session continues, the status bar shows a warning, and the error goes to the diagnostic log.
- **`tool_called` coverage.** It is recorded only when the harness reports MCP tool calls in its ACP tool-call events with the server name. The audit History tab says when a harness does not.
- **Not tamper-proof.** The audit is for the user's own visibility, not compliance.

## Considered Options
- **Our own catalog service.** We would have to run it, curate it and keep it up to date. Rejected.
- **Commercial aggregators as a source.** Not fully open, with terms that can change. Rejected.
- **Writing each harness's native MCP config.** Needs an adapter per harness, drifts out of sync, and touches files the user owns. Rejected for D2.
- **Syncing skills into each harness's native skills folder.** Feels native where supported, but needs per-harness adapters and does nothing for harnesses without skills. Deferred, see D5.

## Consequences
- One catalog and one skill library work on every ACP harness with no per-harness code.
- The catalog depends on a registry that is still in preview. The cache and visible sync errors limit the damage.
- Agents must call `read_skill` themselves. A harness's own skills feature may trigger skills more reliably than an MCP tool.
- Tests must prove:
  - Servers are filtered by `mcpCapabilities`, and skipped servers are reported.
  - Secret values never reach SQLite or logs.
  - A changed run command blocks attachment until it is approved again.
  - A project skill overrides a user skill with the same name.
  - Registry sync failure keeps the cache and surfaces the error.
  - A server gets only its declared and user-added env keys.
  - A changed tool-description hash blocks attachment until approved.
  - `@latest` or a version range is refused.
  - Audit retention keeps at most 90 days and 10,000 rows.
  - A corrupt audit file is reset without affecting the main database.
  - A failed audit write does not stop a session.
