# AI Bot Teams Desktop App — Product Requirements Document

**Status:** Proposal; integrations and vendor capabilities require validation before implementation.  
**Product:** Cross-provider desktop workspace for coordinating coding agents  
**Platform:** Tauri desktop application

## 1. Summary

Build a desktop application that lets developers run and coordinate Claude Code, OpenAI Codex, Oh My Pi (`omp`), pi, OpenCode, and Google Antigravity (`agy`) from a unified workspace. The app uses the Agent Client Protocol (ACP) where a compatible agent provides it, and provider/tool-specific adapters or native command-line processes otherwise. It presents sessions, workspaces, agent activity, permissions, and usage information without implying that ACP provides subscription or account quota data.

The product is an orchestration and visibility layer, not a replacement for the agents' own models, credentials, policies, or safety mechanisms. Integration and feature availability vary by agent and version.

## 2. Problem and goals

Developers working across coding agents lack a single desktop view for starting work, comparing agent capabilities, coordinating independent tasks, reviewing changes, and understanding what usage information is actually available. A common UI should reduce operational friction while preserving each agent's native behavior and security boundaries.

### Goals

- Launch and manage supported agents from one Tauri desktop application.
- Provide consistent session, task, and workspace views over ACP and explicitly documented adapters.
- Support parallel work with clear repository/worktree isolation and reviewable outputs.
- Show trustworthy session/context usage when an agent reports it, and clearly distinguish it from provider-account quota.
- Make permissions, approvals, authentication ownership, and integration limitations visible.

### Non-goals

- Reimplement agent reasoning, model APIs, vendor authentication, or agent-native permission systems.
- Promise equivalent capabilities across all agents or support every CLI command in the first release.
- Infer or estimate account quota, remaining subscription allowance, billing, or reset times from token counts, model limits, or activity.
- Silently bypass approval policies or sandbox restrictions.

## 3. Target users and core workflows

**Primary user:** software developer using multiple coding agents locally, often across repositories and parallel tasks.

1. **Connect an agent:** select an installed supported agent, inspect detected version/capabilities, authenticate through that agent's documented flow, then confirm workspace access and permissions.
2. **Start a task:** select repository/worktree, choose agent, enter task, review effective permission/sandbox mode, and start a session. The UI identifies whether the connection is ACP-native or adapter-backed.
3. **Coordinate work:** create a parent task with independent subtasks assigned to different agent sessions; observe status and outputs; provide explicit handoffs; review conflicts before merging changes.
4. **Inspect and resume:** reopen session history where supported, inspect tool/activity events and changed files, and resume through the agent's supported session mechanism. Unsupported resume is shown as unavailable, not simulated.
5. **Review usage:** inspect reported session/context usage when supported. Account subscription quota is shown only when a verified provider-specific integration supplies authoritative structured data; otherwise display **Unavailable**.
6. **Approve actions:** respond to tool/file/terminal permission requests in context, with clear scope and persistent indication of granted access.

## 4. Product requirements

### 4.1 Agent integrations

A capability registry shall record per agent and detected version: transport (ACP/native adapter), launch/configuration method, session lifecycle, event support, tool permission support, cancellation, resume/history, usage/context reporting, and known limitations. Capabilities must be discovered or declared per integration rather than assumed uniformly. An unsupported capability is disabled or labeled unavailable.

| Agent | Integration approach | Product requirement / caveat |
|---|---|---|
| Claude Code | ACP if a supported Claude ACP server/bridge is available; otherwise documented Claude Code command/adapter integration | Do not assume ACP exposes account quota. Do not claim ACP forwards Claude SDK usage fields until verified against the actual server and versions. |
| OpenAI Codex | ACP-compatible implementation where available; otherwise documented Codex CLI/native command integration | Authentication and features are owned by the installed Codex tooling; detect actual supported capabilities. |
| Oh My Pi (`omp`) | ACP where supported; otherwise `omp` native command integration | Preserve omp's own agent/model configuration; do not infer capabilities from other ACP clients. |
| pi | ACP where supported; otherwise pi native command integration | Treat extensions and provider configuration as installation-specific; surface detected support only. |
| OpenCode | ACP where supported; otherwise OpenCode native command integration | Preserve its provider/model and permission behavior; show unsupported operations explicitly. |
| Google Antigravity (`agy`) | Native ACP: the installed `agy` binary runs its own `agy acp` stdio server; no adapter package | Verified against `agy` 1.5.23: `session/new` advertises modes, models and thought-level effort; edits request permission; `-32000` when signed out. Its `_meta.antigravity.tier` is subscription tier metadata, never account quota or remaining allowance. Authentication stays with `agy` (`agy acp --login`); BentoBox stores no Google credentials. |

The table describes integration strategies, not a claim that every named agent currently ships an ACP server or exposes all listed functions. Before implementation, validate current official docs and release/version support. The app must not bundle an undocumented protocol shim while presenting it as native ACP.
**Running agents:**
- An approved plan task starts an ACP agent in its own worktree, with live progress in the agent detail view.
- Users can allow or deny each permission request, stop a running agent, and queue a steering message; Pause and Take over are not part of this requirement.
- Users can start a single-task plan for a chosen harness from the composer.
- Users can pick the harness, model and effort for a session from one composer popover, search models across harnesses, and keep favorite model and effort combinations (ADR-0024).
- Users can set a custom executable path for any harness, validated before it is saved (ADR-0025).
- Harnesses in scope are Oh My Pi, OpenCode, Claude Code, and Codex; Claude Code and Codex use adapters.

### 4.2 Usage and quota semantics

The UI and data model must distinguish:

- **Session/context usage:** per-session input/output tokens, context-window occupancy, or other usage values actually reported by an agent. Values carry source, timestamp, units, and support status. Context-window occupancy is not subscription quota.
- **Provider account quota:** remaining subscription/API allowance, rate limits, billing balance, and reset time. These are separate provider account facts, not derivable from ACP session events or token counts.

ACP does not guarantee account quota reporting. If no authoritative integration reports a field, display **Unavailable** (with an optional concise reason such as “not provided by this agent”), never an estimated percentage, extrapolation, or fabricated reset time. Do not treat absence as zero.

Claude Code's Claude Agent SDK documents an experimental structured `/usage` report. It may provide richer usage information through the SDK, but it is not a general ACP guarantee or proof of account-quota availability. Availability and meaning can depend on SDK/CLI version, authentication mode, and provider/account path. Mark the feature experimental, version-gate it, capture provenance, and only expose fields whose semantics are documented and verified for the active combination. Whether a Claude ACP server forwards the SDK's structured usage event/data is **unverified**; do not claim or depend on forwarding until tested against named server and client versions. If optional integration is not configured or cannot authenticate, show the relevant fields as unavailable.

