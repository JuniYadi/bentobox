import { invoke } from "@tauri-apps/api/core";

/** @adr ADR-0095.D1 */
export type AtlassianDeploymentType = "cloud" | "data_center";

/** @adr ADR-0095.D4 */
export interface AtlassianError {
  kind: "auth" | "rate_limited" | "network" | "unconfigured" | "http";
  status?: number | null;
  message: string;
  endpoint: string;
  retry_after_secs?: number | null;
}

/** @adr ADR-0095.D1 */
export interface AtlassianStatus {
  configured: boolean;
  connected: boolean;
  deployment_type: AtlassianDeploymentType;
  site_url: string;
  email: string;
  account_name?: string | null;
  last_verified_at?: string | null;
  latency_ms?: number | null;
}

/** @adr ADR-0095.D2 */
export interface JiraIssueSummary {
  key: string;
  summary: string;
  status: string;
  status_category: string;
  issue_type: string;
  priority?: string | null;
  assignee?: string | null;
  updated: string;
  url: string;
}

/** @adr ADR-0095.D3 */
export interface JiraComment {
  id: string;
  author: string;
  body: string;
  created: string;
}

/** @adr ADR-0095.D3 */
export interface JiraIssueDetail {
  key: string;
  summary: string;
  status: string;
  status_category: string;
  issue_type: string;
  priority?: string | null;
  reporter?: string | null;
  assignee?: string | null;
  project_key: string;
  labels: string[];
  description_markdown: string;
  adf_simplified: boolean;
  comments: JiraComment[];
  created: string;
  updated: string;
  url: string;
}

/** @adr ADR-0095.D1 */
export interface SaveCredentialsRequest {
  deployment_type: AtlassianDeploymentType;
  site_url: string;
  email: string;
  token?: string;
}

/** @adr ADR-0095.D2 */
export interface SearchIssuesRequest {
  project_key?: string;
  query?: string;
  status_category?: string;
  exact_status?: string;
  assigned_to_me?: boolean;
  custom_jql?: string;
  max_results?: number;
}

/** @adr ADR-0095.D4 */
export function parseAtlassianError(cause: unknown): AtlassianError {
  const raw = cause instanceof Error ? cause.message : String(cause);
  try {
    const parsed = JSON.parse(raw) as Partial<AtlassianError>;
    if (parsed && typeof parsed.kind === "string" && typeof parsed.message === "string") {
      return {
        kind: parsed.kind as AtlassianError["kind"],
        status: typeof parsed.status === "number" ? parsed.status : null,
        message: parsed.message,
        endpoint: typeof parsed.endpoint === "string" ? parsed.endpoint : "",
        retry_after_secs: typeof parsed.retry_after_secs === "number" ? parsed.retry_after_secs : null,
      };
    }
  } catch {
    // Non-JSON error string.
  }
  return { kind: "http", message: raw, endpoint: "" };
}

/** @adr ADR-0095.D1 */
export const atlassianGetStatus = () => invoke<AtlassianStatus>("atlassian_get_status");

/** @adr ADR-0095.D1 */
export const atlassianTestConnection = () => invoke<AtlassianStatus>("atlassian_test_connection");

/** @adr ADR-0095.D1 */
export const atlassianSaveCredentials = (req: SaveCredentialsRequest) =>
  invoke<AtlassianStatus>("atlassian_save_credentials", { req });

/** @adr ADR-0095.D1 */
export const atlassianDisconnect = () => invoke<void>("atlassian_disconnect");

/** @adr ADR-0095.D2 */
export const atlassianFetchProjectStatuses = (projectKey: string) =>
  invoke<string[]>("atlassian_fetch_project_statuses", { projectKey });

/** @adr ADR-0095.D2 */
export const atlassianSearchIssues = (req: SearchIssuesRequest) =>
  invoke<JiraIssueSummary[]>("atlassian_search_issues", { req });

/** @adr ADR-0095.D3 */
export const atlassianGetIssueDetail = (issueKey: string) =>
  invoke<JiraIssueDetail>("atlassian_get_issue_detail", { issueKey });

/** @adr ADR-0095.D3 */
export const atlassianOpenUrl = (url: string) => invoke<void>("atlassian_open_url", { url });
