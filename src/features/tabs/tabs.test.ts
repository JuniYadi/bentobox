import { describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { centerTabsReducer, emptyCenterTabs, fileTab, loadCenterTabs, saveCenterTabs, sessionTab } from "./tabs";
GlobalRegistrator.register();

describe("[ADR-0076.D1] center tabs", () => {
  test("opening a session twice keeps one tab and activates it", () => {
    let state = centerTabsReducer(emptyCenterTabs, { type: "open", tab: sessionTab(1) });
    state = centerTabsReducer(state, { type: "open", tab: sessionTab(2) });
    state = centerTabsReducer(state, { type: "open", tab: sessionTab(1) });
    expect(state.tabs.map((tab) => tab.id)).toEqual(["session:1", "session:2"]);
    expect(state.activeId).toBe("session:1");
  });

  test("closing the active tab activates its right neighbour, else the left, else nothing", () => {
    let state = emptyCenterTabs;
    for (const id of [1, 2, 3]) state = centerTabsReducer(state, { type: "open", tab: sessionTab(id) });
    state = centerTabsReducer(state, { type: "activate", id: "session:2" });
    state = centerTabsReducer(state, { type: "close", id: "session:2" });
    expect(state.activeId).toBe("session:3");
    state = centerTabsReducer(state, { type: "close", id: "session:3" });
    expect(state.activeId).toBe("session:1");
    state = centerTabsReducer(state, { type: "close", id: "session:1" });
    expect(state).toEqual(emptyCenterTabs);
  });

  test("closing a background tab leaves the active tab alone and unknown ids are ignored", () => {
    let state = centerTabsReducer(emptyCenterTabs, { type: "open", tab: sessionTab(1) });
    state = centerTabsReducer(state, { type: "open", tab: sessionTab(2) });
    expect(centerTabsReducer(state, { type: "close", id: "session:1" }).activeId).toBe("session:2");
    expect(centerTabsReducer(state, { type: "close", id: "session:9" })).toBe(state);
    expect(centerTabsReducer(state, { type: "activate", id: "session:9" })).toBe(state);
  });

  test("pruning drops tabs for sessions that no longer exist but keeps file tabs", () => {
    let state = emptyCenterTabs;
    for (const tab of [sessionTab(1), fileTab("/p", "a.ts"), sessionTab(2)]) state = centerTabsReducer(state, { type: "open", tab });
    state = centerTabsReducer(state, { type: "prune", sessionIds: new Set([1]) });
    expect(state.tabs.map((tab) => tab.id)).toEqual(["session:1", "file:/p\na.ts"]);
    expect(state.activeId).toBe("file:/p\na.ts");
  });

  test("batch close actions: close-others, close-right, and close-all", () => {
    let state = emptyCenterTabs;
    for (const id of [1, 2, 3, 4]) state = centerTabsReducer(state, { type: "open", tab: sessionTab(id) });
    state = centerTabsReducer(state, { type: "close-right", id: "session:2" });
    expect(state.tabs.map((tab) => tab.id)).toEqual(["session:1", "session:2"]);
    expect(state.activeId).toBe("session:2");
    state = centerTabsReducer(state, { type: "close-others", id: "session:1" });
    expect(state.tabs.map((tab) => tab.id)).toEqual(["session:1"]);
    expect(state.activeId).toBe("session:1");
    state = centerTabsReducer(state, { type: "close-all" });
    expect(state).toEqual(emptyCenterTabs);
  });

  test("moving a tab reorders tabs without changing activeId", () => {
    let state = emptyCenterTabs;
    for (const id of [1, 2, 3]) state = centerTabsReducer(state, { type: "open", tab: sessionTab(id) });
    state = centerTabsReducer(state, { type: "move", from: 2, to: 0 });
    expect(state.tabs.map((tab) => tab.id)).toEqual(["session:3", "session:1", "session:2"]);
    expect(state.activeId).toBe("session:3");
  });
});

describe("[ADR-0076.D2] file tabs", () => {
  test("the same path in two projects is two tabs; the same project and path is one", () => {
    let state = centerTabsReducer(emptyCenterTabs, { type: "open", tab: fileTab("/a", "x.ts") });
    state = centerTabsReducer(state, { type: "open", tab: fileTab("/b", "x.ts") });
    state = centerTabsReducer(state, { type: "open", tab: fileTab("/a", "x.ts") });
    expect(state.tabs).toHaveLength(2);
    expect(state.activeId).toBe(fileTab("/a", "x.ts").id);
  });
});

describe("[ADR-0076.D5] persistence", () => {
  test("round-trips tabs without an active tab and ignores garbage", () => {
    localStorage.clear();
    let state = centerTabsReducer(emptyCenterTabs, { type: "open", tab: sessionTab(4) });
    state = centerTabsReducer(state, { type: "open", tab: fileTab("/p", "src/a.ts") });
    saveCenterTabs(state);
    expect(loadCenterTabs()).toEqual({ tabs: state.tabs, activeId: null });
    localStorage.setItem("bentobox:center:tabs", JSON.stringify({ tabs: [null, { type: "session", sessionId: -1 }, { type: "file", root: "", path: "x" }, 7, { type: "session", sessionId: 5 }] }));
    expect(loadCenterTabs().tabs.map((tab) => tab.id)).toEqual(["session:5"]);
    localStorage.setItem("bentobox:center:tabs", "{not json");
    expect(loadCenterTabs()).toEqual(emptyCenterTabs);
  });
});