Provider-specific usage integrations are optional, isolated additions. They must use official, authorized interfaces, disclose required scopes/credentials, handle unsupported auth/version combinations as unavailable, and never block core agent sessions. Do not scrape private endpoints or request credentials outside the provider's documented flow.

### 4.3 Coordination and workspace isolation

- Support a task board/tree with queued, running, waiting-for-approval, completed, failed, and cancelled states; each item links to its agent session and workspace.
- Allow explicit handoff of user-approved task context and results between sessions. Do not silently share secrets, full conversation histories, or credentials across agents.
- Parallel changes to one repository must use separate git worktrees or another explicit isolated checkout. Show branch/path ownership and prevent accidental concurrent writes into a shared working tree when isolation is requested.
- Worktree creation, cleanup, branch naming, uncommitted user changes, and merge/rebase actions require transparent status and safeguards. Never discard or overwrite user changes automatically.
- A user can inspect diffs and decide how to integrate results. Coordination is not a guarantee that agents' changes compose or pass tests.

### 4.4 Permissions and sandboxing

- Display the effective agent permission mode and any app-level workspace boundary before launch and during the session.
- Preserve native agent confirmation and sandbox behavior; route approval requests without weakening them. Where native ACP permission requests are unavailable, the UI must not imply that an app prompt enforces an equivalent sandbox.
- Make filesystem, terminal, network, and external-tool access explicit where the integration exposes it. Do not claim to restrict a process more tightly than the OS/agent configuration actually does.
- Treat agent output, repository content, and tool results as untrusted input. Keep credentials in OS-protected storage where practical; never include them in task handoffs, logs, or telemetry.

### 4.5 Authentication

Authentication remains owned by the relevant agent/provider unless a documented provider integration is explicitly enabled. Prefer launching the tool's official login/device flow and avoid copying credentials into application settings. Detect and explain missing/expired authentication where the tool exposes a reliable signal; otherwise link to the agent's own troubleshooting. Never claim a single sign-on session is shared across agents. Optional quota integrations must clearly describe additional authentication and permissions separately from agent authentication.

### 4.6 Architecture

- **Tauri shell:** native desktop lifecycle, OS integrations, and a narrowly scoped Rust backend; frontend consumes typed application commands/events.
- **Integration manager:** discovers configured executables and versions, starts/stops child processes, tracks health, and maps only supported features into a normalized capability description.
- **ACP transport:** protocol client for compatible agents, with session/event handling and protocol permission requests. ACP is a transport/interface, not a provider quota authority.
- **Native adapters:** per-agent process/command adapters for agents or functions not available through ACP. Each adapter declares its supported operations and owns version-sensitive parsing; no universal fake ACP feature layer.
- **Session and coordination service:** session metadata, task dependencies, explicit context handoffs, workspace association, and event provenance. Persist locally with clear retention controls.
- **Workspace service:** repository detection and isolated worktree operations with non-destructive defaults and explicit user confirmation for risky git operations.
- **Usage service:** typed, provenance-bearing session/context usage from agent reports; separate optional provider account connectors. Missing data remains unavailable.
- **Frontend:** agent/session/task views, approval surfaces, capability and limitation indicators, diffs, and usage distinctions.

All cross-boundary data should be typed and versioned. Process execution and filesystem access should be constrained to user-selected workspaces and documented integration requirements. Diagnostic logs must redact secrets and make retention configurable.

### 4.7 Distribution and operations

Package desktop builds using Tauri's supported signing/notarization and platform packaging paths for the initially selected operating systems. The app depends on separately installed agent CLIs unless a specific distribution agreement and technical design supports bundling them; it must clearly report missing executables and supported version ranges. Provide signed updates through a trusted channel, disclose platform permissions, and document that third-party agent/provider terms and availability apply. Keep update and telemetry behavior opt-in/transparent; no task content or credentials in telemetry.

## 5. Acceptance criteria

1. A user can discover a supported installed agent, see its detected version and integration type, launch a session in a selected workspace, and see clear failure feedback when unavailable.
2. The app reports per-agent capabilities and never presents unsupported ACP/native operations as available.
3. Users can manage task status and hand off selected context explicitly across sessions; parallel repository tasks can use separate worktrees without writing into one shared checkout.
4. Permission requests and effective integration permission mode are visible; the application does not claim an app-level prompt replaces an agent/OS sandbox.
5. Session/context metrics are labeled distinctly from provider account quota and include provenance/time when reported.
6. With no verified quota source, quota fields show **Unavailable**, never an estimate or inferred zero.
7. The Claude SDK experimental `/usage` path is optional and version/auth-aware; tests or validation must establish the precise supported combinations. UI and documentation explicitly state that Claude ACP structured quota forwarding is unverified until demonstrated for named versions.
8. Optional provider quota connectors can be absent or fail without preventing normal agent sessions; unsupported credentials/version/interface yields unavailable data.
9. Authentication stays within documented agent/provider flows; secrets are not exposed in logs or cross-agent task handoffs.
10. Users can inspect outputs/diffs and no worktree cleanup, merge, or destructive repository action silently removes user data.
11. Distribution documentation identifies supported OS/agent versions, installation prerequisites, signing/update approach, and third-party dependencies.
12. A task started from an approved plan reaches Review with its events visible, and Stop ends it.

## 6. Open questions / validation before build

- Which OS platforms and minimum versions are in the initial release?
- For each agent/version, what official ACP server or native CLI interface is currently supported, and which lifecycle/events/permission features are exposed?
- Does any Claude ACP server forward Claude SDK's experimental structured `/usage` data, under which authentication modes and versions? This is presently unverified.
- Which provider account-quota interfaces are official, authorized, and sufficiently stable to support as optional connectors?
- Which local persistence, retention, telemetry, and update defaults meet product and privacy expectations?
- Which sandbox guarantees are available on each target OS and integration, beyond the agent's own controls?

## 7. Source links

These are primary project/protocol documentation starting points, not evidence that every integration or capability listed above is available in every version. Validate live documentation and exact version behavior during technical discovery.

