/** @adr ADR-0041.D1 */
export type GitHubTab =
  | { id: "list"; kind: "list" }
  | { id: string; kind: "issue" | "pr"; number: number };

/** @adr ADR-0041.D1 */
export interface GitHubTabsState {
  tabs: GitHubTab[];
  activeId: string | null;
}

/** @adr ADR-0041.D1 */
export type GitHubTabsAction =
  | { type: "open-list" }
  | { type: "open-item"; kind: "issue" | "pr"; number: number; background?: boolean }
  | { type: "activate"; id: string }
  | { type: "close"; id: string };

/** @adr ADR-0041.D1 */
export const emptyGitHubTabs: GitHubTabsState = { tabs: [], activeId: null };

/** @adr ADR-0041.D1 */
export function itemTabId(kind: "issue" | "pr", number: number): string {
  return `${kind}:${number}`;
}

/** @adr ADR-0041.D1 */
export function githubTabsReducer(state: GitHubTabsState, action: GitHubTabsAction): GitHubTabsState {
  switch (action.type) {
    case "open-list":
      return state.tabs.some((tab) => tab.id === "list")
        ? { ...state, activeId: "list" }
        : { tabs: [...state.tabs, { id: "list", kind: "list" }], activeId: "list" };
    case "open-item": {
      const id = itemTabId(action.kind, action.number);
      if (state.tabs.some((tab) => tab.id === id)) return action.background ? state : { ...state, activeId: id };
      const tab: GitHubTab = { id, kind: action.kind, number: action.number };
      return { tabs: [...state.tabs, tab], activeId: action.background && state.activeId ? state.activeId : id };
    }
    case "activate":
      return state.tabs.some((tab) => tab.id === action.id) ? { ...state, activeId: action.id } : state;
    case "close": {
      const index = state.tabs.findIndex((tab) => tab.id === action.id);
      if (index < 0) return state;
      const tabs = state.tabs.filter((tab) => tab.id !== action.id);
      if (state.activeId !== action.id) return { ...state, tabs };
      return { tabs, activeId: (tabs[index] ?? tabs[index - 1])?.id ?? null };
    }
  }
}

const tabsKey = (sessionId: number | null) => `bentobox:github:tabs:${sessionId ?? "none"}`;

/** @adr ADR-0041.D3 */
export function loadGitHubTabs(sessionId: number | null): GitHubTabsState {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(tabsKey(sessionId)) ?? "null");
    if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as GitHubTabsState).tabs)) return emptyGitHubTabs;
    const seen = new Set<string>();
    const tabs: GitHubTab[] = [];
    for (const raw of (parsed as GitHubTabsState).tabs as unknown[]) {
      const tab = raw as Partial<GitHubTab> & { number?: unknown };
      if (!tab || typeof tab !== "object") continue;
      let next: GitHubTab | null = null;
      if (tab.kind === "list") next = { id: "list", kind: "list" };
      else if ((tab.kind === "issue" || tab.kind === "pr") && typeof tab.number === "number" && Number.isInteger(tab.number) && tab.number > 0) {
        next = { id: itemTabId(tab.kind, tab.number), kind: tab.kind, number: tab.number };
      }
      if (next && !seen.has(next.id)) { seen.add(next.id); tabs.push(next); }
    }
    const activeId = (parsed as GitHubTabsState).activeId;
    return { tabs, activeId: tabs.some((tab) => tab.id === activeId) ? activeId : tabs[0]?.id ?? null };
  } catch {
    return emptyGitHubTabs;
  }
}

/** @adr ADR-0041.D3 */
export function saveGitHubTabs(sessionId: number | null, state: GitHubTabsState): void {
  try {
    if (state.tabs.length === 0) localStorage.removeItem(tabsKey(sessionId));
    else localStorage.setItem(tabsKey(sessionId), JSON.stringify(state));
  } catch {}
}

/** @adr ADR-0068.D3 */
export function loadProjectGitHubTabs(project: string, sessionId: number | null): GitHubTabsState {
  const key = `bentobox:rightpanel:tabs:${project}`;
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null) return parseTabs(saved);
    const migrated = loadGitHubTabs(sessionId);
    localStorage.setItem(key, JSON.stringify(migrated));
    return migrated;
  } catch { return emptyGitHubTabs; }
}

/** @adr ADR-0068.D3 */
export function saveProjectGitHubTabs(project: string, state: GitHubTabsState): void {
  try { localStorage.setItem(`bentobox:rightpanel:tabs:${project}`, JSON.stringify(state)); } catch {}
}

function parseTabs(value: string): GitHubTabsState {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as GitHubTabsState).tabs)) return emptyGitHubTabs;
    let state = emptyGitHubTabs;
    for (const raw of (parsed as GitHubTabsState).tabs) {
      if (raw?.kind === "list") state = githubTabsReducer(state, { type: "open-list" });
      else if ((raw?.kind === "issue" || raw?.kind === "pr") && Number.isInteger(raw.number) && raw.number > 0) state = githubTabsReducer(state, { type: "open-item", kind: raw.kind, number: raw.number });
    }
    const activeId = (parsed as GitHubTabsState).activeId;
    return { ...state, activeId: state.tabs.some((tab) => tab.id === activeId) ? activeId : state.tabs[0]?.id ?? null };
  } catch { return emptyGitHubTabs; }
}

/** @adr ADR-0041.D2 */
export interface GitHubItemLink {
  owner: string;
  repo: string;
  kind: "issue" | "pr";
  number: number;
}

/** @adr ADR-0041.D2 */
export function parseGitHubItemUrl(href: string): GitHubItemLink | null {
  const match = /^https:\/\/github\.com\/([^/?#\s]+)\/([^/?#\s]+)\/(issues|pull)\/(\d+)(?:[/?#].*)?$/i.exec(href);
  if (!match) return null;
  const number = Number(match[4]);
  return number > 0 ? { owner: match[1], repo: match[2], kind: match[3].toLowerCase() === "pull" ? "pr" : "issue", number } : null;
}
