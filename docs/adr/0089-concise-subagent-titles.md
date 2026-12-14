---
adr: ADR-0089
decisions:
  D1:
    title: Accept an optional short title in spawn_subagent and derive a concise fallback title from the prompt
    state: accepted
    paths: ["src-tauri/src/runner/orchestration.rs", "src/features/session/composer.ts"]
    protected: false
    use_cases: []
---

# ADR-0089: Concise Sub-Agent Titles

Extends [ADR-0012](./0012-inline-harness-routing-syntax.md).

## Context

When a sub-agent is created—either via the `spawn_subagent` MCP tool in `src-tauri/src/runner/orchestration.rs` or via inline harness routing in `src/features/session/composer.ts`—`PlanTask.title` is populated with the entire `request` / `prompt` string. Because `AgentDetailView`, `AgentRail`, `SubAgentCard`, and `AgentRightPanel` render `task.title` directly in headers and breadcrumbs, multi-sentence prompts produce overly long labels that crowd the navigation bar.

## Decision

D1: Add an optional `title` string parameter to `spawn_subagent` so orchestrators can provide a concise display label (e.g., 3–6 words). When `title` is omitted or blank (including in inline-routed sub-agents built by `buildSubAgentTask`), derive `task.title` from the first non-empty line of the prompt with collapsed whitespace, truncated cleanly at a word boundary to at most 60 characters (`…` appended when truncated), while keeping the full text in `PlanTask.prompt`.

## Consequences

- Sub-agent breadcrumbs, cards, and rail items stay short and readable without losing the full instruction in `task.prompt`.
- Existing callers of `spawn_subagent` that only pass `target` and `request` continue to work without breaking changes.
- Tests must prove that an explicit `title` is preserved (capped cleanly if overly long) and that an omitted `title` falls back to a concise single-line summary while `task.prompt` retains the full request.
