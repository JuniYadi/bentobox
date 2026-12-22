# Atlassian Jira REST API Integration — Research Notes

**Retrieved:** 2026-12-22  
**Target API version:** Jira Cloud REST API v3 (and Data Center/Server PAT compatibility note)

## Sources
- Jira Cloud REST API v3 — Issue search (`/rest/api/3/search/jql`): https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/
- Jira Cloud REST API v3 — Myself (`/rest/api/3/myself`): https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-myself/
- Jira Cloud REST API v3 — Projects & statuses (`/rest/api/3/project/{projectIdOrKey}/statuses`): https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-projects/
- Jira Cloud REST API v3 — Issues (`/rest/api/3/issue/{issueIdOrKey}`): https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/
- Jira Cloud Basic Auth with API tokens: https://developer.atlassian.com/cloud/jira/platform/basic-auth-for-rest-apis/

## Facts relied on

1. **Authentication**
   - Jira Cloud supports HTTP Basic Auth using `email:api_token` (base64-encoded in `Authorization: Basic ...`). API tokens are created at `https://id.atlassian.com/manage-profile/security/api-tokens`.
   - Jira Data Center/Server supports Personal Access Tokens (PAT) sent as `Authorization: Bearer <token>`.
   - `GET /rest/api/3/myself` requires authentication (cannot be called anonymously) and returns `accountId`, `displayName`, `emailAddress`, time zone, and locale.

2. **Dynamic workflow statuses vs universal categories**
   - Workflow status names vary per Jira project and issue type (e.g. `Backlog`, `In QA`, `UAT`, `Blocked`).
   - `GET /rest/api/3/project/{projectIdOrKey}/statuses` returns valid statuses for a project grouped by issue type.
   - Each Jira status belongs to one of the standard `statusCategory` values (`new` / To Do, `indeterminate` / In Progress, `done` / Done), which provides a reliable universal fallback across all instances.

3. **Issue search & detail**
   - `POST /rest/api/3/search/jql` is preferred over `GET` when JQL queries may be long or contain complex filters; accepts JSON body (`jql`, `fields`, `maxResults`, pagination token).
   - `GET /rest/api/3/issue/{issueIdOrKey}` returns full issue metadata, description (in Atlassian Document Format / ADF on v3), and comments.
   - Rate limiting returns HTTP `429 Too Many Requests` (optionally with `Retry-After`).
   - Invalid/revoked credentials return HTTP `401 Unauthorized`.

## What was not verified yet
- Exact pagination field differences between Cloud `/rest/api/3/search/jql` (`nextPageToken`) and older Data Center `/rest/api/2/search` (`startAt` / `total`) against a live instance.
- Full ADF node coverage matrix for complex embedded macros/tables (MVP will render common nodes and show a simplified-ADF fallback warning when configured).

## Options considered
- **MCP server only:** fastest for agent tool access, but not optimized for fast deterministic right-sidebar browsing/filtering UI.
- **Native REST API + OS keychain (chosen for UI integration):** deterministic list/detail rendering, clean error states (`401`, `429`, unconfigured), and zero external CLI dependency.
- **OAuth 2.0 (3LO):** smoother end-user login, deferred because it requires registering an OAuth app, callback handling, `cloudId` lookup, and refresh-token rotation.
