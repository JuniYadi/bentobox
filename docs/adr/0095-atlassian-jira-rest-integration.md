---
adr: ADR-0095
decisions:
  D1:
    title: Authenticate Jira Cloud via Basic Auth API token (and Data Center via PAT) stored in OS keychain, with edit-on-demand settings UI
    state: accepted
    paths: ["src-tauri/src/atlassian/**", "src/features/atlassian/**", "src/features/settings/AtlassianPreferences.tsx", "src/features/settings/SettingsView.tsx"]
    protected: false
    external: true
    research: ["docs/research/atlassian-jira-rest-api.md"]
    use_cases: [ATL-1, ATL-2, ATL-3, ATL-4, ATL-5, ATL-6, ATL-7, ATL-8]
  D2:
    title: Fetch workflow statuses dynamically per project via Jira REST API with universal statusCategory fallback and JQL search
    state: accepted
    paths: ["src-tauri/src/atlassian/**", "src/features/atlassian/**", "src/features/settings/AtlassianPreferences.tsx"]
    protected: false
    external: true
    research: ["docs/research/atlassian-jira-rest-api.md"]
    use_cases: [ATL-9, ATL-15, ATL-16, ATL-17, ATL-19]
  D3:
    title: Provide a multi-tab Jira right-sidebar inspector with ADF-to-Markdown rendering and prompt/session actions
    state: accepted
    paths: ["src-tauri/src/atlassian/**", "src/features/atlassian/**", "src/components/layout/RightPanel.tsx"]
    protected: false
    use_cases: [ATL-10, ATL-11, ATL-12, ATL-13, ATL-14, ATL-18, ATL-20, ATL-21, ATL-22, ATL-23, ATL-24]
  D4:
    title: Surface explicit 401 auth, 429/network degraded (cached rows preserved), and unconfigured states with technical error details
    state: accepted
    paths: ["src-tauri/src/atlassian/**", "src/features/atlassian/**", "src/features/settings/AtlassianPreferences.tsx"]
    protected: false
    use_cases: [ATL-30, ATL-31, ATL-32, ATL-33, ATL-34, ATL-35, ATL-36]
---

# ADR-0095: Atlassian (Jira) Native REST API Integration

Design specs: [`atlassian-settings.md`](../design/atlassian-settings.md), [`atlassian-sidebar.md`](../design/atlassian-sidebar.md), [`atlassian-error.md`](../design/atlassian-error.md).  
Research: [`atlassian-jira-rest-api.md`](../research/atlassian-jira-rest-api.md).

## Context

Users want an Atlassian (Jira) integration alongside the existing GitHub right sidebar so they can browse tickets, inspect details, and send ticket context directly into BentoBox sessions/prompts. Unlike GitHub (`gh` CLI), Atlassian integration will talk directly to the Jira REST API from the Rust backend so it requires no external CLI binary and gives deterministic UI performance.

Workflow status names differ across Jira projects/instances, so hardcoding status lists breaks on real boards. Credentials must never be written to SQLite or project config files, and when already connected, Settings should hide the credential/token form behind an **Edit connection** action.

## API Inventory (Endpoints Used)

| Purpose | Method & Endpoint (Cloud v3) | Auth | Notes |
|---|---|---|---|
| Verify credentials & current user | `GET /rest/api/3/myself` | Basic (`email:token`) / Bearer PAT | Used on **Save & verify** and **Test** connection |
| Fetch workflow statuses per project | `GET /rest/api/3/project/{projectIdOrKey}/statuses` | Basic / Bearer PAT | Deduplicated across issue types and cached per project key |
| Search & filter issues (JQL) | `POST /rest/api/3/search/jql` | Basic / Bearer PAT | Supports keyword, `statusCategory`, exact status, `assignee = currentUser()`, and optional custom JQL |
| Fetch issue detail & comments | `GET /rest/api/3/issue/{issueIdOrKey}` | Basic / Bearer PAT | Returns metadata, ADF description, and comments for detail tab & prompt builder |
| Open issue in browser | `{siteUrl}/browse/{issueKey}` | Browser session | Opened via OS default browser handler |

> **Data Center / Server note:** When deployment mode is set to Data Center, the client uses `Authorization: Bearer <PAT>` and targets `/rest/api/2/*` where v3 endpoints are unavailable (exact live verification tracked in Open tasks).

## Decision

### D1: Credentials, OS Keychain & Edit-on-Demand Settings UI
- Store only non-secret settings (deployment type, `siteUrl`, `email`, defaults) in the settings store; store the API token / PAT exclusively in the OS keychain (`bentobox.atlassian.token`).
- Verify credentials against `GET /rest/api/3/myself` before saving. Never persist unverified or invalid credentials.
- When already connected, hide the credential/token form behind **Edit connection** (`ATL-5`). Clicking **Disconnect** deletes the keychain entry and re-opens the form.
- Defaults in Settings use accessible pill toggle switches (`role="switch"`), not native checkboxes.

### D2: Dynamic Workflow Status Fetching & Universal Fallback
- Do not hardcode project-specific status names. Fetch valid statuses dynamically from `GET /rest/api/3/project/{projectIdOrKey}/statuses` and cache them per project key (with a manual **Fetch** trigger in Settings and **Refresh** in the sidebar).
- Provide universal Jira `statusCategory` filters (`All`, `To Do`, `Active`, `Done`) as a reliable fallback when a project has not been fetched yet or uses custom workflows.
- Execute list searches via `POST /rest/api/3/search/jql`, supporting an optional custom JQL override.

### D3: Right-Sidebar Jira Inspector & Prompt Actions
- Mirror the GitHub right-sidebar tab pattern: a `Jira` list tab plus per-issue detail tabs (e.g. `BENTO-142`) with inline chat key links opening the corresponding tab.
- Convert Jira v3 ADF descriptions to Markdown in the Rust/frontend layer; optionally show a warning when complex ADF blocks (tables, panels, macros) are simplified.
- Provide **Start session**, **Preview**, **Use as prompt**, and **Open ↗** actions, with optional inclusion of recent comments controlled by Settings.

### D4: Explicit Error & Degraded States
- `401 Unauthorized`: stop retrying automatically, show **Authentication failed** with a primary CTA to **Update token in Settings** and expandable error details (`GET /rest/api/3/myself → 401`).
- `429 Too Many Requests` / network timeout: display a warning banner with `Retry-After` guidance and **Retry now** while keeping previously cached rows visible.
- Unconfigured: show a concise setup card linking directly to Settings → Atlassian.
- Settings inline error: display failed verification error directly inside the form without overwriting saved credentials.

## Consequences
- No external Atlassian CLI dependency is required; all calls run bounded in Rust with timeouts and secret redaction.
- Status filters adapt accurately to any Jira workflow while still offering one-click category filtering.
- Hiding the token form when connected reduces visual clutter and minimizes accidental exposure.
- **Open tasks before implementation:**
  - Verify live pagination contract between Cloud `/rest/api/3/search/jql` (`nextPageToken`) and Data Center `/rest/api/2/search`.
  - Define exact Rust crate/keychain integration for macOS/Windows/Linux credential storage.
  - Decide whether to add a bundled `mcp-atlassian` recommended MCP entry alongside the native REST client for agent tool calls.