- Agent Client Protocol: https://agentclientprotocol.com/
- ACP GitHub specification: https://github.com/agentclientprotocol/agent-client-protocol
- Tauri documentation: https://tauri.app/
- Claude Agent SDK documentation: https://docs.anthropic.com/en/docs/claude-code/sdk
- Claude Code documentation: https://docs.anthropic.com/en/docs/claude-code/overview
- OpenAI Codex documentation: https://developers.openai.com/codex/
- Oh My Pi (`omp`) project: https://github.com/can1357/oh-my-pi
- pi project: https://github.com/badlogic/pi-mono
- OpenCode documentation: https://opencode.ai/docs/
- Google Antigravity CLI (`agy`): `agy help` and `agy acp --help` on the installed binary; ACP behavior recorded in [`research/agy-acp-integration.md`](research/agy-acp-integration.md)

## 8. Design feature use cases

Every row is one behavior from an approved design frame. Each frame's full behavior spec is in `docs/design/<frame>.md`, and its proposed decision record is the ADR in the Decision column. Rows whose data source is not yet built are listed as Open tasks in that ADR.

### Project Tree (shadcn) (`project-tree-shadcn`)

Spec: [`docs/design/project-tree-shadcn.md`](design/project-tree-shadcn.md)

| ID | Use case | Decision | Data source |
|---|---|---|---|
| TREE-1 | Browse projects and sessions | ADR-0027.D1, ADR-0052.D3 | project_tree and sessionGlyph (src/features/project/api.ts); runner:event (src/features/runner/api.ts) |
| TREE-2 | Add a project and understand sidebar status warnings | ADR-0027.D1, ADR-0052.D2, ADR-0052.D3 | addProjectFromPicker and projectAdd (src/features/project/api.ts) |
| TREE-3 | Open a new session draft; accept picker and dropped attachments before typing, preserve them when the draft becomes a session or while validation is pending, and reuse ADR-0048 validation | ADR-0027.D1, ADR-0048.D1, ADR-0048.D2, ADR-0052.D1, ADR-0052.D3, ADR-0052.D6 | createSession (src/features/session/api.ts) |
| TREE-4 | Search sessions | ADR-0027.D1 | none yet: needs session search and result navigation |
| TREE-5 | Navigate to team settings and use sidebar footer actions | ADR-0027.D1, ADR-0052.D3, ADR-0052.D4 | teamsList (src/features/teams/api.ts) |
| TREE-6 | Collapse and resize shell panels | ADR-0027.D2, ADR-0052.D4 | src/components/layout/geometry.ts and src/components/layout/keyboard.ts |
| TREE-7 | Restore responsive shell geometry | ADR-0027.D2 | src/components/layout/geometry.ts; settings API (src/features/settings/api.ts) |
| TREE-8 | Read chat and agent activity | ADR-0027.D3 | runner:event (src/features/runner/api.ts); src-tauri/src/runner/events.rs |
| TREE-9 | Respond to agent permission requests | ADR-0027.D3 | runnerRespondPermission (src/features/runner/api.ts); none yet: needs a permission-request diff view |
| TREE-10 | Compose and send a message | ADR-0027.D3 | startDirectRun (src/features/session/api.ts); runnerSend (src/features/runner/api.ts); src/features/session/composer.ts |
| TREE-11 | Pick a team or harness | ADR-0027.D3 | sessionSetTeam and sessionSetModel (src/features/session/api.ts); src/features/agent/api.ts; teamsList (src/features/teams/api.ts) |
| TREE-12 | Route a message inline | ADR-0027.D3 | src/features/routing/parser.ts; src/features/routing/suggest.ts; src/features/session/composer.ts |
| TREE-13 | Toggle worktree isolation | ADR-0027.D3 | setSessionWorktree (src/features/session/api.ts) |
| TREE-14 | Inspect GitHub issues and pull requests | ADR-0027.D4 | listGitHubIssues and listGitHubPullRequests (src/features/github/api.ts); none yet: needs issue and PR body, author, draft, mergeability and checks detail |
| TREE-15 | Open GitHub item in browser | ADR-0027.D4 | openGitHubUrl (src/features/github/api.ts) |
| TREE-16 | Act on GitHub inspector item | ADR-0027.D4 | none yet: needs GitHub mutation, issue-to-prompt, agent review and worktree removal actions |
| TREE-17 | Display harness and account status | ADR-0027.D5 | src/features/agent/api.ts; getSessionUsage and getAccountQuota (src/features/usage/api.ts); checkGitHubStatus (src/features/github/api.ts) |
| TREE-18 | See which sessions are running, planning, awaiting review, failed or done | ADR-0052.D5 | sessionGlyph (src/features/project/api.ts) |
| TREE-19 | Scan projects and sessions in a plain native list with the status at the right | ADR-0052.D7 | project_tree (src/features/project/api.ts) |
| TREE-20 | Keep long session lists short and return to recent sessions | ADR-0052.D8 | project_tree and project_unassigned_sessions (src/features/project/api.ts) |
| TREE-21 | See a session's open and merged pull requests in the sidebar | ADR-0052.D9 | project_tree pullRequests, from session_prs |

### Plan & Approve (variant) (`project-tree-plan-approve`)

Spec: [`docs/design/project-tree-plan-approve.md`](design/project-tree-plan-approve.md)

| ID | Use case | Decision | Data source |
|---|---|---|---|
| PLAN-1 | Render plan card and phase | ADR-0028.D1 | session_get_plan and Plan/PlanTask (src/features/session/api.ts, src/features/session/types.ts) |
| PLAN-2 | Choose a harness per task | ADR-0028.D2 | none yet: needs a per-task assignment picker wired to session_revise_plan and list_detected_harnesses |
| PLAN-3 | Revise the proposed plan | ADR-0028.D2 | none yet: needs orchestrator execution and a revision-request flow using session_revise_plan (src/features/session/api.ts) |
| PLAN-4 | Approve and build the displayed revision | ADR-0028.D3 | session_approve_plan (src/features/session/api.ts), runner_start (src/features/runner/api.ts) |
| PLAN-5 | Choose the composer harness | ADR-0028.D4 | list_detected_harnesses and agent_list_models (src/features/agent/api.ts), session_set_model (src/features/session/api.ts) |
| PLAN-6 | Navigate the project tree and settings | ADR-0028.D4 | project_tree and addProjectFromPicker (src/features/project/api.ts), session_list and session_create (src/features/session/api.ts) |
| PLAN-7 | Collapse the sidebar | ADR-0028.D4 | settings_get and settings_set (src/features/settings/api.ts) |
| PLAN-8 | Inspect GitHub issues and pull requests | ADR-0028.D4 | GitHub CLI wrappers (src/features/github/api.ts); none (example data) for the displayed issue and PR copy |
| PLAN-9 | Responsive and keyboard access | ADR-0028.D4 | none (layout behavior) |

