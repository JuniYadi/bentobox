---
adr: ADR-0031
decisions:
  D1:
    title: Present conversational turns and shell navigation in a quiet primary chat timeline with grouped tool activity
    state: accepted
    paths: ["src/features/session/**", "src/features/agent-detail/**", "src/components/layout/**"]
    protected: false
    use_cases: ["CHAT-1", "CHAT-2", "CHAT-3", "CHAT-10"]
  D2:
    title: Handle interactive permission requests and session execution modes inline with scoped grant rules
    state: accepted
    paths: ["src-tauri/src/runner/**", "src/features/runner/**", "src/features/agent-detail/**"]
    protected: false
    use_cases: ["CHAT-4", "CHAT-7"]
  D3:
    title: Support direct multi-turn prompt submission with per-session concise and worktree switches
    state: accepted
    paths: ["src-tauri/src/runner/**", "src-tauri/src/session/**", "src/features/session/**", "src/features/runner/**"]
    protected: false
    use_cases: ["CHAT-5", "CHAT-8", "CHAT-9"]
  D4:
    title: Expose composer harness and model catalog selection menus backed by advertised capability discovery
    state: accepted
    paths: ["src-tauri/src/agent/**", "src/features/agent/**", "src/features/picker/**"]
    protected: false
    use_cases: ["CHAT-6"]
---

# ADR-0031: Chat Session Interface and Behavior Specification

## Context

The conversational workspace provides direct interaction with ACP-compliant agent harnesses. Initial specifications established chat-first agent sessions (ADR-0018.D1, ADR-0018.D2, ADR-0018.D4) and per-session prompt configuration (ADR-0020.D2), replacing orchestrator-only task authoring for single-task runs while retaining multi-task plan approvals.

This proposal specifies the design-studio 2.0.0 implementation frame `.design/frames/chat.html` and its behavior specification `docs/design/chat.md`. It builds on approved decisions ADR-0018.D1 (direct run start), ADR-0018.D2 (persistent multi-turn session lifecycle), ADR-0018.D4 (quiet main chat timeline), and ADR-0020.D2 (per-session concise replies).

Note: ADR-0026 U-M2 (frame `chat-v2`) replaces the legacy expandable activity card disclosure with an enhanced structured event view.

## Decision

D1: **Present conversational turns and shell navigation in a quiet primary chat timeline with grouped tool activity.**
The primary chat viewport maintains focus on user messages and agent replies (`CHAT-1`, `CHAT-10`). Non-conversational lifecycle events—such as file reads, commands, and intermediate thoughts—are aggregated into an expandable Activity card (`CHAT-2`) rather than cluttering the transcript. The active agent execution status row provides immediate visibility of ongoing work with controls to inspect detail in the right panel or cancel the active turn (`CHAT-3`).

D2: **Handle interactive permission requests and session execution modes inline with scoped grant rules.**
Pending ACP permission requests are surfaced inline with distinctive warning framing and allow/deny actions (`CHAT-4`). When offered by the agent harness, an "Always allow" option grants permissions scoped to the active session. The composer toolbar includes a session mode selector (`CHAT-7`) reflecting advertised capabilities (e.g. Auto, Accept Edits) without defaulting to bypass mode.

D3: **Support direct multi-turn prompt submission with per-session concise and worktree switches.**
Submitting a prompt from the composer starts execution immediately for new runs or appends a follow-up turn to an active ACP session without plan approval (`CHAT-5`). The composer integrates immediate switches for concise reply instructions (`CHAT-8`) and worktree isolation (`CHAT-9`), both persisted per session in SQLite.

D4: **Expose composer harness and model catalog selection menus backed by advertised capability discovery.**
The composer toolbar provides a flyout menu to choose the execution harness (Claude Code, OpenAI Codex, Oh My Pi, etc.) and its advertised models (`CHAT-6`). Selections resolve against dynamically probed harness capability catalogs, and unavailable or offline adapters are visibly disabled.

## Open tasks

None. All specified behaviors map to existing Tauri commands, runner event streams, or session database APIs.

## Open questions

None.

## Consequences

- Direct chat interaction remains streamlined while preserving full auditability of agent tool operations.
- Permission requests block execution safely until resolved inline or via mode policy.
- Tests must prove:
  - User messages and agent responses display directly in the main stream while intermediate events group under Activity (`CHAT-2`).
  - Turn cancellation terminates the running task without corrupting the session history (`CHAT-3`).
  - Permission actions properly dispatch `allow`, `deny`, or `allow_always` decisions to the runner (`CHAT-4`).
  - Single-task prompt submission starts execution directly and retains ACP session reuse across turns (`CHAT-5`).
  - Concise reply instructions and worktree preferences persist per session across restarts (`CHAT-8`, `CHAT-9`).
  - Model and harness pickers correctly disable unrunnable or offline adapters (`CHAT-6`).
