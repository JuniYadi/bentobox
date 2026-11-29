---
adr: ADR-0024
decisions:
  D1:
    title: Pick harness, model and effort in one two-pane composer popover with an off-canvas effort flyout
    state: accepted
    paths: ["src/App.tsx", "src/features/session/**", "src/features/picker/**", "src/features/agent/**", "src/features/runner/**", "src/components/ui/**"]
    protected: false
    use_cases: []
  D2:
    title: Persist favorites as harness, model and effort combinations
    state: accepted
    paths: ["src-tauri/src/favorites/**", "src-tauri/src/db/**", "src-tauri/src/lib.rs", "src/features/favorites/**", "src/features/picker/**"]
    protected: false
    use_cases: []
---

# ADR-0024: Two-Pane Composer Picker with Effort and Favorites

## Context

ADR-0021 added a model list to the composer picker. The harness list, "Default model" and every advertised model share one dropdown (`src/App.tsx`, `DropdownMenuContent`). It has no height limit, no search and no grouping, so a harness with dozens of models makes the menu very long. Users cannot mark models they use often. ADR-0022.D1 adds effort (thought level) as a second selection, which the single list cannot express.

The approved frames are `.design/frames/composer-picker.html` (this ADR) and `.design/frames/settings-harnesses.html` (ADR-0025).

## Decision

D1: **Pick harness, model and effort in one two-pane composer popover with an off-canvas effort flyout.** The trigger button keeps its place and shows `Harness · Model · effort`; the effort part is omitted when effort is the agent default.

- **Left pane.** A Favorites entry, then every harness with a status dot (ready, auth needed, not found, offline) and its model count. Clicking a harness only browses it. The session's harness, model and effort change when a model row is chosen, because ADR-0021 clears the saved model whenever the harness changes.
- **Right pane.** The browsed harness's name, version, refresh action and last-updated time, then "Default model", the harness's favorites and the full model list. The popover has a fixed height and only this list scrolls.
- **Search.** One search box covers all harnesses. While a query is active the right pane groups matches by harness and the left pane shows match counts.
- **Effort flyout.** Highlighting a model row by hover or keyboard opens a flyout portaled outside the popover. It is anchored to that row, follows it when the list scrolls, closes when the row leaves the visible list, flips to the left near the right window edge and never sits at a fixed edge of the window. It lists "Default" (agent default, null) followed by the effort options the agent advertises, in the agent's order, with the agent's descriptions. Values are never hardcoded. A model that advertises no effort option opens no flyout. A boolean effort option renders as a switch in the row instead of a flyout.
- **Changing model.** The current effort is kept only if the new model advertises that value. Otherwise effort returns to "Default". It is never mapped to a nearby value.
- **States.** Loading, `auth_required`, `unadvertised`, `timeout`, `unavailable`, not-found and offline use the honest states from ADR-0021, shown in the right pane while the left pane stays usable. Not-found links to Settings → Harnesses (ADR-0025).
- **Keyboard.** Arrow keys move within the focused pane, right arrow on a model row moves into the flyout, left arrow or Escape closes the flyout first and then the popover.

D2: **Persist favorites as harness, model and effort combinations.** A favorite stores `(harness, model or null for the default model, effort or null, name)`. Favorites span harnesses, so one click sets harness, model and effort together. `name` is a snapshot of the model's display name so the list renders without probing every harness. Favorites are stored in the `favorite_models` table, where null model and effort are stored as empty strings so the unique key on `(harness, model, effort)` holds, and are managed through `favorites_list`, `favorite_add` and `favorite_remove`. A favorite whose model or effort is no longer advertised is shown dimmed as "not advertised" and stays selectable. It then follows ADR-0021.D2: the agent default applies and an `agent_log` note records the reason.

This extends ADR-0021.D1 and ADR-0022.D1 and supersedes nothing.

## Considered Options

- **Two toolbar chips (harness chip, model chip).** Rejected: the toolbar already holds Mode, Concise and Worktree, and two menus cost an extra click per change.
- **Keep one list and add a scroll limit.** Rejected: it fixes the length but not search, favorites or effort.
- **Segmented control for effort inside the popover.** Rejected: width grows with the number of values, and agents advertise their own values (for example `minimal` or `xhigh`).
- **Slide-in drawer for effort.** Rejected: it hides the composer for a choice among three to six values.
- **Favorite the model only and remember the last effort per model.** Rejected: "Sonnet medium" and "Sonnet high" could not both be one-click favorites.

## Consequences

- Browsing a harness starts its lazy probe (ADR-0021.D1). Looking through all harnesses can start several probes; probes stay on demand, cached and single-flight.
- Effort values come from the probe of the default model. If values differ per model, the live session's config update refreshes them after the model is applied. Per-model effort lists are not probed up front.
- **Unverified.** Whether real harnesses scope effort values to the selected model, and which option id each harness uses, still needs a manual run (ADR-0022.D1).
- **Tests must prove:**
  - search filters across harnesses and groups results by harness
  - the effort list shows "Default" plus exactly the advertised values and no others
  - a model change keeps a still-advertised effort and resets an unadvertised one to Default
  - a model with no effort option opens no flyout
  - the flyout anchor position is computed from the highlighted row, is re-computed on list scroll, closes when the row is outside the visible list and flips near the right window edge
  - a favorite sets harness, model and effort together
  - a stale favorite renders as "not advertised" and stays selectable
  - `favorite_add` is idempotent for the same `(harness, model, effort)`, `favorite_remove` of an unknown id errors, and favorites persist across reopen
  - migration v9 preserves existing rows