### Agent Detail (`agent-detail`)

Spec: [`docs/design/agent-detail.md`](design/agent-detail.md)

| ID | Use case | Decision | Data source |
|---|---|---|---|
| AGENT-1 | Navigation and shell context switching | ADR-0029.D1 | session_list (src/features/session/api.ts) |
| AGENT-2 | Return to orchestrator view | ADR-0029.D1 | session_get_plan (src/features/session/api.ts) |
| AGENT-3 | Sub-agent lifecycle controls | ADR-0029.D2 | runner_stop (src/features/runner/api.ts) |
| AGENT-4 | Tool execution and diff inspection | ADR-0029.D3 | db_events (src-tauri/src/db/api.ts) |
| AGENT-5 | Switch inspector to diff tab from permission prompt | ADR-0029.D3 | db_events (src-tauri/src/db/api.ts) |
| AGENT-6 | Resolve pending permission request | ADR-0029.D2 | runner_respond_permission (src/features/runner/api.ts) |
| AGENT-7 | Steer sub-agent turn | ADR-0029.D2 | runner_send (src/features/runner/api.ts) |
| AGENT-8 | Inspector tab switching and details | ADR-0029.D3 | db_events (src-tauri/src/db/api.ts) |
| AGENT-9 | Live event log streaming and metrics updates | ADR-0029.D3 | onRunnerEvent (src/features/runner/api.ts) |

### Settings (`settings-teams`)

Spec: [`docs/design/settings-teams.md`](design/settings-teams.md)

| ID | Use case | Decision | Data source |
|---|---|---|---|
| TEAMS-1 | Workspace shell navigation | ADR-0030.D1 | none yet: sidebar visibility preference; project_list and project_sessions (src/features/project/api.ts) provide projects and sessions |
| TEAMS-2 | Navigate settings sections | ADR-0030.D1 | none (example data) |
| TEAMS-3 | Return to session | ADR-0030.D1 | none yet: previous session navigation state |
| TEAMS-4 | Generate and review team changes | ADR-0030.D2 | teams_generate_preview and teams_apply_generated (src/features/teams/api.ts) |
| TEAMS-5 | Edit role teams and fallback chains | ADR-0030.D2 | teams_list, teams_upsert, teams_delete and teams_set_default (src/features/teams/api.ts); runner events (src-tauri/src/runner/events.rs) |
| TEAMS-6 | General application preferences | ADR-0030.D3 | none yet: general preference registry, OS login integration and update channel settings; updater API exists in src/features/updater/api.ts |
| TEAMS-7 | Manage harness configuration | ADR-0030.D3 | none yet: harness enablement, per-model effort, concurrency and custom harness settings; harness_settings_list (src/features/harness-paths/api.ts) |
| TEAMS-8 | Routing and approval defaults | ADR-0030.D4 | none yet: approval settings and default-team UI integration; settings_get_all and settings_set (src/features/settings/api.ts) provide routing.default_effort and routing.unavailable_action |
| TEAMS-9 | GitHub settings | ADR-0030.D4 | none yet: GitHub settings persistence; GitHub API (src/features/github/api.ts) |
| TEAMS-10 | Worktree settings and cleanup | ADR-0030.D4 | none yet: worktree settings and settings-screen inventory/prune integration |
| TEAMS-11 | Search and record keybindings | ADR-0030.D4 | none yet: keybinding registry, conflict validation and persistence |

### Chat (`chat`)

Spec: [`docs/design/chat.md`](design/chat.md)

| ID | Use case | Decision | Data source |
|---|---|---|---|
| CHAT-1 | Session navigation and shell controls | ADR-0031.D1 | session_list (src/features/session/api.ts) |
| CHAT-2 | Grouped activity event disclosure | ADR-0031.D1 | fetchIncrementalEvents (src/features/agent-detail/timeline.ts) |
| CHAT-3 | Agent execution status and turn cancellation | ADR-0031.D1 | runner_stop (src/features/runner/api.ts) |
| CHAT-4 | Inline tool permission response | ADR-0031.D2 | runner_respond_permission (src/features/runner/api.ts) |
| CHAT-5 | Direct prompt composition and multi-turn send | ADR-0031.D3 | startDirectRun (src/features/session/api.ts), runner_send (src/features/runner/api.ts) |
| CHAT-6 | Harness and model selection menu | ADR-0031.D4 | list_detected_harnesses (src/features/agent/api.ts), agent_list_models (src/features/agent/api.ts) |
| CHAT-7 | Session execution mode selector | ADR-0031.D2 | runner_set_mode (src/features/runner/api.ts) |
| CHAT-8 | Concise replies toggle | ADR-0031.D3 | session_set_concise (src/features/session/api.ts) |
| CHAT-9 | Worktree isolation toggle | ADR-0031.D3 | session_set_worktree (src/features/session/api.ts) |
| CHAT-10 | Global keyboard shortcuts and composer focus | ADR-0031.D1 | none (example data) |
| CHAT-11 | Paste long text as a chip, send it inline or as a file, and preview it | ADR-0096.D1, ADR-0096.D2, ADR-0096.D3 | attachments (src/features/session/attachments.ts) |

- **CHAT-11.S1** Given the composer, when a paste exceeds 30 lines or 2,000 characters, then it appears as a chip and its full text is sent inline.
- **CHAT-11.S2** Given the composer, when a paste exceeds 20,000 characters, then it is saved as a file and sent as a path with a head and tail excerpt.
- **CHAT-11.S3** Given a paste chip in the composer or a sent message, when it is clicked, then the text opens in a preview.
- **CHAT-11.S4** Given a long paste, when its file cannot be written, then it stays an inline chip and the failure is shown.

| ID | Use case | Decision | Data source |
|---|---|---|---|
| CHAT-12 | Follow what the agent is doing in a turn | ADR-0057.D3, ADR-0057.D4 | onRunnerEvent (src/features/runner/api.ts) |

- **CHAT-12.S1** Given a running turn, when tools run, then one status line names the current step with its elapsed time and Stop.
- **CHAT-12.S2** Given a turn's status or summary line, when it is opened, then the latest steps show on a timeline with their status and duration, and a finished turn offers to show all of them.
- **CHAT-12.S3** Given a failed step, when the list is closed, then the failed step is still visible.
- **CHAT-12.S4** Given an agent that publishes a plan, when the turn renders, then its steps show as done, running or not started.

