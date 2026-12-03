import { parseGitHubItemUrl, type GitHubItemLink } from "./tabs";

/** Resolves to true when the link was opened in a GitHub tab. */
type Handler = (link: GitHubItemLink) => Promise<boolean>;

let handler: Handler | null = null;

/** @adr ADR-0041.D2 */
export function registerGitHubLinkHandler(next: Handler): () => void {
  handler = next;
  return () => { if (handler === next) handler = null; };
}

/** @adr ADR-0041.D2 */
export async function routeGitHubLink(href: string): Promise<boolean> {
  const link = parseGitHubItemUrl(href);
  if (!link || !handler) return false;
  try { return await handler(link); } catch { return false; }
}
