/** @adr ADR-0095.D3 */
export interface JiraIssueLink {
  key: string;
  url: string;
}

const JIRA_KEY_RE = /^[A-Z][A-Z0-9_]*-\d+$/;
const BROWSE_PATH_RE = /\/browse\/([A-Za-z][A-Za-z0-9_]*-\d+)(?:\/|$)/;

function normalizeBaseUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    parsed.pathname = parsed.pathname.replace(/\/+$/, "");
    parsed.search = "";
    parsed.hash = "";
    return parsed;
  } catch {
    return null;
  }
}

/**
 * @adr ADR-0095.D3
 * Parses a Jira issue URL (`/browse/KEY-123` or `?selectedIssue=KEY-123`).
 * When `siteUrl` is provided, verifies the link shares the same origin (and
 * optional base path) regardless of project key.
 */
export function parseJiraIssueUrl(href: string, siteUrl?: string): JiraIssueLink | null {
  let target: URL;
  try {
    target = new URL(href.trim());
  } catch {
    return null;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return null;

  let basePath = "";
  if (siteUrl !== undefined) {
    const base = normalizeBaseUrl(siteUrl);
    if (!base) return null;
    if (target.origin !== base.origin) return null;
    if (base.pathname && base.pathname !== "/") {
      if (!(target.pathname === base.pathname || target.pathname.startsWith(`${base.pathname}/`))) {
        return null;
      }
      basePath = base.pathname;
    }
  }

  const relativePath = basePath ? target.pathname.slice(basePath.length) : target.pathname;
  const browseMatch = BROWSE_PATH_RE.exec(relativePath);
  const selectedIssue = target.searchParams.get("selectedIssue")?.trim() ?? "";
  const rawKey = browseMatch?.[1] ?? (JIRA_KEY_RE.test(selectedIssue.toUpperCase()) ? selectedIssue : "");
  const key = rawKey.toUpperCase();
  if (!JIRA_KEY_RE.test(key)) return null;

  return { key, url: target.toString() };
}

type Handler = (href: string) => Promise<boolean>;

let handler: Handler | null = null;

/** @adr ADR-0095.D3 */
export function registerJiraLinkHandler(next: Handler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

/** @adr ADR-0095.D3 */
export async function routeJiraLink(href: string): Promise<boolean> {
  if (!parseJiraIssueUrl(href) || !handler) return false;
  try {
    return await handler(href);
  } catch {
    return false;
  }
}
