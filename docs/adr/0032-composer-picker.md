---
adr: ADR-0032
decisions:
  D1:
    title: Two-pane composer picker popover with cross-harness model search and keyboard navigation
    state: proposed
    paths: ["src/App.tsx", "src/features/picker/**", "src/features/session/**", "src/features/agent/**", "src/components/ui/**"]
    protected: false
    use_cases: [PICK-1, PICK-2, PICK-3, PICK-4, PICK-8]
  D2:
    title: Dynamic off-canvas reasoning effort flyout anchored to active model options
    state: proposed
    paths: ["src/features/picker/**", "src/features/session/**", "src/features/runner/**", "src-tauri/src/runner/**", "src-tauri/src/session/**"]
    protected: false
    use_cases: [PICK-5]
  D3:
    title: Persistent favorites management across composite harness, model, and effort tuples
    state: proposed
    paths: ["src/features/favorites/**", "src-tauri/src/favorites/**", "src-tauri/src/db/**", "src-tauri/src/lib.rs"]
    protected: false
    use_cases: [PICK-6]
  D4:
    title: Composer auxiliary routing shortcuts, session mode options, and execution controls
    state: proposed
    paths: ["src/features/harness-paths/**", "src/features/session/**", "src-tauri/src/session/**", "src/App.tsx"]
    protected: false
    use_cases: [PICK-7, PICK-9, PICK-10, PICK-11]
---

# ADR-0032: Composer Picker Specification (Harness, Model, Effort, and Favorites)

## Context

The composer interface in BentoBox requires fluid, high-density selection of the underlying agent execution environment: the agent harness, the target LLM model, reasoning effort level, session execution mode, and isolation flags. In earlier iterations (ADR-0021, ADR-0022), single-dropdown designs created vertical overflow, lacked search filtering across dozens of advertised models, and did not support quick one-click recall of preferred model and reasoning configurations.

ADR-0024 accepted the foundational two-pane architecture with an off-canvas reasoning effort flyout and persistent composite favorites. This ADR formalizes the design-studio 2.0.0 behavior specification for the approved frame `.design/frames/composer-picker.html` and the exported behavior specification `docs/design/composer-picker.md`, citing accepted decisions ADR-0024.D1, ADR-0024.D2, ADR-0021, and ADR-0022.D1.

## Decision

D1: **Two-pane composer picker popover with cross-harness model search and keyboard navigation.**
- The composer toolbar hosts a compact trigger button (`PICK-1`) displaying the active harness monogram, harness display name, active model, and non-default effort level.
- Clicking the trigger toggles a two-pane popover. The left pane (`PICK-2`) lists a global Favorites view followed by all registered harnesses with honest status dots (`ready`, `auth_required`, `missing`, `offline`) and model counts. Selecting a harness in the left pane browses its catalog without altering the active session until a model row is chosen.
- A unified search input (`PICK-3`) filters models across all active harnesses, updating counts in the left pane and grouping matches by harness headers in the right pane.
- Model rows (`PICK-4`) support comprehensive keyboard navigation (`ArrowDown`, `ArrowUp`, `ArrowLeft`, `ArrowRight`, `Enter`, `Escape`), update the active session model via `sessionSetModel`, and trigger prompt submission (`PICK-8`) with correct configuration bindings.

D2: **Dynamic off-canvas reasoning effort flyout anchored to active model options.**
- For models that advertise thought level options in category `thought_level` (ADR-0022.D1), hovering or focusing the model row opens an off-canvas flyout (`PICK-5`).
- The flyout is portaled outside the scrollable listbox, automatically aligns with the highlighted row, tracks position on scroll, flips to the left when constrained by window bounds, and closes when the row scrolls out of view.
- Effort values and descriptions are populated dynamically from the agent probe; values are never hardcoded. Selecting an effort persists the choice via `sessionSetEffort` and `runnerSetEffort`. Switching models retains effort only if the newly selected model also advertises that level; otherwise, effort resets to Default.

D3: **Persistent favorites management across composite harness, model, and effort tuples.**
- Each model row features an inline star action (`PICK-6`) allowing users to favorite or unfavorite any combination of harness, model, and effort level.
- Favorites are stored in SQLite `favorite_models` as composite tuples `(harness, model, effort, name)` managed through `favorite_add`, `favorite_remove`, and `favorites_list` (ADR-0024.D2).
- Stale favorites whose models or effort levels are no longer advertised by the live adapter remain visible with a dimmed "not advertised" badge and stay selectable, falling back gracefully to the agent default.

D4: **Composer auxiliary routing shortcuts, session mode options, and execution controls.**
- Popover footer and honest error state banners provide immediate shortcuts to harness configuration (`PICK-7`) via `settings-harnesses` (ADR-0025).
- The composer toolbar integrates mode selection (`PICK-9`), concise output toggle (`PICK-10`), and git worktree isolation toggle (`PICK-11`) through `sessionSetConcise` and `setSessionWorktree`.

## Open tasks

- `PICK-9` (`none yet: needs session mode config binding in src/features/session/api.ts`): Requires backend Tauri command binding to expose agent mode options dynamically when ACP session modes are unadvertised (ADR-0022.D3).

## Open questions

- None.

## Consequences

- Tests must prove:
  - Trigger label accurately reflects harness monogram, name, model name, and omits effort when null (Default).
  - Search input filters case-insensitively across all ready harnesses and groups results under harness headers.
  - Off-canvas effort flyout dynamically anchors to model row, flips near right viewport edge, dismisses when row scrolls out of viewport, and updates session effort.
  - Favorites persist composite `(harness, model, effort, name)` tuples across restarts and render stale favorites as "not advertised".
  - Keyboard interactions correctly navigate between search input, left pane categories, model rows, and effort options.
