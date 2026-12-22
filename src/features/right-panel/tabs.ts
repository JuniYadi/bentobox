import { parseGitHubItemUrl } from "../github/tabs";

/** @adr ADR-0068.D1 @adr ADR-0068.D2 */
export type RightPanelTab =
  | { id: string; type: "github-list" | "jira-list" | "files" | "git"; params: Record<string, never> }
  | { id: string; type: "issue" | "pr"; params: { number: number; url?: string } }
  | { id: string; type: "jira-issue"; params: { key: string } }
  | { id: string; type: "terminal"; params: { ssh: boolean } }
  | { id: string; type: "file"; params: { path: string }; preview?: boolean }
  | { id: string; type: "preview"; params: { url: string } };

export interface RightPanelState { tabs: RightPanelTab[]; activeId: string | null }
export type RightPanelAction =
  | { type: "open"; tab: RightPanelTab; background?: boolean }
  | { type: "activate"; id: string }
  | { type: "close"; id: string }
  | { type: "close-others"; id: string }
  | { type: "close-right"; id: string }
  | { type: "close-all" }
  | { type: "move"; from: number; to: number }
  | { type: "pin"; id: string }
  | { type: "set-preview-url"; id: string; url: string };

/** @adr ADR-0068.D1 */
export const emptyRightPanel: RightPanelState = { tabs: [], activeId: null };

/** @adr ADR-0068.D1 */
export function githubRightPanelTabId(kind: "issue" | "pr", number: number, url?: string): string {
  const parsed = url ? parseGitHubItemUrl(url) : null;
  return parsed ? `${parsed.kind}:${parsed.owner.toLowerCase()}/${parsed.repo.toLowerCase()}:${parsed.number}` : `${kind}:${number}`;
}

/** @adr ADR-0068.D1 @adr ADR-0068.D2 */
export function rightPanelReducer(state: RightPanelState, action: RightPanelAction): RightPanelState {
  switch (action.type) {
    case "open": {
      const existing = state.tabs.find((tab) => tab.id === action.tab.id);
      if (existing) {
        const tabs = action.tab.type === "file" && !action.tab.preview
          ? state.tabs.map((tab) => tab.id === existing.id && tab.type === "file" ? { ...tab, preview: false } : tab)
          : (action.tab.type === "issue" || action.tab.type === "pr") && action.tab.params.url && existing.type === action.tab.type && existing.params.url !== action.tab.params.url
            ? state.tabs.map((tab) => tab.id === existing.id ? action.tab : tab)
            : state.tabs;
        return { ...state, tabs, activeId: action.background && state.activeId ? state.activeId : existing.id };
      }
      const previewIndex = action.tab.type === "file" && action.tab.preview ? state.tabs.findIndex((tab) => tab.type === "file" && tab.preview) : -1;
      const tabs = [...state.tabs];
      if (previewIndex >= 0) tabs[previewIndex] = action.tab; else tabs.push(action.tab);
      return { tabs, activeId: action.background && state.activeId && state.activeId !== state.tabs[previewIndex]?.id ? state.activeId : action.tab.id };
    }
    case "activate": return state.tabs.some((tab) => tab.id === action.id) ? { ...state, activeId: action.id } : state;
    case "close": {
      const index = state.tabs.findIndex((tab) => tab.id === action.id);
      if (index < 0) return state;
      const tabs = state.tabs.filter((tab) => tab.id !== action.id);
      return { tabs, activeId: state.activeId === action.id ? (tabs[index] ?? tabs[index - 1])?.id ?? null : state.activeId };
    }
    case "close-others": {
      const target = state.tabs.find((tab) => tab.id === action.id);
      if (!target || state.tabs.length <= 1) return state;
      return { tabs: [target], activeId: target.id };
    }
    case "close-right": {
      const index = state.tabs.findIndex((tab) => tab.id === action.id);
      if (index < 0 || index >= state.tabs.length - 1) return state;
      const tabs = state.tabs.slice(0, index + 1);
      const activeId = tabs.some((tab) => tab.id === state.activeId) ? state.activeId : action.id;
      return { tabs, activeId };
    }
    case "close-all": return state.tabs.length === 0 ? state : emptyRightPanel;
    case "move": {
      if (action.from < 0 || action.to < 0 || action.from >= state.tabs.length || action.to >= state.tabs.length || action.from === action.to) return state;
      const tabs = [...state.tabs];
      const [tab] = tabs.splice(action.from, 1); tabs.splice(action.to, 0, tab);
      return { ...state, tabs };
    }
    case "pin": return { ...state, tabs: state.tabs.map((tab) => tab.type === "file" && tab.id === action.id && tab.preview ? { ...tab, preview: false } : tab) };
    case "set-preview-url": return { ...state, tabs: state.tabs.map((tab) => tab.type === "preview" && tab.id === action.id ? { ...tab, params: { url: action.url } } : tab) };
  }
}

