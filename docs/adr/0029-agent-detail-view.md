---
adr: ADR-0029
decisions:
  D1:
    title: Shell layout, breadcrumbs, and session navigation for sub-agent detail views
    state: proposed
    paths: ["src/components/layout/**", "src/features/session/**", "src/features/agent-detail/**"]
    protected: false
    use_cases: [AGENT-1, AGENT-2]
  D2:
    title: Lifecycle actions, permission resolution, and steering for running sub-agents
    state: proposed
    paths: ["src-tauri/src/runner/**", "src/features/runner/**", "src/features/agent-detail/**"]
    protected: false
    use_cases: [AGENT-3, AGENT-6, AGENT-7]
  D3:
    title: Inspector tabs, diff visualization, and real-time event streaming in the sub-agent view
    state: proposed
    paths: ["src-tauri/src/db/**", "src-tauri/src/runner/**", "src/features/agent-detail/**", "src/features/runner/**"]
    protected: false
    use_cases: [AGENT-4, AGENT-5, AGENT-8, AGENT-9]
---

# ADR-0029: Sub-Agent Detail View and Inspector

## Context

Sub-agents execute individual plan tasks in dedicated worktrees under ACP orchestration (ADR-0016.D4, ADR-0017.D1, ADR-0017.D2, ADR-0017.D3, ADR-0018.D3). While ADR-0018 introduced direct runs and quiet main chat sessions, inspecting fine-grained sub-agent activity, reviewing pending file write permissions, and viewing live diffs requires an explicit, dedicated sub-agent view.

The visual reference and behavior specification are defined in `.design/frames/agent-detail.html` and `docs/design/agent-detail.md`.

## Decision

### D1: Shell Layout, Breadcrumbs, and Session Navigation
- The view renders an app shell consisting of the collapsible project tree sidebar and an agent top bar.
- The top bar displays a breadcrumb trail (`<project> › <session> › <agent-task>`), the active worktree branch badge, diff statistics, execution status indicator, and a back button returning to the orchestrator view (`AGENT-2`).
- The sidebar maintains full navigation capabilities (`AGENT-1`) including session selection, project tree collapsing (⌘B), and quick links to team configuration.

### D2: Lifecycle Actions, Permission Resolution, and Steering
- Sub-agent lifecycle actions are exposed in the header (`AGENT-3`). Stop triggers `session/cancel` via `runner_stop` and marks the task as cancelled. Pause and Take over remain disabled with clear explanatory tooltips, as ACP defines no pause protocol primitive and manual terminal take-over requires separate harness integration.
- Pending permission requests are rendered inline with Allow and Deny actions (`AGENT-6`), calling `runner_respond_permission` with `allow_once` or `reject_once`.
- The composer allows steering messages (`AGENT-7`) sent via `runner_send`. When an agent turn is actively in progress, messages are queued for the subsequent turn per ACP single-prompt rules.

### D3: Inspector Tabs, Diff Visualization, and Real-Time Event Streaming
- The timeline presents structured handoff goals, tool executions, and cargo check output cards (`AGENT-4`).
- An interactive inspector panel (`AGENT-8`) provides tabs for Overview (team fallback chain, context usage meter, token metrics, and checks), Diff (full unified diff with syntax additions and deletions), and Logs (chronological session events).
- Clicking "View diff" on a permission prompt (`AGENT-5`) immediately shifts the inspector to the Diff tab.
- The interface subscribes to `runner:event` updates (`AGENT-9`), appending newly recorded database events and updating token and context telemetry in real time.

## Open tasks

None. All features map to existing backend Tauri commands and frontend APIs (`session_list`, `session_get_plan`, `runner_stop`, `runner_respond_permission`, `runner_send`, `db_events`, `onRunnerEvent`).

## Open questions

None.

## Consequences

- The sub-agent detail view provides complete observability over autonomous ACP sub-agent runs without cluttering the primary orchestrator chat.
- Permission requests can be vetted in context with direct access to unified diffs before granting disk write permissions.
- **Tests must prove:**
  - Back button navigates to the parent session view.
  - Stop action invokes `runner_stop` and updates UI state to cancelled.
  - Allow and Deny send appropriate permission decisions and dismiss the permission card.
  - "View diff" activates the Diff tab in the right inspector.
  - Live events emitted over `runner:event` refresh inspector metrics and logs.
