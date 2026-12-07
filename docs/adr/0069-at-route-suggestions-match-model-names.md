---
adr: ADR-0069
decisions:
  D1:
    title: Typing @ followed by part of a model id or name also suggests the matching @harness/model routes of every harness that has that model
    state: proposed
    paths: ["src/features/routing/suggest.ts", "src/features/routing/suggest.test.ts"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0069: `@` route suggestions match model names

## Context

ADR-0012.D1 autocompletes `@` from detected harnesses and their cached models, but only by prefix of `harness/model`. A user who remembers the model (`@terra`) but not which harness offers it gets no suggestion.

## Decision

D1: When the query after `@` has no `/` and no `:`, `autocompleteRoutes` also suggests every cached `@harness/model` whose model id or display name contains the query (case-insensitive). Harness, team and prefix matches keep their order and come first; model matches follow, without duplicates. Effort suggestions are not offered for these matches. Selecting a suggestion still inserts the full `@harness/model`, so the route grammar and parser (ADR-0012) do not change.

## Consequences

Users can find a model without knowing its harness, and see every harness that offers it. Only models already in the catalog cache are searched; no new backend call. Tests must prove that `@terra` lists each harness with a matching model, that the inserted value is the full route, and that `@codex/m` and `@team:` behave as before.