| ID | Use case | Decision | Data source |
|---|---|---|---|
| CHAT-13 | Run an agent's slash command from the chat | ADR-0020.D4 | runner_send (src/features/runner/api.ts) |

- **CHAT-13.S1** Given an agent that advertises a command, when the message starts with it, then the agent receives the message unchanged and runs the command.
- **CHAT-13.S2** Given a message starting with `/` that names no advertised command, when it is sent, then it goes as ordinary text and the chat says it was not run as a command.
- **CHAT-13.S3** Given a fresh agent session on a chat with history, when the first message is a command, then the history still reaches the agent with the next ordinary message.

### Composer picker (harness · model · effort) (`composer-picker`)

Spec: [`docs/design/composer-picker.md`](design/composer-picker.md)

| ID | Use case | Decision | Data source |
|---|---|---|---|
| PICK-1 | Composer harness, model, and effort trigger | ADR-0032.D1 | listDetectedHarnesses (src/features/agent/api.ts), agentListModels (src/features/agent/api.ts) |
| PICK-2 | Left pane harness and favorites category navigation | ADR-0032.D1 | listDetectedHarnesses (src/features/agent/api.ts), agentListModels (src/features/agent/api.ts) |
| PICK-3 | Cross-harness model search filter | ADR-0032.D1 | agentListModels (src/features/agent/api.ts) |
| PICK-4 | Model selection and keyboard navigation | ADR-0032.D1 | sessionSetModel (src/features/session/api.ts) |
| PICK-5 | Off-canvas effort level flyout | ADR-0032.D2 | sessionSetEffort (src/features/session/api.ts), runnerSetEffort (src/features/runner/api.ts) |
| PICK-6 | Favorite model star toggle and persistence | ADR-0032.D3 | favoriteAdd, favoriteRemove, favoritesList (src/features/favorites/api.ts) |
| PICK-7 | Harness settings navigation shortcut | ADR-0032.D4 | harnessSettingsList (src/features/harness-paths/api.ts) |
| PICK-8 | Prompt composition and direct run dispatch | ADR-0032.D1 | startDirectRun (src/features/session/api.ts) |
| PICK-9 | Composer session mode selector | ADR-0032.D4 | none yet: needs session mode config binding in src/features/session/api.ts |
| PICK-10 | Concise replies toggle switch | ADR-0032.D4 | sessionSetConcise (src/features/session/api.ts) |
| PICK-11 | Git worktree isolation toggle switch | ADR-0032.D4 | setSessionWorktree (src/features/session/api.ts) |

### Settings · Harnesses (executable path) (`settings-harnesses`)

Spec: [`docs/design/settings-harnesses.md`](design/settings-harnesses.md)

| ID | Use case | Decision | Data source |
|---|---|---|---|
| HARN-1 | Harness card and detection status display | ADR-0033.D1 | harnessSettingsList (src/features/harness-paths/api.ts) |
| HARN-2 | Executable path input and validation | ADR-0033.D2 | harnessPathSet (src/features/harness-paths/api.ts) |
| HARN-3 | Browse executable via file picker | ADR-0033.D2 | open (@tauri-apps/plugin-dialog via src/features/settings/HarnessesSection.tsx) |
| HARN-4 | Reset executable path to auto-detection | ADR-0033.D2 | harnessPathClear (src/features/harness-paths/api.ts) |
| HARN-5 | Advanced adapter launcher path configuration | ADR-0033.D3 | harnessPathSet / harnessPathClear (src/features/harness-paths/api.ts) |
| HARN-6 | Settings navigation and session return links | ADR-0033.D4 | none (example data) |
| HARN-7 | Authentication status display and live refresh | ADR-0033.D1 | getAuthStatus (src/features/auth/api.ts) |
| HARN-8 | Composer model and effort catalog cache invalidation | ADR-0033.D2 | onHarnessesChanged (src/features/settings/HarnessesSection.tsx) |

### Antigravity harness (`agy-acp`)

Research: [`docs/research/agy-acp-integration.md`](research/agy-acp-integration.md). Decision record: [ADR-0045](adr/0045-agy-acp-harness.md). Verified against `agy` 1.5.23.

| ID | Use case | Decision | Data source |
|---|---|---|---|
| AGY-1 | Detect the installed `agy` binary and show its version and readiness beside the other harnesses | ADR-0045.D1 | listDetectedHarnesses (src/features/agent/api.ts); harnessSettingsList (src/features/harness-paths/api.ts) |
| AGY-2 | Start and resume a session over `agy acp` and send prompts on it | ADR-0045.D1 | startDirectRun (src/features/session/api.ts); src-tauri/src/runner/mod.rs |
| AGY-3 | Choose an executable path for `agy` and reset it to PATH detection | ADR-0045.D1 | harnessPathSet / harnessPathClear (src/features/harness-paths/api.ts) |
| AGY-4 | Pick an `agy` model and thought level from what the agent advertises | ADR-0045.D1 | agentListModels (src/features/agent/api.ts) |
| AGY-5 | Answer `agy`'s edit and command permission requests, and select one of its modes | ADR-0045.D2 | runnerRespondPermission, runnerSetMode (src/features/runner/api.ts) |
| AGY-6 | Sign in through `agy`'s own flow and see that a signed-out agent needs sign-in | ADR-0045.D3 | authLogin (src/features/auth/api.ts); model probe readiness in StatusBar (src/components/layout/StatusBar.tsx) |
| AGY-7 | Configure `agy` enablement, default effort and concurrency with the other harnesses | ADR-0045.D4 | settingsGet/settingsSet (src/features/settings/api.ts) |

### Chat v2 · Markdown, hidden activity, pinned permission (`chat-v2`)

Spec: [`docs/design/chat-v2.md`](design/chat-v2.md)

