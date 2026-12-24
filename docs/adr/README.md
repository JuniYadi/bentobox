# Architecture Decision Records (ADRs)

This directory documents foundational architectural decisions for BentoBox.

| ADR | Title | Status |
| --- | --- | --- |
| [0001](./0001-dual-transport-agent-integration.md) | Dual-Transport Agent Integration and Capability Registry | Accepted |
| [0002](./0002-strict-separation-of-session-usage-and-account-quota.md) | Strict Separation of Session Usage and Account Quota | Accepted |
| [0003](./0003-git-worktree-isolation-for-parallel-tasks.md) | Configurable Opt-In Git Worktree Isolation for Multi-Agent Workspaces | Accepted |
| [0004](./0004-agent-owned-authentication.md) | Agent-Owned Authentication Lifecycle | Accepted |
| [0005](./0005-embedded-sqlite-for-coordination-and-event-log.md) | Embedded SQLite for Session Coordination and Event Logging | Accepted |
| [0006](./0006-tri-mode-session-architecture.md) | Tri-Mode Session Architecture (Orchestrator, Plan, Build) | Superseded by [0010](./0010-orchestrator-only-sessions-with-plan-approval.md) |
| [0007](./0007-structured-prompt-handoff-protocol.md) | Structured Prompt Handoff Protocol for Agent Delegation | Accepted |
| [0008](./0008-github-cli-integration.md) | GitHub CLI Integration for Issue and Pull Request Management | Accepted |
| [0009](./0009-three-column-desktop-layout-architecture.md) | Three-Column Desktop Layout Architecture | Superseded by [0016](./0016-ui-from-approved-design-frames.md) |
| [0010](./0010-orchestrator-only-sessions-with-plan-approval.md) | Orchestrator-Only Sessions with a Plan Approval Gate (supersedes 0006 once session code migrates) | Accepted |
| [0011](./0011-teams-with-fallback-chains.md) | Teams with Fallback Chains, Generated from Subscriptions | Accepted |
| [0012](./0012-inline-harness-routing-syntax.md) | Inline Harness Routing Syntax | Accepted |
| [0013](./0013-release-build-and-distribution-pipeline.md) | Release Build and Distribution Pipeline | Accepted |
| [0014](./0014-main-window-launch-geometry.md) | Main Window Launch Geometry | Accepted |
| [0015](./0015-local-rust-build-footprint.md) | Local Rust Build Footprint | Accepted |
| [0016](./0016-ui-from-approved-design-frames.md) | Build the UI from the Approved Design Frames | Accepted |
| [0017](./0017-acp-agent-execution.md) | Run Agents over ACP | Accepted |
| [0018](./0018-chat-first-agent-sessions.md) | Chat-First Agent Sessions with a Dynamic Permission Policy | Accepted |
| [0019](./0019-native-folder-picker-and-non-git-projects.md) | Native Folder Picker for Adding a Project, and Non-Git Projects | Accepted |
| [0020](./0020-plain-chat-prompt-and-concise-replies.md) | Plain Chat Prompt and Concise Replies | Accepted |
| [0021](./0021-per-session-model-selection.md) | Per-Session Model Selection | Accepted |
| [0022](./0022-composer-effort-routing-and-open-ui-gaps.md) | Composer Effort Routing and Open UI Gaps | Accepted |
| [0023](./0023-login-shell-path-for-gui-launch.md) | Login Shell PATH for GUI Launches | Accepted |
| [0024](./0024-two-pane-composer-picker-with-effort-and-favorites.md) | Two-Pane Composer Picker with Effort and Favorites | Accepted |
| [0025](./0025-harness-executable-overrides.md) | Harness Executable Overrides | Accepted |
| [0026](./0026-precheck-bug-enhancement-and-ux-backlog.md) | Precheck Backlog: Bugs, Enhancements, UX and Design Frames | Accepted |
| [0027](./0027-app-shell-project-tree.md) | App Shell and Project Tree Behavior Specification | Accepted |
| [0028](./0028-plan-approval-card.md) | Plan Approval Card | Accepted |
| [0029](./0029-agent-detail-view.md) | Sub-Agent Detail View and Inspector | Accepted |
| [0030](./0030-settings-teams.md) | Settings Teams and Preferences | Accepted |
| [0031](./0031-chat-session.md) | Chat Session Interface and Behavior Specification | Accepted |
| [0032](./0032-composer-picker.md) | Composer Picker Specification (Harness, Model, Effort, and Favorites) | Accepted |
| [0033](./0033-settings-harnesses.md) | Settings Harnesses Executable and Launcher Overrides | Accepted |
| [0034](./0034-chat-v2.md) | Chat v2 Conversational Experience, Markdown Rendering, and Pinned Permissions | Accepted |
| [0035](./0035-agent-progress-panel.md) | Agent Progress Panel | Accepted |
| [0036](./0036-github-issue-pr-detail.md) | GitHub Issue and Pull Request Detail, Rich Metadata, and Agent Prompt Actions | Accepted |
| [0037](./0037-onboarding-and-dialogs.md) | Onboarding and Dialogs Specification | Accepted |
| [0038](./0038-plan-editing-and-worktrees.md) | Plan Editing, Worktree Lifecycle, and Prompt Handoff | Accepted |
| [0039](./0039-mcp-ui-inspection.md) | UI Inspection with Two MCP Servers | Accepted |
| [0040](./0040-simplified-ui.md) | Simplified UI | Accepted |
| [0041](./0041-github-dynamic-tabs.md) | GitHub dynamic tabs | Accepted |
| [0042](./0042-settled-run-with-idle-subagent.md) | Settled run with an idle sub-agent | Accepted |
| [0043](./0043-github-pr-merge.md) | Merge a pull request from its GitHub tab | Accepted |
| [0045](./0045-agy-acp-harness.md) | Add Google Antigravity (`agy acp`) as a native ACP harness | Accepted |
| [0046](./0046-active-agent-rail-and-file-attachments.md) | Active-agent rail and file attachments | Accepted |
| [0047](./0047-agent-reply-actions-and-branch-fork.md) | Agent reply actions and starting from an agent's branch | Accepted |
| [0048](./0048-attachment-hardening.md) | Attachment hardening and composer chips | Accepted |
| [0049](./0049-session-owned-conversation-transcript.md) | Session-owned conversation transcript, handoff briefs and context compaction | Accepted |
| [0050](./0050-markdown-composer-and-diff-highlighting.md) | Markdown composer preview and diff highlighting | Accepted |
| [0052](./0052-sidebar.md) | Sidebar: draft sessions, warning tooltips, and the home for sidebar requests | Accepted |
| [0053](./0053-chat-live-activity-and-stop.md) | Chat live agent activity and Stop controls | Accepted |
| [0054](./0054-codemirror-live-preview-composer.md) | CodeMirror live-preview composer | Accepted |
| [0055](./0055-harness-update-check-and-install.md) | Harness update check and terminal-based install | Accepted |
| [0056](./0056-queued-tasks-stop-and-idle-agent-eviction.md) | Queued tasks, Stop, and idle-agent eviction | Accepted |
| [0057](./0057-ai-elements-activity.md) | AI Elements, phase 1: activity (Trace, Tool, Shimmer, Plan, Task) | Accepted |
| [0058](./0058-ai-elements-conversation.md) | AI Elements, phase 2: conversation (Message, Marker, Prompt Input, Model Selector) | Accepted |
| [0059](./0059-ai-elements-agents.md) | AI Elements, phase 3: agents (Subagent, Queue, Confirmation, File Tree, Terminal) | Accepted |
| [0060](./0060-project-file-tree-and-git-changes-panel.md) | Project file tree and git changes panel (File Tree, DiffBlock) | Accepted |
| [0061](./0061-dynamic-right-panel.md) | Dynamic right panel (tab registry, auto-focus, live signals) and composer alignment with the agent rail | Accepted |
| [0062](./0062-edit-files-in-the-files-tab.md) | Edit files in the Files tab (CodeMirror, hash-checked atomic save) | Proposed |
| [0064](./0064-release-feedback-resize-scrollbar-files-ignored.md) | Release feedback: resize handle, dark scrollbar, Files tab ignored/refresh | Accepted |
| [0066](./0066-composer-menu-cleanup-auto-compact-and-context-ring.md) | Composer menu cleanup, auto-compact and the context ring | Accepted |
| [0067](./0067-file-tree-context-and-file-references.md) | File tree context actions and file references in the composer | Accepted |
| [0068](./0068-unified-right-panel-tabs-and-github-refresh.md) | Unified right-panel tabs and automatic GitHub refresh | Accepted |
| [0081](./0081-pr-merge-session-archive-and-url-github-links.md) | Auto-Archive Session on PR Merge and URL-Based GitHub Link Routing | Accepted |
| [0082](./0082-command-palette-spotlight-and-flows.md) | Spotlight-Style Command Palette and Multi-Step Flows | Accepted |
| [0083](./0083-per-harness-concurrency-and-visible-queue.md) | Per-harness concurrency and a queue that is never silent | Accepted |
| [0084](./0084-local-usage-ledger-and-model-pricing-cache.md) | Local Usage Ledger and Model Pricing Cache | Accepted |
| [0085](./0085-mcp-catalog-and-skills-across-harnesses.md) | MCP Catalog and Skills Across Harnesses | Proposed |
| [0086](./0086-database-durability-and-storage.md) | Database Durability and Storage | Proposed |
| [0087](./0087-open-log-folder.md) | Open Log Folder | Proposed |
| [0088](./0088-mcp-tool-permission-rules.md) | Extend ACP Permission Rules to MCP Tool Calls | Accepted |
| [0096](./0096-long-paste-chips-and-files.md) | Long pastes as chips and files | Accepted |
