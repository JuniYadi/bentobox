import { beforeEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register();
const { emptyGitHubTabs, githubTabsReducer, loadGitHubTabs, loadProjectGitHubTabs, parseGitHubItemUrl, saveGitHubTabs, saveProjectGitHubTabs } = await import("./tabs");
const open = (state: ReturnType<typeof githubTabsReducer>, number: number, background = false) =>
  githubTabsReducer(state, { type: "open-item", kind: "pr", number, background });

beforeEach(() => localStorage.clear());

describe("[ADR-0041.D1] tab reducer", () => {
  test("reopening an item activates it without duplicating", () => {
    let s = open(open(emptyGitHubTabs, 1), 2);
    s = open(s, 1);
    expect(s.tabs.map((t) => t.id)).toEqual(["pr:1", "pr:2"]);
    expect(s.activeId).toBe("pr:1");
  });
  test("background open keeps the active tab; first tab is always activated", () => {
    expect(open(emptyGitHubTabs, 1, true).activeId).toBe("pr:1");
    const s = open(open(emptyGitHubTabs, 1), 2, true);
    expect(s.activeId).toBe("pr:1");
    expect(s.tabs).toHaveLength(2);
  });
  test("the list tab is a singleton", () => {
    const s = githubTabsReducer(githubTabsReducer(open(emptyGitHubTabs, 1), { type: "open-list" }), { type: "open-list" });
    expect(s.tabs.filter((t) => t.kind === "list")).toHaveLength(1);
    expect(s.activeId).toBe("list");
  });
  test("closing the active tab activates the right neighbour, else the left, else none", () => {
    const s = open(open(open(emptyGitHubTabs, 1), 2), 3);
    const mid = githubTabsReducer({ ...s, activeId: "pr:2" }, { type: "close", id: "pr:2" });
    expect(mid.activeId).toBe("pr:3");
    const last = githubTabsReducer(mid, { type: "close", id: "pr:3" });
    expect(last.activeId).toBe("pr:1");
    expect(githubTabsReducer(last, { type: "close", id: "pr:1" })).toEqual(emptyGitHubTabs);
  });
  test("closing an inactive tab keeps the active one", () => {
    const s = githubTabsReducer(open(open(emptyGitHubTabs, 1), 2), { type: "close", id: "pr:1" });
    expect(s.activeId).toBe("pr:2");
  });
});

describe("[ADR-0041.D3] per-session persistence", () => {
  test("round-trips per session", () => {
    saveGitHubTabs(1, open(emptyGitHubTabs, 7));
    expect(loadGitHubTabs(1).activeId).toBe("pr:7");
    expect(loadGitHubTabs(2)).toEqual(emptyGitHubTabs);
  });
  test("corrupt or hostile entries yield only valid tabs", () => {
    localStorage.setItem("bentobox:github:tabs:1", "{nope");
    expect(loadGitHubTabs(1)).toEqual(emptyGitHubTabs);
    localStorage.setItem("bentobox:github:tabs:1", JSON.stringify({ tabs: [{ kind: "pr", number: -1 }, { kind: "x" }, { kind: "issue", number: 3 }, { kind: "issue", number: 3 }], activeId: "gone" }));
    const s = loadGitHubTabs(1);
    expect(s.tabs.map((t) => t.id)).toEqual(["issue:3"]);
    expect(s.activeId).toBe("issue:3");
  });
});

describe("[ADR-0068.D3] project persistence", () => {
  test("migrates the current session once and keeps projects separate", () => {
    saveGitHubTabs(1, open(emptyGitHubTabs, 7));
    expect(loadProjectGitHubTabs("project-a", 1).activeId).toBe("pr:7");
    saveProjectGitHubTabs("project-a", emptyGitHubTabs);
    saveGitHubTabs(2, open(emptyGitHubTabs, 8));
    expect(loadProjectGitHubTabs("project-a", 2)).toEqual(emptyGitHubTabs);
    expect(loadProjectGitHubTabs("project-b", 2).activeId).toBe("pr:8");
  });
});

describe("[ADR-0041.D2] link parsing", () => {
  test("accepts github.com issue and pull URLs only", () => {
    expect(parseGitHubItemUrl("https://github.com/o/r/pull/12#issuecomment-1")).toEqual({ owner: "o", repo: "r", kind: "pr", number: 12 });
    expect(parseGitHubItemUrl("https://github.com/o/r/issues/5")?.kind).toBe("issue");
    expect(parseGitHubItemUrl("https://github.com/o/r/pull/0")).toBeNull();
    expect(parseGitHubItemUrl("https://evil.com/github.com/o/r/pull/1")).toBeNull();
    expect(parseGitHubItemUrl("https://github.com/o/r/pulls")).toBeNull();
  });
});
