---
adr: ADR-0051
decisions:
  D1:
    title: Status bar harness, quota and GitHub items show an indicator and name only, with full status in a tooltip
    state: accepted
    paths: ["src/components/layout/StatusBar.tsx"]
    protected: false
    use_cases: ["TREE-17"]
    supersedes: []
---

# ADR-0051: Indicator-only status bar items

## Context

ADR-0027.D5 labels unavailable states explicitly in the status bar. With several ACP harnesses this mixes an indicator with long text such as "Oh My Pi authentication unavailable", and the tooltip repeats the same words. The bar becomes noisy.

## Decision

D1: Each harness item in the status bar is a colored dot plus the harness name. Quota and GitHub items are a dot plus a short name (`quota`, `gh`). The state word is not shown in the bar. The full status (state and detail, for example the reason or launch note) lives in a keyboard-focusable tooltip, and in the item's `aria-label`, so state never relies on color alone. This narrows ADR-0027.D5's "explicitly labeled" rule: the label moves from visible text to the accessible name and tooltip. Usage and context text is unchanged.

## Consequences

The bar is compact and scannable. Tests assert the `aria-label` and tooltip content, not visible state words.
