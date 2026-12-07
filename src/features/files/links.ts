type Handler = (path: string) => boolean;
let handler: Handler | null = null;
/** @adr ADR-0068.D1 */
export function registerFileLinkHandler(next: Handler): () => void { handler = next; return () => { if (handler === next) handler = null; }; }
/** @adr ADR-0068.D1 */
export function routeFileLink(path: string): boolean { return handler?.(path) ?? false; }