| ID | Use case | Decision | Data source |
|---|---|---|---|
| CHAT2-1 | Navigation and shell session management | ADR-0034.D1 | listSessions (src/features/session/api.ts) |
| CHAT2-2 | Markdown rendering with code blocks, tables, and copy | ADR-0034.D2 | onRunnerEvent (src/features/runner/api.ts) |
| CHAT2-3 | Quiet turn activity summary and show-activity toggle | ADR-0034.D3 | onRunnerEvent (src/features/runner/api.ts) |
| CHAT2-4 | Composer message drafting and multi-turn sending | ADR-0034.D1 | runnerSend (src/features/runner/api.ts) |
| CHAT2-5 | Inline route chip removal and unknown model warning | ADR-0034.D4 | agentListModels (src/features/agent/api.ts) |
| CHAT2-6 | Pinned permission approval and in-flight decision locking | ADR-0034.D5 | runnerRespondPermission (src/features/runner/api.ts) |
| CHAT2-7 | Scroll management and jump to latest button | ADR-0034.D1 | none (example data) |
| CHAT2-8 | Top-level recoverable error banner and retry action | ADR-0034.D1 | none yet: needs session error recovery endpoint |
| CHAT2-9 | Worktree switch and non-git disability tooltip | ADR-0034.D4 | project_list (src/features/project/api.ts) |
| CHAT2-10 | Mode and harness picker dropdown menus | ADR-0034.D4 | runnerSetMode (src/features/runner/api.ts) |
| CHAT2-11 | Status bar session-level token and multi-currency cost totals | ADR-0063.D1 | getSessionUsage (src/features/usage/api.ts) |
| CHAT2-12 | Animated live tool-activity line while an agent works | ADR-0053.D1 | onRunnerEvent (src/features/runner/api.ts) |
| CHAT2-13 | Stop the main agent or a running sub-agent from the chat | ADR-0053.D1 | runnerStop (src/features/agent-detail/AgentDetailView.tsx) |
| CHAT2-14 | See which files an agent changed, with line counts and diff, in the chat and the agent rail | ADR-0053.D2 | changedFiles (src/features/session/changes.ts) |
| CHAT2-15 | Keep a stopped or finished agent visible in the rail with its status and changes until dismissed | ADR-0053.D2 | activeAgents (src/features/session/AgentRail.tsx) |

### Agent progress panel (`agent-progress`)

Spec: [`docs/design/agent-progress.md`](design/agent-progress.md)

| ID | Use case | Decision | Data source |
|---|---|---|---|
| PROG-1 | Agent identity and live current work | ADR-0035.D1 | dbEvents (src-tauri/src/db/api.ts), onRunnerEvent (src/features/runner/api.ts), session task data (src/features/session/types.ts) |
| PROG-2 | Agent-authored plan and fallback | ADR-0035.D1 | none yet: needs ACP SessionUpdate::Plan persisted and delivered through src-tauri/src/runner/events.rs and dbEvents (src-tauri/src/db/api.ts) |
| PROG-3 | Grouped steps and full tool output | ADR-0035.D2 | none yet: needs reliably recorded per-tool start and finish times; tool_call events and output from src-tauri/src/runner/events.rs via dbEvents (src-tauri/src/db/api.ts) |
| PROG-4 | Per-file changes and diffs | ADR-0035.D2 | none yet: needs per-file unified diff content and line counts; file_changed events from src-tauri/src/runner/events.rs currently contain only paths |
| PROG-5 | Task usage breakdown | ADR-0035.D3 | getSessionUsage (src/features/usage/api.ts), task mapping in src/features/agent-detail/timeline.ts |
| PROG-6 | Raw event log | ADR-0035.D3 | dbEvents (src-tauri/src/db/api.ts), onRunnerEvent (src/features/runner/api.ts) |
| PROG-7 | Confirm stopping an agent | ADR-0035.D4 | runnerStop (src/features/runner/api.ts), session task status (src/features/session/types.ts) |
| PROG-8 | Open agent worktree in editor | ADR-0035.D4 | none yet: needs a command to open the task worktree in the configured editor; worktree paths from src/features/workspace/api.ts |
| PROG-9 | Panel accessibility, responsive layout and persistence | ADR-0035.D1 | dbEvents (src-tauri/src/db/api.ts), onRunnerEvent (src/features/runner/api.ts) |

### GitHub issue & PR detail (`github-detail`)

Spec: [`docs/design/github-detail.md`](design/github-detail.md)

| ID | Use case | Decision | Data source |
|---|---|---|---|
| GH-1 | Search issues and pull requests | ADR-0036.D1 | none yet: needs server-side search parameter in gh_list_issues and gh_list_prs (src-tauri/src/github/mod.rs); listGitHubIssues, listGitHubPullRequests (src/features/github/api.ts) |
| GH-2 | Toggle issue and pull request view | ADR-0036.D1 | listGitHubIssues, listGitHubPullRequests (src/features/github/api.ts) |
| GH-3 | Filter by state and assignee | ADR-0036.D1 | checkGitHubStatus (src/features/github/api.ts); none yet: needs state and assignee filter options in gh_list_issues and gh_list_prs (src-tauri/src/github/mod.rs) |
| GH-4 | Select item and view detail navigation | ADR-0036.D2 | none yet: needs gh_get_issue_detail and gh_get_pr_detail in src-tauri/src/github/mod.rs; currently only number, title, state, url returned by listGitHubIssues / listGitHubPullRequests (src/features/github/api.ts) |
| GH-5 | List load error retry | ADR-0036.D1 | checkGitHubStatus, listGitHubIssues, listGitHubPullRequests (src/features/github/api.ts) |
| GH-6 | Expand and collapse older comments | ADR-0036.D2 | none yet: needs comments array in gh_get_issue_detail and gh_get_pr_detail (src-tauri/src/github/mod.rs) |
| GH-7 | Generated prompt preview | ADR-0036.D3 | none yet: needs issue and PR body, labels, and changed files from gh_get_issue_detail / gh_get_pr_detail in src-tauri/src/github/mod.rs |
| GH-8 | Start session from issue or pull request | ADR-0036.D3 | none yet: needs session creation with pre-populated multi-modal context (body, labels, files) via src/features/session/api.ts and src-tauri/src/session/mod.rs |
| GH-9 | Use issue or pull request as composer prompt | ADR-0036.D3 | onUseAsPrompt (src/features/github/GitHubPanel.tsx) |
| GH-10 | Check out pull request branch | ADR-0036.D3 | none yet: needs git branch checkout command in src-tauri/src/workspace/mod.rs or gh pr checkout bridge |
| GH-11 | Open issue or pull request in external browser | ADR-0036.D3 | openGitHubUrl (src/features/github/api.ts) |
| GH-12 | Bounded timeout runner and async command handling | ADR-0036.D4 | none yet: needs B3 spawn_blocking and bounded runner with timeout in src-tauri/src/github/mod.rs |
| GH-13 | GitHub panel keyboard navigation and persistence | ADR-0036.D4 | src/features/github/GitHubPanel.tsx |
| GH-14 | Open an issue or pull request in its own tab | ADR-0041.D1 | getGitHubDetail (src/features/github/api.ts) |
| GH-15 | Browse the list from a `+` tab, and close and switch tabs with mouse and keyboard | ADR-0041.D1 | listGitHubIssues, listGitHubPullRequests (src/features/github/api.ts) |
| GH-16 | Open same-repository issue and pull request links from chat and sub-agent messages in a tab | ADR-0041.D2 | getGitHubRepoName (src/features/github/api.ts); gh_repo_name (src-tauri/src/github/mod.rs) |
| GH-17 | Restore the open GitHub tabs of a session | ADR-0041.D3 | localStorage `bentobox:github:tabs:<sessionId>` (src/features/github/tabs.ts) |
| GH-18 | Merge an open pull request from its tab with merge, squash or rebase after confirming | ADR-0043.D1 | mergeGitHubPullRequest (src/features/github/api.ts); gh_merge_pr (src-tauri/src/github/mod.rs) |
| GH-19 | A failed merge shows the GitHub error and keeps the method panel open | ADR-0043.D1 | gh_merge_pr (src-tauri/src/github/mod.rs) |
| GH-20 | Disallowed merge methods are disabled, and conflicts block the merge | ADR-0043.D2 | getGitHubMergeMethods (src/features/github/api.ts); gh_repo_merge_methods (src-tauri/src/github/mod.rs) |
| GH-21 | Merge status (checks, review, conflicts) and the merge action stay visible below the scrolling pull request body | ADR-0043.D3 | statusCheckRollup, reviewDecision, mergeable (src/features/github/api.ts) |
| GH-22 | Merge with a split button: the label is the current method, a dropdown picks merge, squash or rebase, and the last choice is remembered | ADR-0043.D4 | localStorage `bentobox:github:merge-method` (src/features/github/mergeMethod.ts); getGitHubMergeMethods (src/features/github/api.ts) |

