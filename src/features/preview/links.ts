import { isPreviewableUrl } from "./api";

type Handler = (url: string) => boolean;

let handler: Handler | null = null;

/** @adr ADR-0090.D2 */
export function registerWebPreviewLinkHandler(next: Handler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

/** @adr ADR-0090.D2 */
export function routeWebPreviewLink(href: string): boolean {
  if (!isPreviewableUrl(href) || !handler) return false;
  try {
    return handler(href);
  } catch {
    return false;
  }
}
