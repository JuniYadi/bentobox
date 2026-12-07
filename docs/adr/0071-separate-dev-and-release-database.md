---
adr: ADR-0071
decisions:
  D1:
    title: Debug builds open bentobox-dev.sqlite and release builds open bentobox.sqlite, both in the app data dir
    state: accepted
    paths: ["src-tauri/src/db/mod.rs", "src-tauri/src/db/db_test.rs"]
    protected: false
    use_cases: []
    supersedes: []
  D2:
    title: BENTOBOX_DB_PATH overrides the database path in any build; empty values are ignored
    state: accepted
    paths: ["src-tauri/src/db/mod.rs", "src-tauri/src/db/db_test.rs"]
    protected: false
    use_cases: []
    supersedes: []
  D3:
    title: The database path is not an in-app setting because settings live inside the database
    state: accepted
    paths: ["src-tauri/src/db/mod.rs"]
    protected: false
    use_cases: []
    supersedes: []
---

# ADR-0071: Separate dev and release database

## Context
Dev and release builds shared `<app_data_dir>/bentobox.sqlite`. A dev build with a newer or broken schema or migration could corrupt or break the installed release app.

## Decision
D1: `resolve_db_path` picks `bentobox-dev.sqlite` when `cfg!(debug_assertions)` is true, otherwise `bentobox.sqlite`. The dev database starts empty.
D2: If `BENTOBOX_DB_PATH` is set and non-empty it wins in every build. Use it for tests, CI and parallel dev copies.
D3: No in-app setting for the path. Settings are stored in the database, so the path must be known before they can be read. Any future bootstrap config must live outside the database and be recorded in a new decision.

## Consequences
Release data is untouched by dev work. Other files under the app data dir (such as attachments) are not yet separated; do that in a new decision. Tests must prove the dev/release names and the override rules.