### Onboarding, dialogs & states (`onboarding-and-dialogs`)

Spec: [`docs/design/onboarding-and-dialogs.md`](design/onboarding-and-dialogs.md)

| ID | Use case | Decision | Data source |
|---|---|---|---|
| ONB-1 | First-run onboarding project addition | ADR-0037.D1 | addProjectFromPicker (src/features/project/api.ts) |
| ONB-2 | Detected harnesses status chips and settings navigation | ADR-0037.D1 | listDetectedHarnesses (src/features/agent/api.ts) |
| ONB-3 | Delete team confirmation modal dialog | ADR-0037.D2 | teamsDelete (src/features/teams/api.ts) |
| ONB-4 | Stop agent execution confirmation modal dialog | ADR-0037.D2 | runnerStop (src/features/runner/api.ts) |
| ONB-5 | Placeholder skeleton loaders for tree, chat, and agent panels | ADR-0037.D3 | projectTree (src/features/project/api.ts) |
| ONB-6 | Accessible sidebar toggle control with tooltip | ADR-0037.D4 | settingsGet / settingsSet (src/features/settings/api.ts) |
| ONB-7 | Keyboard shortcuts cheat sheet modal dialog | ADR-0037.D4 | none (static shortcuts manifest) |
| ONB-8 | Model favorite toggle with accessible labeling | ADR-0037.D4 | favoriteAdd / favoriteRemove (src/features/favorites/api.ts) |
| ONB-9 | Universal ⌘K command palette and full-text search | ADR-0037.D5 | none yet: needs session full-text search command in src-tauri/src/session/ |
| ONB-10 | Desktop system notifications for agent permission requests | ADR-0037.D6 | none yet: needs desktop notification dispatch for ACP permission requests in src-tauri/src/runner/ |
| ONB-11 | Session row context action menu (Rename, Archive, Delete) | ADR-0037.D6 | none yet: needs session_rename, session_archive, session_delete in src-tauri/src/session/ |
| ONB-12 | Project row context action menu (Remove from BentoBox) | ADR-0037.D6 | projectRemove (src/features/project/api.ts) |
| ONB-13 | Global keyboard shortcuts registration and dispatch | ADR-0037.D4 | none (global browser keyboard event dispatch) |

### Plan editing, worktrees & handoff (`plan-and-worktree`)

Spec: [`docs/design/plan-and-worktree.md`](design/plan-and-worktree.md)

