---
adr: ADR-0086
decisions:
  D1:
    title: Every BentoBox SQLite file opens in WAL mode with synchronous NORMAL and incremental auto_vacuum
    state: proposed
    paths: ["src-tauri/src/db/**"]
    protected: false
    use_cases: []
  D2:
    title: The main database is integrity-checked at startup and a failure opens a recovery screen instead of starting silently
    state: proposed
    paths: ["src-tauri/src/db/**", "src/features/storage/**"]
    protected: false
    use_cases: []
  D3:
    title: The main database is backed up daily with the SQLite online backup API, keeping the last 3 copies
    state: proposed
    paths: ["src-tauri/src/db/**"]
    protected: false
    use_cases: []
  D4:
    title: One Data & Retention page in Settings shows every database, log, backup and history, with their cleanup actions
    state: proposed
    paths: ["src/features/settings/SettingsView.tsx", "src/features/storage/**", "src-tauri/src/db/**"]
    protected: false
    use_cases: []
  D5:
    title: Chat history, MCP audit and permission history each have a user-set retention in days (default 90, or Never), cleaned automatically
    state: proposed
    paths: ["src/features/storage/**", "src-tauri/src/db/**", "src-tauri/src/settings/**"]
    protected: false
    use_cases: []
---

# ADR-0086: Database Durability and Storage

## Context
`Store::open` (`src-tauri/src/db/mod.rs`) sets only `foreign_keys` and `busy_timeout`. It uses SQLite's default rollback journal, never checks integrity, never vacuums and makes no backups. One release database was already 48 MB on 2026-12-11.

A crash, power loss or full disk can corrupt the file, and today the user would only see a failure to start or missing data. That breaks the no-silent-UI rule. New databases (for example the MCP audit database, ADR-0085) need the same rules, so these rules apply to every SQLite file BentoBox opens.

The path rules of ADR-0071 stay: debug and release builds use separate files, and `BENTOBOX_DB_PATH` overrides the main path.

## Decision

### D1: Connection settings
- Every connection sets `journal_mode = WAL`, `synchronous = NORMAL`, `foreign_keys = ON` and `busy_timeout = 5000`.
- New database files are created with `auto_vacuum = INCREMENTAL`.
- An existing file without incremental auto_vacuum is converted once with `VACUUM`. The app shows a "Optimizing database…" screen with a spinner while this runs, and the database file is backed up first (D3).
- `PRAGMA incremental_vacuum` runs after any bulk delete.

### D2: Integrity check and recovery
- `PRAGMA quick_check` runs on the main database at startup.
- On failure the app does not continue. It shows a recovery screen with three choices:
  - **Restore the latest backup.** Shows the backup's date.
  - **Start fresh.**
  - **Quit.**
- With either restore or start fresh, the broken file is kept as `bentobox.corrupt-<UTC time>.sqlite`.
- The failure is written to the diagnostic log.

### D3: Backups
- Once a day, at startup or after 24 hours of running, the main database is copied with the SQLite online backup API to `<app_data_dir>/backups/bentobox-<UTC date>.sqlite`.
- The newest 3 copies are kept.
- A failed backup shows a status-bar warning and is logged. It never blocks the app.

### D4: One Data & Retention page
Settings gains **Data & Retention**. Everything about stored data is on this one page:

**Storage**
- Path and size of the main database, the audit database (ADR-0085) and the log folder (ADR-0087).
- **Open data folder** and **Open log folder**.

**Backups**
- The list of backups (D3) with dates.
- **Back up now** and **Restore…**. Restore asks for confirmation, then restarts the app.

**Retention**
One row for each kind of history (D5). Each row shows:
- the retention setting
- the row count and size
- the last cleanup time and its result
- **Clean now**, which shows a confirmation with the count first

**History**
Tabs that view the stored rows, filterable by project, session and date:
- **MCP audit** (ADR-0085.D7)
- **Permission decisions** (ADR-0079)

Existing history views move here. Settings → Permissions keeps only its rules.

### D5: Retention
- **Chat history.** Each kind of history has a setting: a number of days (1 to 3650) or **Never**. The default is 90 days.
  - Covers sessions and their transcript `events` (ADR-0049).
  - A session is deleted when its last activity is older than N days.
  - Never deleted: sessions that are running, have queued tasks or are favorited.
- **MCP audit.** Same day setting, plus a fixed cap of the newest 10,000 rows.
- **Permission decisions** (`permission_history`, ADR-0079). Same day setting. Saved permission rules are never deleted by retention.
- **When cleanup runs.** At startup and every 24 hours. Afterwards it runs `incremental_vacuum`.
- **What gets recorded.** Each run records what it deleted (counts only) and appears in the Retention row. A failed run shows a status-bar warning and is logged.
- **Lowering a setting.** Lowering a retention value shows how many items the next cleanup will delete before the change is saved.
- **Settings storage.** Values live in the existing settings store.

## Considered Options
- **Never pruning chat history.** Rejected: the main database grows without bound. The user sets the trade-off instead.
- **Separate settings pages for each history.** Rejected: the user wants one place for all stored data.
- **Full `VACUUM` on a schedule.** Rejected: it rewrites the whole file and blocks writes. Incremental vacuum is enough.
- **Copying the file for backup.** Rejected: unsafe while the database is open. The backup API is consistent.

## Consequences
- A crash is far less likely to corrupt data, and corruption is never silent.
- Disk use grows by up to 3 backup copies.
- Old chats disappear after 90 days unless the user changes the setting. Favoriting a session keeps it.
- The one-time `VACUUM` on upgrade can take seconds on large files.
- Tests must prove:
  - The pragmas are set on open.
  - A corrupt file triggers the recovery path and is kept under the corrupt name.
  - Backup rotation keeps exactly 3 copies.
  - Retention deletes only sessions whose last activity is older than N days.
  - Retention never deletes running, queued or favorited sessions.
  - Never disables cleanup.
  - The default is 90 days.
  - Saved permission rules survive cleanup.