/** @adr ADR-0068.D3 */
export function loadRightPanelTabs(project: string, sessionIds: readonly number[]): RightPanelState {
  try {
    const saved = localStorage.getItem(`bentobox:rightpanel:tabs:${project}`);
    const parse = (raw: string): RightPanelState => {
      try {
      const value = JSON.parse(raw) as { tabs?: Array<Record<string, unknown>>; activeId?: string | null };
      let state = emptyRightPanel;
      for (const entry of Array.isArray(value.tabs) ? value.tabs : []) {
        let tab: RightPanelTab | null = null;
        const type = entry.type ?? entry.kind;
        const params = entry.params && typeof entry.params === "object" ? entry.params as Record<string, unknown> : entry;
        if (type === "list" || type === "github-list") tab = { id: "list", type: "github-list", params: {} };
        else if (type === "jira-list") tab = { id: "jira-list", type: "jira-list", params: {} };
        else if (type === "jira-issue" && typeof params.key === "string" && params.key.trim()) tab = { id: `jira:${params.key.toUpperCase()}`, type: "jira-issue", params: { key: params.key.toUpperCase() } };
        else if (type === "files") tab = { id: "files", type: "files", params: {} };
        else if (type === "git") tab = { id: "git", type: "git", params: {} };
        else if ((type === "issue" || type === "pr") && typeof params.number === "number" && Number.isInteger(params.number) && params.number > 0) {
          const parsed = typeof params.url === "string" ? parseGitHubItemUrl(params.url) : null;
          const url = parsed ? `https://github.com/${parsed.owner}/${parsed.repo}/${parsed.kind === "pr" ? "pull" : "issues"}/${parsed.number}` : undefined;
          tab = { id: githubRightPanelTabId(type, params.number, url), type, params: url ? { number: params.number, url } : { number: params.number } };
        }
        else if (type === "terminal" && typeof entry.id === "string" && entry.id.startsWith("term:")) tab = { id: entry.id, type: "terminal", params: { ssh: params.ssh === true } };
        else if (type === "file" && typeof params.path === "string" && params.path) tab = { id: `file:${params.path}`, type, params: { path: params.path }, preview: entry.preview === true };
        else if (type === "preview" && typeof params.url === "string") tab = { id: typeof entry.id === "string" && entry.id.startsWith("preview:") ? entry.id : `preview:${params.url || crypto.randomUUID()}`, type: "preview", params: { url: params.url } };
        if (tab) state = rightPanelReducer(state, { type: "open", tab, background: true });
      }
      if (value.activeId) state = rightPanelReducer(state, { type: "activate", id: value.activeId });
      if (Array.isArray(value.tabs) && value.tabs.length > 0 && !state.tabs.length) state = rightPanelReducer(state, { type: "open", tab: { id: "list", type: "github-list", params: {} } });
      return state;
      } catch { return emptyRightPanel; }
    };
    if (saved !== null && localStorage.getItem(`bentobox:rightpanel:migrated:${project}`) === "1") return parse(saved);
    let state = saved === null ? emptyRightPanel : parse(saved);
    for (const sessionId of sessionIds) {
      const old = localStorage.getItem(`bentobox:github:tabs:${sessionId}`);
      if (!old) continue;
      for (const tab of parse(old).tabs) state = rightPanelReducer(state, { type: "open", tab, background: true });
    }
    if (!state.tabs.length) state = rightPanelReducer(state, { type: "open", tab: { id: "list", type: "github-list", params: {} } });
    localStorage.setItem(`bentobox:rightpanel:tabs:${project}`, JSON.stringify(state));
    localStorage.setItem(`bentobox:rightpanel:migrated:${project}`, "1");
    return state;
  } catch { return emptyRightPanel; }
}
/** @adr ADR-0068.D3 */
export function saveRightPanelTabs(project: string, state: RightPanelState): void {
  try { localStorage.setItem(`bentobox:rightpanel:tabs:${project}`, JSON.stringify(state)); } catch { /* Storage is optional. */ }
}