| ID | Use case | Decision | Data source |
|---|---|---|---|
| WT-1 | Navigation and shell context | ADR-0038.D1 | project_tree (src/features/project/api.ts) |
| WT-2 | Worktree popover toggle | ADR-0038.D2 | list_worktrees (src/features/workspace/api.ts) |
| WT-3 | Worktree diff inspection | ADR-0038.D2 | none yet: needs worktree_diff backend command in src-tauri/src/workspace/mod.rs |
| WT-4 | Merge worktree into main | ADR-0038.D2 | none yet: needs merge_worktree backend command in src-tauri/src/workspace/mod.rs |
| WT-5 | Open worktree in editor | ADR-0038.D2 | none yet: needs open_worktree_in_editor in src-tauri/src/workspace/mod.rs |
| WT-6 | Discard worktree | ADR-0038.D2 | remove_worktree (src/features/workspace/api.ts) |
| WT-7 | Project default settings, incl. worktree Source branch and dirty-checkout warning | ADR-0038.D3, ADR-0065.D1, ADR-0065.D2 | none yet: needs project_settings_get/set in src-tauri/src/settings/mod.rs and src/features/settings/api.ts |
| WT-8 | Plan task editing | ADR-0038.D4 | session_propose_plan (src/features/session/api.ts) |
| WT-9 | Plan revision request | ADR-0038.D4 | session_revise_plan (src/features/session/api.ts) |
| WT-10 | Plan approval and build execution | ADR-0038.D4 | session_approve_plan (src/features/session/api.ts) |
| WT-11 | Task handoff dialog and prompt renderer | ADR-0038.D5 | render_handoff (src/features/handoff/api.ts) |
| WT-12 | Completed task agent drill-down | ADR-0038.D1 | runner_get_events (src/features/runner/api.ts) |
| WT-13 | Explicitly confirm adoption of a legacy or interrupted task worktree after ownership, identity, revision, and activity checks | ADR-0038.D6 | see [WT-13 behavior](design/plan-and-worktree.md#wt-13-explicit-worktree-adoption) |

### Simplified UI (all frames)

Decision record: [ADR-0040](adr/0040-simplified-ui.md). Visual reference: the 12 updated frames in `.design/frames/`. Owner decision: no Ask, Plan, Build or Review modes in chat.

| ID | Use case | Decision | Data source |
|---|---|---|---|
| SIMP-1 | Open the GitHub panel only on demand; it starts collapsed at every width | ADR-0040.D1 | layout.right_collapsed setting (src/features/settings/api.ts) |
| SIMP-2 | First run shows only the welcome card until a project is added | ADR-0040.D3 | project_tree (src/features/project/api.ts) |
| SIMP-3 | Top bar shows breadcrumb and branch; the worktree chip appears only when the session uses a worktree | ADR-0040.D1 | list_worktrees (src/features/workspace/api.ts) |
| SIMP-4 | Compose with model picker, overflow menu and Send; no plan modes or mode dropdown | ADR-0040.D2 | session_set_model, setSessionWorktree, toggleSessionConcise (src/features/session/api.ts) |
| SIMP-5 | Each setting has one home (worktree, project defaults, team) | ADR-0040.D4 | settings_get/settings_set (src/features/settings/api.ts); none yet: needs a Project settings dialog from the project context menu |
| SIMP-6 | Status bar shows one readiness indicator, and usage only during a session | ADR-0040.D1 | src/components/layout/StatusBar.tsx data sources |
| SIMP-7 | Settings has five sections: General, Agents, Teams & routing, GitHub, Advanced | ADR-0040.D4 | src/features/settings/SettingsView.tsx |
| SIMP-8 | Agent detail shows only working controls | ADR-0040.D5 | runner stop (src/features/runner/api.ts) |
| SIMP-9 | Multi-step work appears as an inline plan card with Run plan, Edit and Dismiss, then per-step progress and Stop | ADR-0040.D2 | session_get_plan, session_revise_plan, session_approve_plan (src/features/session/api.ts) |
| SIMP-10 | Type sizes come from DESIGN.md tokens (`text-meta`, `text-label`) | ADR-0040.D6 | scripts/design-tokens.ts |

### Atlassian (Jira) Integration (`atlassian-settings`, `atlassian-sidebar`, `atlassian-error`)

Specs: [`docs/design/atlassian-settings.md`](design/atlassian-settings.md), [`docs/design/atlassian-sidebar.md`](design/atlassian-sidebar.md), [`docs/design/atlassian-error.md`](design/atlassian-error.md). Decision record: [ADR-0095](adr/0095-atlassian-jira-rest-integration.md).

| ID | Use case | Decision | Data source |
|---|---|---|---|
| ATL-1 | Close Atlassian settings and return to session | ADR-0095.D1 | navigation |
| ATL-2 | View Jira connection status, account email, and site URL | ADR-0095.D1 | `GET /rest/api/3/myself` |
| ATL-3 | Test saved Atlassian credentials and view latency/result | ADR-0095.D1 | `GET /rest/api/3/myself` |
| ATL-4 | Disconnect Atlassian account and remove token from OS keychain | ADR-0095.D1 | OS keychain delete |
| ATL-5 | Hide credential form when connected; reveal via Edit connection, verify on save, and re-collapse | ADR-0095.D1 | `GET /rest/api/3/myself` + OS keychain |
| ATL-6 | Switch deployment type between Jira Cloud (API token) and Data Center (PAT) | ADR-0095.D1 | local setting |
| ATL-7 | Open Atlassian API token creation page in browser | ADR-0095.D1 | `https://id.atlassian.com/manage-profile/security/api-tokens` |
| ATL-8 | Toggle visibility of masked API token / PAT input | ADR-0095.D1 | UI state |
| ATL-9 | Configure default project key, dynamically fetched workflow statuses (with `statusCategory` fallback), optional custom JQL, and toggle switches | ADR-0095.D2 | `GET /rest/api/3/project/{key}/statuses` + settings store |
| ATL-10 | Navigate to Settings → Atlassian from sidebar | ADR-0095.D3 | navigation |
| ATL-11 | Toggle Jira right sidebar visibility | ADR-0095.D3 | UI state |
| ATL-12 | Open inline Jira issue key link from chat in a sidebar tab | ADR-0095.D3 | `GET /rest/api/3/issue/{key}` |
| ATL-13 | Manage multi-tab Jira list and issue detail tabs per session | ADR-0095.D3 | session UI state |
| ATL-14 | Switch between Jira list and opened issue detail tabs | ADR-0095.D3 | UI state |
| ATL-15 | Bypass cache and refresh Jira list or issue detail | ADR-0095.D2 | Jira REST API |
| ATL-16 | Search issues by keyword or raw JQL query | ADR-0095.D2 | `POST /rest/api/3/search/jql` |
| ATL-17 | Filter issues by universal `statusCategory`, fetched project status dropdown, and Assigned-to-me toggle | ADR-0095.D2 | `GET /rest/api/3/project/{key}/statuses` + `POST /rest/api/3/search/jql` |
| ATL-18 | Dismiss generated prompt preview card | ADR-0095.D3 | UI state |
| ATL-19 | Browse compact issue list rows (status dot, key, title, updated time) | ADR-0095.D2 | `POST /rest/api/3/search/jql` |
| ATL-20 | Expand or collapse older issue comments | ADR-0095.D3 | `GET /rest/api/3/issue/{key}` |
| ATL-21 | Start a new session seeded with Jira issue context | ADR-0095.D3 | session create + prompt builder |
| ATL-22 | Preview generated prompt from selected Jira issue | ADR-0095.D3 | local formatter |
| ATL-23 | Insert formatted Jira issue prompt into composer | ADR-0095.D3 | composer state |
| ATL-24 | Open Jira issue in default external browser | ADR-0095.D3 | `{siteUrl}/browse/{key}` |
| ATL-30 | Open Atlassian settings from error state shell | ADR-0095.D4 | navigation |
| ATL-31 | Render 401 authentication failed error state | ADR-0095.D4 | API error payload (`401`) |
| ATL-32 | Render 429 rate-limit / network degraded banner preserving cached rows | ADR-0095.D4 | API error payload (`429` / timeout) |
| ATL-33 | Render unconfigured setup prompt when no credentials exist | ADR-0095.D4 | credentials check |
| ATL-34 | Navigate to Atlassian Settings from error card | ADR-0095.D4 | navigation |
| ATL-35 | Retry failed Jira API request | ADR-0095.D4 | Jira REST API |
| ATL-36 | Expand technical HTTP error details for troubleshooting | ADR-0095.D4 | API error payload |
