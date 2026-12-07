/**
 * Whether an `@token` is a file reference rather than a route attempt. A token `@a/b` is a file
 * when `a` is not a known harness and its last segment contains a dot or it ends with `/`.
 * @adr ADR-0067.D3
 */
export function isFileReference(token: string, knownHarnesses: readonly string[]): boolean {
  if (!token.startsWith("@") || token.startsWith("@team:")) return false;
  const path = token.slice(1);
  const first = path.split("/")[0];
  if (!path.includes("/") || knownHarnesses.includes(first)) return false;
  return path.endsWith("/") || (path.split("/").pop() ?? "").includes(".");
}
