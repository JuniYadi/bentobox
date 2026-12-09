/** @adr ADR-0076.D1 @adr ADR-0076.D2 */
export type CenterTab =
  | { id: string; type: "session"; sessionId: number }
  | { id: string; type: "file"; root: string; path: string };

/** @adr ADR-0076.D1 */
export interface CenterTabsState { tabs: CenterTab[]; activeId: string | null }
/** @adr ADR-0076.D1 */
export type CenterTabsAction =
  | { type: "open"; tab: CenterTab }
  | { type: "activate"; id: string }
  | { type: "close"; id: string }
  | { type: "close-others"; id: string }
  | { type: "close-right"; id: string }
  | { type: "close-all" }
  | { type: "move"; from: number; to: number }
  | { type: "prune"; sessionIds: ReadonlySet<number> };

/** @adr ADR-0076.D1 */
export const emptyCenterTabs: CenterTabsState = { tabs: [], activeId: null };
/** @adr ADR-0076.D1 */
export const sessionTab = (sessionId: number): CenterTab => ({ id: `session:${sessionId}`, type: "session", sessionId });
/** @adr ADR-0076.D2 */
export const fileTab = (root: string, path: string): CenterTab => ({ id: `file:${root}\n${path}`, type: "file", root, path });

/** The tab shown after `closed` leaves the strip: the one to its right, else the one to its left. */
function neighbour(tabs: CenterTab[], index: number): string | null { return (tabs[index] ?? tabs[index - 1])?.id ?? null; }

/** @adr ADR-0076.D1 @adr ADR-0076.D2 */
export function centerTabsReducer(state: CenterTabsState, action: CenterTabsAction): CenterTabsState {
  switch (action.type) {
    case "open": return state.tabs.some((tab) => tab.id === action.tab.id)
      ? (state.activeId === action.tab.id ? state : { ...state, activeId: action.tab.id })
      : { tabs: [...state.tabs, action.tab], activeId: action.tab.id };
    case "activate": return state.activeId === action.id || !state.tabs.some((tab) => tab.id === action.id) ? state : { ...state, activeId: action.id };
    case "close": {
      const index = state.tabs.findIndex((tab) => tab.id === action.id);
      if (index < 0) return state;
      const tabs = state.tabs.filter((tab) => tab.id !== action.id);
      return { tabs, activeId: state.activeId === action.id ? neighbour(tabs, index) : state.activeId };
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
    case "close-all": return state.tabs.length === 0 ? state : emptyCenterTabs;
    case "move": {
      if (action.from < 0 || action.to < 0 || action.from >= state.tabs.length || action.to >= state.tabs.length || action.from === action.to) return state;
      const tabs = [...state.tabs];
      const [tab] = tabs.splice(action.from, 1);
      tabs.splice(action.to, 0, tab);
      return { ...state, tabs };
    }
    case "prune": {
      const tabs = state.tabs.filter((tab) => tab.type !== "session" || action.sessionIds.has(tab.sessionId));
      if (tabs.length === state.tabs.length) return state;
      const activeId = tabs.some((tab) => tab.id === state.activeId) ? state.activeId : (tabs[tabs.length - 1]?.id ?? null);
      return { tabs, activeId };
    }
  }
}

const KEY = "bentobox:center:tabs";

/** Tabs survive a restart; which one is active is decided by the session the app opens. @adr ADR-0076.D5 */
export function loadCenterTabs(): CenterTabsState {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "null") as { tabs?: unknown[] } | null;
    let state = emptyCenterTabs;
    for (const entry of Array.isArray(value?.tabs) ? value.tabs : []) {
      const tab = entry as Record<string, unknown> | null;
      if (!tab || typeof tab !== "object") continue;
      if (tab.type === "session" && Number.isInteger(tab.sessionId) && (tab.sessionId as number) > 0) state = centerTabsReducer(state, { type: "open", tab: sessionTab(tab.sessionId as number) });
      else if (tab.type === "file" && typeof tab.root === "string" && typeof tab.path === "string" && tab.root && tab.path) state = centerTabsReducer(state, { type: "open", tab: fileTab(tab.root, tab.path) });
    }
    return { ...state, activeId: null };
  } catch { return emptyCenterTabs; }
}

/** @adr ADR-0076.D5 */
export function saveCenterTabs(state: CenterTabsState): void {
  try { localStorage.setItem(KEY, JSON.stringify({ tabs: state.tabs })); } catch { /* Storage is optional. */ }
}
