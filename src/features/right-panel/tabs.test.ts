import { describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { emptyRightPanel, githubRightPanelTabId, loadRightPanelTabs, rightPanelReducer, saveRightPanelTabs, type RightPanelTab } from "./tabs";
GlobalRegistrator.register();
const file = (path: string, preview = true): RightPanelTab => ({ id: `file:${path}`, type: "file", params: { path }, preview });
describe("[ADR-0068.D1] [ADR-0068.D2] right panel tabs", () => {
  test("replaces the preview, pins it, and moves tabs without losing active state", () => {
    let state = rightPanelReducer(emptyRightPanel, { type: "open", tab: file("a") });
    state = rightPanelReducer(state, { type: "open", tab: file("b") });
    expect(state.tabs.map((tab) => tab.id)).toEqual(["file:b"]);
    state = rightPanelReducer(state, { type: "pin", id: "file:b" });
    state = rightPanelReducer(state, { type: "open", tab: file("c") });
    state = rightPanelReducer(state, { type: "move", from: 1, to: 0 });
    expect(state.tabs.map((tab) => tab.id)).toEqual(["file:c", "file:b"]);
    expect(state.activeId).toBe("file:c");
    state = rightPanelReducer(state, { type: "close", id: "file:c" });
    expect(state.activeId).toBe("file:b");
  });

  test("batch close actions: close-others, close-right, and close-all", () => {
    let state = rightPanelReducer(emptyRightPanel, { type: "open", tab: file("a", false) });
    state = rightPanelReducer(state, { type: "open", tab: file("b", false) });
    state = rightPanelReducer(state, { type: "open", tab: file("c", false) });
    state = rightPanelReducer(state, { type: "close-right", id: "file:b" });
    expect(state.tabs.map((tab) => tab.id)).toEqual(["file:a", "file:b"]);
    expect(state.activeId).toBe("file:b");
    state = rightPanelReducer(state, { type: "close-others", id: "file:a" });
    expect(state.tabs.map((tab) => tab.id)).toEqual(["file:a"]);
    expect(state.activeId).toBe("file:a");
    state = rightPanelReducer(state, { type: "close-all" });
    expect(state).toEqual(emptyRightPanel);
  });
});

test("[ADR-0068.D3] merges all project session tabs once and restores order per project", () => {
  localStorage.clear();
  localStorage.setItem("bentobox:github:tabs:1", JSON.stringify({ tabs: [{ kind: "issue", number: 1 }], activeId: "issue:1" }));
  localStorage.setItem("bentobox:github:tabs:2", JSON.stringify({ tabs: [{ kind: "pr", number: 2 }], activeId: "pr:2" }));
  localStorage.setItem("bentobox:github:tabs:3", JSON.stringify({ tabs: [{ kind: "pr", number: 3 }] }));
  let state = loadRightPanelTabs("a", [1, 2]);
  expect(state.tabs.map((tab) => tab.id)).toEqual(["issue:1", "pr:2"]);
  state = rightPanelReducer(state, { type: "move", from: 1, to: 0 });
  saveRightPanelTabs("a", state);
  expect(loadRightPanelTabs("a", [1, 2, 3]).tabs.map((tab) => tab.id)).toEqual(["pr:2", "issue:1"]);
  expect(loadRightPanelTabs("b", [3]).tabs.map((tab) => tab.id)).toEqual(["pr:3"]);
  localStorage.setItem("bentobox:rightpanel:tabs:c", JSON.stringify({ tabs: [{ type: "removed" }] }));
  expect(loadRightPanelTabs("c", []).tabs[0]?.type).toBe("github-list");
});

test("[ADR-0081.D2] preserves subrepo URL and repo-scoped tab id across save/load", () => {
  localStorage.clear();
  const subUrl = "https://github.com/owner/subrepo/pull/12";
  const subId = githubRightPanelTabId("pr", 12, subUrl);
  expect(subId).toBe("pr:owner/subrepo:12");
  let state = rightPanelReducer(emptyRightPanel, { type: "open", tab: { id: "pr:12", type: "pr", params: { number: 12 } } });
  state = rightPanelReducer(state, { type: "open", tab: { id: subId, type: "pr", params: { number: 12, url: subUrl } } });
  expect(state.tabs).toHaveLength(2);
  saveRightPanelTabs("multi", state);
  const restored = loadRightPanelTabs("multi", []);
  expect(restored.tabs).toEqual([
    { id: "pr:12", type: "pr", params: { number: 12 } },
    { id: subId, type: "pr", params: { number: 12, url: subUrl } },
  ]);
  expect(restored.activeId).toBe(subId);
});

import { describe as describeTerminal, expect as expectTerminal, test as testTerminal } from "bun:test";
import { rightPanelReducer as reduceTerminal, emptyRightPanel as emptyTerminal } from "./tabs";
/** @adr ADR-0074.D3 */
describeTerminal("terminal tabs", () => {
  testTerminal("each terminal tab is distinct and closing removes it", () => {
    let state = reduceTerminal(emptyTerminal, { type: "open", tab: { id: "term:a", type: "terminal", params: { ssh: false } } });
    state = reduceTerminal(state, { type: "open", tab: { id: "term:b", type: "terminal", params: { ssh: true } } });
    expectTerminal(state.tabs).toHaveLength(2);
    state = reduceTerminal(state, { type: "close", id: "term:b" });
    expectTerminal(state.tabs.map((tab) => tab.id)).toEqual(["term:a"]);
  });
});

test("[ADR-0090.D1] restores preview tabs from localStorage", () => {
  localStorage.clear();
  localStorage.setItem(
    "bentobox:rightpanel:tabs:p1",
    JSON.stringify({ tabs: [{ id: "preview:http://localhost:3000", type: "preview", params: { url: "http://localhost:3000" } }], activeId: "preview:http://localhost:3000" }),
  );
  localStorage.setItem("bentobox:rightpanel:migrated:p1", "1");
  const state = loadRightPanelTabs("p1", []);
  expect(state.tabs).toEqual([{ id: "preview:http://localhost:3000", type: "preview", params: { url: "http://localhost:3000" } }]);
  expect(state.activeId).toBe("preview:http://localhost:3000");
});
