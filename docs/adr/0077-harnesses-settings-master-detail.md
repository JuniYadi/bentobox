---
adr: ADR-0077
decisions:
  D1:
    title: Use a master-detail layout for Settings Harnesses with a scannable left rail and focused detail pane
    state: accepted
    paths: ["src/features/settings/HarnessesSection.tsx", "src/features/settings/SettingsView.tsx"]
    protected: false
    use_cases: [HARN-1, HARN-6, HARN-7]
  D2:
    title: Group harness details by frequency of use with progressive disclosure for models, auth, and paths
    state: accepted
    paths: ["src/features/settings/HarnessesSection.tsx", "src/features/harness-update/HarnessUpdateControls.tsx"]
    protected: false
    use_cases: [HARN-2, HARN-3, HARN-4, HARN-5, HARN-8]
---

# ADR-0077: Master-Detail Layout and Progressive Disclosure for Harnesses Settings

## Context

The Settings → Harnesses view (`src/features/settings/HarnessesSection.tsx`) previously rendered every registered harness as a full-width stacked card with all controls expanded simultaneously: update banners and raw install commands, default effort, per-model effort, model list triggers, concurrency, auth/re-check/login buttons, full executable path inputs, adapter launcher disclosures, and multi-line footers.

This caused severe vertical bloat, poor scanability across installed harnesses, and equal visual weight between everyday controls and rare setup/diagnostic actions.

This decision refines the UI presentation of **ADR-0033** and **ADR-0055** without changing backend contracts.

## Decision

### D1: Use a master-detail layout for Settings Harnesses with a scannable left rail and focused detail pane
- Replace the stacked full-width harness cards with a two-column master-detail layout:
  - **Left rail**: Lists every registered harness as a compact, selectable row showing monogram, display name, version or detection status, update-available indicator, and enabled toggle.
  - **Right detail pane**: Displays settings for the single currently selected harness.
- Preserve responsive fallback to a single-column stacked layout on narrow viewports.

### D2: Group harness details by frequency of use with progressive disclosure for models, auth, and paths
- **Always visible in the detail pane**:
  - **Header**: Monogram, display name, transport badge, version + auth summary, and `Enabled` toggle.
  - **Update banner** (only when an update is available): Version delta, primary `Update` action, and secondary `Copy` command action; raw install command details stay secondary/compact.
  - **Behavior**: `Default effort` and `Concurrency` controls.
- **Collapsed by default** (expandable disclosures):
  - **Models & per-model effort**: Model listing (`List models`) and per-model effort overrides.
  - **Connection & paths**: Auth status with `Re-check` and `Open login in terminal`, `Executable` path override (`Auto` / `Browse` / `Reset`), and `Adapter launcher` override.
- All existing persistence, `--version` validation, PATH auto-detection, auth probing, and update behaviors from ADR-0033 and ADR-0055 remain unchanged.

## Consequences

- Users can scan all harnesses and toggle them at a glance without scrolling through diagnostic fields.
- Everyday configuration (`Enabled`, `Update`, `Default effort`, `Concurrency`) is immediately accessible, while setup/troubleshooting controls remain one click away.
- Existing behavior and DOM tests for `HarnessesSection` must be updated to select a harness and expand disclosures where needed while proving all underlying contracts still pass.
