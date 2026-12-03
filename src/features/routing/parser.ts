/** @adr ADR-0012.D1, ADR-0012.D2 */
export type InlineRoute =
  | { kind: "harness"; harness: string; model: string; effort: string | null }
  | { kind: "team"; name: string };

/** @adr ADR-0012.D4 */
export interface ParsedMessage {
  routes: InlineRoute[];
  promptText: string;
  error?: string;
}

/** Canonical `@harness/model[:effort]` or `@team:name` text of a route.
 * @adr ADR-0012.D4 */
export function formatInlineRoute(route: InlineRoute): string {
  return route.kind === "team" ? `@team:${route.name}` : `@${route.harness}/${route.model}${route.effort ? `:${route.effort}` : ""}`;
}

interface RouteOccurrence { route: InlineRoute; key: string; start: number; end: number }

function scanRoutes(text: string, knownHarnesses: string[], knownTeams: string[]): RouteOccurrence[] {
  const found: RouteOccurrence[] = [];
  let fenced = false;
  for (const match of text.matchAll(/(^[ \t]*```[^\n]*(?:\n|$))|(^|[\s(])(@\S+)/gm)) {
    if (match[1]) { fenced = !fenced; continue; }
    if (fenced) continue;
    const candidate = match[3];
    const token = candidate.replace(/[.,;:!?)\]}'"]+$/, "");
    let route: InlineRoute | null = null;
    if (token.startsWith("@team:")) {
      const name = token.slice(6);
      if (knownTeams.includes(name)) route = { kind: "team", name };
    } else {
      const parsed = /^@([^/\s:]+)\/([^\s:]+)(?::([^\s:]+))?$/.exec(token);
      if (parsed && knownHarnesses.includes(parsed[1])) {
        route = { kind: "harness", harness: parsed[1], model: parsed[2], effort: parsed[3] ?? null };
      }
    }
    if (!route) continue;
    const start = match.index! + match[0].length - candidate.length;
    found.push({ route, key: formatInlineRoute(route), start, end: start + token.length });
  }
  return found;
}

function cutOccurrences(text: string, occurrences: RouteOccurrence[]): string {
  let result = "";
  let last = 0;
  for (const { start, end } of occurrences) {
    result += text.slice(last, start);
    last = end;
  }
  return result + text.slice(last);
}

/** @adr ADR-0012.D1, ADR-0012.D2, ADR-0012.D4 */
export function parseInlineRoute(text: string, knownHarnesses: string[], knownTeams: string[]): ParsedMessage {
  const occurrences = scanRoutes(text, knownHarnesses, knownTeams);
  const routes = [...new Map(occurrences.map((item) => [item.key, item.route])).values()];
  return { routes, promptText: cutOccurrences(text, occurrences) };
}

/** Removes every token of one route from the text, leaving other routes and fenced examples untouched.
 * @adr ADR-0012.D4 */
export function removeInlineRoute(text: string, route: InlineRoute, knownHarnesses: string[], knownTeams: string[]): string {
  const key = formatInlineRoute(route);
  return cutOccurrences(text, scanRoutes(text, knownHarnesses, knownTeams).filter((item) => item.key === key));
}
