import { afterAll, afterEach, beforeEach, describe, expect, jest, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

GlobalRegistrator.register();
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// React DOM detects browser event support at module initialization, so initialize it after the test DOM.
const { createRoot } = await import("react-dom/client");
const { GitHubItemTab, GitHubPanel } = await import("./GitHubPanel");
const { routeGitHubLink } = await import("./links");
const { RightPanel } = await import("../../components/layout/RightPanel");
const { githubCache, githubItemKey, githubListKey } = await import("./cache");
const { registerFileLinkHandler } = await import("../files/links");

const issue = { number: 42, title: "Example issue", state: "OPEN", url: "https://github.com/a/b/issues/42" };
const detail = { ...issue, body: "A **description** with [link](https://example.com)", labels: [{ name: "bug" }], comments: [{ body: "Old comment", author: { login: "a" } }, { body: "Latest comment", author: { login: "b" } }] };
let list: () => Promise<unknown>;
let detailRequest: () => Promise<unknown>;
let detailArgs: unknown;
let diffRequest: () => Promise<unknown> = async () => [];
let diffArgs: unknown;
let opened: string[] = [];
let worktrees: Array<{ path: string; branch: string; instance?: string | null }> = [];
let removalArgs: unknown;
let mergeCalls: Array<Record<string, unknown> | undefined> = [];
let mergeRequest: () => Promise<unknown> = async () => undefined;
let mergeMethodsRequest: () => unknown = () => ({ mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true });
let actionCalls: Array<Record<string, unknown> | undefined> = [];
let actionRequest: () => Promise<unknown> = async () => undefined;
let dirty = false;
let statusProbes = 0;
let settingsRequest: () => Promise<Record<string, string | boolean>> = async () => ({});
let listCalls: Array<Record<string, unknown> | undefined> = [];
let handler: ((command: string, args?: Record<string, unknown>) => unknown) | null = null;
// Other test files replace @tauri-apps/api/core process-wide, so route IPC through the same mechanism.
mock.module("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args?: Record<string, unknown>) => {
    if (!handler) throw new Error(`unexpected IPC ${command}`);
    return handler(command, args);
  },
}));
function installIpc() {
  handler = (command, args) => {
    if (command === "gh_check_status") { statusProbes++; return { installed: true, authenticated: true, username: "juni" }; }
    if (command === "settings_get_all") return settingsRequest();
    if (command === "gh_list_issues" || command === "gh_list_prs") { listCalls.push(args); return list(); }
    if (command === "gh_get_detail") { detailArgs = args; return detailRequest(); }
    if (command === "gh_pr_diff") { diffArgs = args; return diffRequest(); }
    if (command === "gh_repo_name") return "a/b";
    if (command === "gh_workspace_status") return ["main", dirty];
    if (command === "list_worktrees") return worktrees;
    if (command === "remove_worktree") { removalArgs = args; throw new Error("worktree contains modified files"); }
    if (command === "gh_item_action") { actionCalls.push(args); return actionRequest(); }
    if (command === "gh_merge_pr") { mergeCalls.push(args); return mergeRequest(); }
    if (command === "gh_repo_merge_methods") return mergeMethodsRequest();
    if (command === "plugin:opener|open_url" && args && "url" in args && typeof args.url === "string") opened.push(args.url);
    return undefined;
  };
}
let container: HTMLDivElement;
let root: Root;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
async function renderWith(element: React.ReactElement) { await act(async () => { root.render(element); await flush(); }); await click(container.querySelector('button[aria-label="New GitHub tab"]')!); }
function tab(label: string) { const result = Array.from(container.querySelectorAll('[role="tab"]')).find((entry) => entry.textContent?.includes(label)); if (!result) throw new Error(`Tab not found: ${label}`); return result as HTMLElement; }
const backToList = () => click(tab("GitHub"));
async function render(open = true) { await act(async () => { root.render(<GitHubPanel projectPath="/repo" sessionId={1} />); await flush(); }); if (open) await click(container.querySelector('button[aria-label="New GitHub tab"]')!); }
async function click(element: Element) { await act(async () => { (element as HTMLElement).click(); await flush(); }); }
function button(text: string) { const result = Array.from(container.querySelectorAll("button")).find((entry) => entry.textContent?.includes(text)); if (!result) throw new Error(`Button not found: ${text}`); return result; }
/** @adr ADR-0072.D3 Opens the split button's dropdown; its items render via a Radix portal under document.body. */
const openActionMenu = async () => { await act(async () => { container.querySelector('[aria-label="More actions"]')!.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true })); await flush(); }); };
function actionMenuItem(text: string) { const result = Array.from(document.querySelectorAll('[role="menuitem"]')).find((entry) => entry.textContent?.includes(text)); if (!result) throw new Error(`Menu item not found: ${text}`); return result as HTMLElement; }
beforeEach(() => { githubCache.clear(); mergeCalls = []; mergeRequest = async () => undefined; mergeMethodsRequest = () => ({ mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true }); localStorage.clear(); opened = []; worktrees = []; removalArgs = undefined; detailArgs = undefined; diffArgs = undefined; diffRequest = async () => []; dirty = false; statusProbes = 0; listCalls = []; settingsRequest = async () => ({}); actionRequest = async () => undefined; list = async () => [issue]; detailRequest = async () => detail; installIpc(); container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { jest.useRealTimers(); await act(async () => root.unmount()); container.remove(); handler = null; });
afterAll(() => { GlobalRegistrator.unregister(); });

describe("GitHub panel behavior", () => {
  test("[ADR-0068.D5] refresh forces a fresh list, spins and updates its age", async () => {
    await render();
    await act(async () => { root.unmount(); root = createRoot(container); });
    jest.useFakeTimers();
    await act(async () => { root.render(<GitHubPanel projectPath="/repo" sessionId={1} />); for (let i = 0; i < 12; i++) await Promise.resolve(); });
    const pending = Promise.withResolvers<unknown>();
    list = () => pending.promise;
    const refresh = container.querySelector<HTMLButtonElement>('button[aria-label="Refresh GitHub"]')!;
    await act(async () => { refresh.click(); for (let i = 0; i < 8; i++) await Promise.resolve(); });
    expect(listCalls).toHaveLength(2);
    expect(refresh.getAttribute("aria-busy")).toBe("true");
    expect(refresh.querySelector(".animate-spin")).not.toBeNull();
    await act(async () => { pending.resolve([issue]); for (let i = 0; i < 10; i++) await Promise.resolve(); });
    expect(refresh.getAttribute("aria-busy")).toBe("false");
    await act(async () => { jest.advanceTimersByTime(180_000); });
    expect(container.textContent).toContain("Updated 3 min ago");
  });
  test("[ADR-0068.D5] refresh header shows repo name on the left with full tooltip", async () => {
    await render();
    const repoLabel = container.querySelector<HTMLElement>('[title="a/b"]');
    expect(repoLabel?.textContent).toBe("a/b");
    expect(repoLabel?.className).toContain("truncate");
  });
  test("[ADR-0081.D2] sub-repo item header shows the item's repo name instead of the parent workspace repo", async () => {
    detailRequest = async () => ({
      ...detail,
      number: 51,
      url: "https://github.com/org/sub-repo/pull/51",
    });
    await act(async () => {
      root.render(
        <GitHubItemTab
          projectPath="/repo"
          active
          tab="pr"
          selectedNumber={51}
          selectedUrl="https://github.com/org/sub-repo/pull/51"
          promptDisabled={false}
          onStatus={() => {}}
        />,
      );
      await flush();
    });
    const repoLabel = container.querySelector<HTMLElement>('[title="org/sub-repo"]');
    expect(repoLabel?.textContent).toBe("org/sub-repo");
    expect(container.querySelector('[title="a/b"]')).toBeNull();
  });
  test("[ADR-0068.D5] Command-R forces item refresh while the tab strip is focused", async () => {
    let count = 0;
    detailRequest = async () => { count++; return detail; };
    await render(); await click(button("Example issue"));
    const event = new KeyboardEvent("keydown", { key: "r", metaKey: true, bubbles: true, cancelable: true });
    await act(async () => { tab("#42").dispatchEvent(event); await flush(); });
    expect(event.defaultPrevented).toBe(true);
    expect(count).toBe(2);
  });
  test("[ADR-0068.D5] Retry forces a read even if a fresh cache entry appears after an error", async () => {
    list = async () => { throw new Error("offline"); };
    await render();
    githubCache.set(githubListKey("/repo", "issue", "open", false, ""), [issue]);
    list = async () => [{ ...issue, title: "Fetched again" }];
    await click(button("Retry"));
    expect(listCalls).toHaveLength(2);
    expect(container.textContent).toContain("Fetched again");
  });
  test("[ADR-0068.D4] cached list appears immediately and focus refreshes only when stale", async () => {
    await render();
    await act(async () => { root.unmount(); root = createRoot(container); });
    const pending = Promise.withResolvers<unknown>();
    list = () => pending.promise;
    jest.useFakeTimers();
    await act(async () => { root.render(<GitHubPanel projectPath="/repo" sessionId={1} />); await Promise.resolve(); await Promise.resolve(); });
    expect(container.textContent).toContain("Example issue");
    expect(container.querySelector('[aria-label="Loading GitHub items"]')).toBeNull();
    expect(listCalls).toHaveLength(1);
    await act(async () => { window.dispatchEvent(new Event("focus")); await Promise.resolve(); });
    expect(listCalls).toHaveLength(1);
    await act(async () => { jest.advanceTimersByTime(60_001); window.dispatchEvent(new Event("focus")); await Promise.resolve(); await Promise.resolve(); });
    expect(listCalls).toHaveLength(2);
    expect(container.textContent).toContain("Example issue");
    await act(async () => { pending.resolve([{ ...issue, title: "Updated issue" }]); await Promise.resolve(); await Promise.resolve(); });
    expect(container.textContent).toContain("Updated issue");
  });
  test("[ADR-0068.D4] only an active PR with pending checks polls", async () => {
    let calls = 0;
    list = async () => [{ ...issue, title: "Example PR" }];
    let pendingChecks = true;
    detailRequest = async () => { calls++; return { ...detail, statusCheckRollup: [{ name: "CI", status: pendingChecks ? "IN_PROGRESS" : "COMPLETED", conclusion: pendingChecks ? undefined : "SUCCESS" }] }; };
    await render(); await click(button("PRs"));
    jest.useFakeTimers();
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    await act(async () => { button("Example PR").click(); for (let i = 0; i < 10; i++) await Promise.resolve(); });
    expect(calls).toBe(1);
    await act(async () => { jest.advanceTimersByTime(30_000); await Promise.resolve(); await Promise.resolve(); });
    expect(calls).toBe(2);
    await act(async () => { (tab("GitHub") as HTMLElement).click(); await Promise.resolve(); });
    await act(async () => { jest.advanceTimersByTime(30_000); await Promise.resolve(); });
    expect(calls).toBe(2);
    pendingChecks = false;
    await act(async () => { (tab("PR #42") as HTMLElement).click(); for (let i = 0; i < 10; i++) await Promise.resolve(); });
    await act(async () => { jest.advanceTimersByTime(30_000); for (let i = 0; i < 10; i++) await Promise.resolve(); });
    expect(calls).toBe(3);
    await act(async () => { jest.advanceTimersByTime(60_000); for (let i = 0; i < 10; i++) await Promise.resolve(); });
    expect(calls).toBe(3);
    delete (document as unknown as { hidden?: boolean }).hidden;
  });
  test("[ADR-0068.D4] reopening an item renders cached detail while stale data reloads", async () => {
    await render(); await click(button("Example issue")); await backToList();
    const pending = Promise.withResolvers<unknown>();
    detailRequest = () => pending.promise;
    jest.useFakeTimers();
    await act(async () => { jest.advanceTimersByTime(60_001); (tab("#42") as HTMLElement).click(); for (let i = 0; i < 10; i++) await Promise.resolve(); });
    const active = container.querySelector('[role="tabpanel"]:not([hidden])')!;
    expect(active.textContent).toContain("description");
    expect(active.querySelector(".animate-pulse")).toBeNull();
    await act(async () => { pending.resolve({ ...detail, body: "Updated description" }); for (let i = 0; i < 10; i++) await Promise.resolve(); });
    expect(active.textContent).toContain("Updated description");
  });
  test("[ADR-0068.D4] a failed background item refresh retains the cached detail", async () => {
    await render(); await click(button("Example issue"));
    detailRequest = async () => { throw new Error("offline"); };
    jest.useFakeTimers();
    await act(async () => { jest.advanceTimersByTime(60_001); window.dispatchEvent(new Event("focus")); for (let i = 0; i < 12; i++) await Promise.resolve(); });
    const active = container.querySelector('[role="tabpanel"]:not([hidden])')!;
    expect(active.textContent).toContain("description");
    expect(active.textContent).toContain("Couldn't refresh");
    expect(active.textContent).not.toContain("Failed to load details");
  });
  test("[ADR-0026.D1] IPC status failures show retry rather than claiming the CLI is missing", async () => {
    const original = handler!;
    handler = (command, args) => command === "gh_check_status" ? Promise.reject(new Error("bridge disconnected")) : original(command, args);
    await render();
    expect(container.textContent).toContain("bridge disconnected");
    expect(container.textContent).not.toContain("GitHub CLI not available");
    expect(container.querySelector('[aria-label="Loading GitHub items"]')).toBeNull();
    handler = original;
    await click(button("Retry"));
    expect(container.textContent).toContain("Example issue");
  });
  test("[ADR-0030.D4] first query waits for saved defaults and project choices override them", async () => {
    const settings = Promise.withResolvers<Record<string, string | boolean>>();
    settingsRequest = () => settings.promise;
    await render();
    expect(listCalls).toHaveLength(0);
    await act(async () => { settings.resolve({ "github.default_state": "closed", "github.assigned_to_me": true }); await flush(); });
    expect(listCalls[0]).toMatchObject({ state: "closed", assigned: true });
    await click(button("All"));
    await click(container.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
    await act(async () => { root.unmount(); root = createRoot(container); root.render(<GitHubPanel projectPath="/repo" sessionId={1} />); await flush(); });
    expect(listCalls[listCalls.length - 1]).toMatchObject({ state: "all", assigned: false });
  });
  test("[ADR-0030.D4] failed settings loading is visible and retry reloads before querying", async () => {
    settingsRequest = async () => { throw new Error("settings unavailable"); };
    await render();
    expect(container.textContent).toContain("settings unavailable");
    expect(listCalls).toHaveLength(0);
    settingsRequest = async () => ({ "github.default_state": "all" });
    await click(button("Retry"));
    expect(listCalls[0]).toMatchObject({ state: "all" });
  });
  test("[ADR-0036.D2] error and cancelled checks fail in list and detail", async () => {
    const checks = [{ name: "API", state: "ERROR" }, { name: "Build", conclusion: "CANCELLED" }];
    list = async () => [{ ...issue, title: "Example PR", statusCheckRollup: checks }];
    detailRequest = async () => ({ ...detail, statusCheckRollup: checks });
    await render(); await click(button("PRs"));
    expect(button("Example PR").querySelector('[title="CI failing"]')).not.toBeNull();
    await click(button("Example PR"));
    for (const name of ["API", "Build"]) {
      const row = [...container.querySelectorAll("span")].find((element) => element.textContent === name)!.parentElement!;
      expect(row.querySelector(".bg-danger")).not.toBeNull();
    }
  });
  test("[ADR-0072.D1] the Checks card is tinted by the overall check result", async () => {
    list = async () => [{ ...issue, title: "Example PR" }];
    let checks: Array<{ name: string; conclusion?: string; status?: string }> = [{ name: "build", conclusion: "FAILURE" }];
    detailRequest = async () => ({ ...detail, statusCheckRollup: checks });
    await render(); await click(button("PRs")); await click(button("Example PR"));
    const refresh = () => click(container.querySelector('[role="tabpanel"]:not([hidden]) button[aria-label="Refresh GitHub"]')!);
    const checksHeading = () => [...container.querySelectorAll("h3")].find((h) => h.textContent?.includes("Checks"))!;
    expect(checksHeading().closest("section")!.className).toContain("border-danger");
    checks = [{ name: "build", status: "IN_PROGRESS" }];
    await refresh();
    expect(checksHeading().closest("section")!.className).toContain("border-warning");
    checks = [{ name: "build", conclusion: "SUCCESS" }];
    await refresh();
    expect(checksHeading().closest("section")!.className).toContain("border-success");
  });
  test("[ADR-0036.D1] rejection clears loading and offers retry", async () => {
    list = async () => { throw new Error("network unavailable"); };
    await render();
    expect(container.textContent).toContain("network unavailable");
    expect(button("Retry")).toBeTruthy();
    list = async () => [issue];
    await click(button("Retry"));
    expect(container.textContent).toContain("Example issue");
  });
  test("[ADR-0036.D1] retry remains disabled until the list request settles", async () => {
    list = async () => { throw new Error("network unavailable"); };
    await render();
    const pending = Promise.withResolvers<unknown>();
    list = () => pending.promise;
    await click(button("Retry"));
    expect(button("Retry").disabled).toBe(true);
    expect(listCalls).toHaveLength(2);
    await click(button("Retry"));
    expect(listCalls).toHaveLength(2);
    await act(async () => { pending.resolve([issue]); await flush(); });
    expect(container.textContent).toContain("Example issue");
    expect(container.textContent).not.toContain("network unavailable");
  });
  test("[ADR-0036.D1] settings retry remains disabled while settings load", async () => {
    settingsRequest = async () => { throw new Error("settings unavailable"); };
    await render();
    const pending = Promise.withResolvers<Record<string, string | boolean>>();
    settingsRequest = () => pending.promise;
    await click(button("Retry"));
    expect(button("Retry").disabled).toBe(true);
    await act(async () => { pending.resolve({}); await flush(); });
    expect(container.textContent).toContain("Example issue");
  });
  test("[ADR-0036.D1] closed number search excludes merged pull requests", async () => {
    list = async () => [];
    detailRequest = async () => ({ ...detail, state: "MERGED", title: "Merged PR" });
    await render();
    await click(button("PRs"));
    await click(button("Closed"));
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Search issues and pull requests"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "42");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await flush();
    });
    await act(async () => {
      input.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flush();
    });
    expect(container.textContent).not.toContain("Merged PR");
    await click(button("All"));
    expect(container.textContent).toContain("Merged PR");
  });
  test("[ADR-0036.D1] filter changes reuse status and retry probes again", async () => {
    await render();
    await click(button("Closed"));
    await click(button("PRs"));
    expect(statusProbes).toBe(1);
    list = async () => { throw new Error("network unavailable"); };
    await click(button("All"));
    list = async () => [issue];
    await click(button("Retry"));
    expect(statusProbes).toBe(2);
  });
  test("[ADR-0036.D1] number search fetches the exact GitHub item", async () => {
    list = async () => [];
    await render();
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Search issues and pull requests"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "#42");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await flush();
    });
    await act(async () => { input.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await flush(); });
    expect(detailArgs).toEqual({ projectPath: "/repo", kind: "issue", number: 42 });
    expect(container.textContent).toContain("Example issue");
    await click(button("Closed"));
    expect(container.textContent).not.toContain("Example issue");
    await click(button("All"));
    expect(container.textContent).toContain("Example issue");
    const assigned = container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await click(assigned);
    expect(container.textContent).not.toContain("Example issue");
    detailRequest = async () => ({ ...detail, assignees: [{ login: "Juni" }] });
    githubCache.invalidate(["/repo", "list"]);
    await click(assigned);
    await click(assigned);
    expect(container.textContent).toContain("Example issue");
  });
  test("[ADR-0036.D2] selection loads details with all comments visible and older ones collapsible", async () => {
    await render(); await click(button("Example issue"));
    expect(container.textContent).toContain("description");
    expect(container.textContent).toContain("Latest comment");
    const disclosure = container.querySelector("details")!;
    expect(disclosure.open).toBe(true);
    expect(container.textContent).toContain("Old comment");
    await click(disclosure.querySelector("summary")!);
    expect(disclosure.open).toBe(false);
    await click(disclosure.querySelector("summary")!);
    expect(disclosure.open).toBe(true);
  });
  test("[ADR-0036.D2] pull request detail renders checks and changed files", async () => {
    list = async () => [{ ...issue, title: "Example PR", headRefName: "feature" }];
    detailRequest = async () => ({ ...detail, headRefName: "feature", statusCheckRollup: [{ name: "CI build", conclusion: "SUCCESS" }], files: [{ path: "src/example.ts", additions: 4, deletions: 1 }] });
    await render(); await click(button("PRs")); await click(button("Example PR"));
    expect(container.textContent).toContain("CI build");
    expect(container.textContent).toContain("src/example.ts");
    expect(container.textContent).toContain("bug");
  });
  test("[ADR-0072.D2] changed files load each file's diff lazily on first expand", async () => {
    list = async () => [{ ...issue, title: "Example PR" }];
    detailRequest = async () => ({ ...detail, files: [{ path: "src/a.ts" }, { path: "src/b.png" }] });
    let diffCalls = 0;
    diffRequest = async () => {
      diffCalls++;
      return [
        { path: "src/a.ts", diff: "diff --git a/src/a.ts b/src/a.ts\n+added line", unavailable: false },
        { path: "src/b.png", diff: "", unavailable: true },
      ];
    };
    await render(); await click(button("PRs")); await click(button("Example PR"));
    expect(container.textContent).not.toContain("added line");
    expect(diffCalls).toBe(0);
    const outerSummary = Array.from(container.querySelectorAll("summary")).find((entry) => entry.textContent?.includes("Changed files"))!;
    await click(outerSummary);
    expect(diffCalls).toBe(1);
    expect(diffArgs).toEqual({ projectPath: "/repo", number: 42 });
    const fileA = Array.from(container.querySelectorAll("summary")).find((entry) => entry.textContent?.includes("src/a.ts"))!;
    await click(fileA);
    expect(container.textContent).toContain("added line");
    const fileB = Array.from(container.querySelectorAll("summary")).find((entry) => entry.textContent?.includes("src/b.png"))!;
    await click(fileB);
    expect(container.textContent).toContain("Diff unavailable");
  });
  test("[ADR-0072.D2] clicking a changed file's name toggles its diff instead of opening the local file", async () => {
    list = async () => [{ ...issue, title: "Example PR" }];
    detailRequest = async () => ({ ...detail, files: [{ path: "src/a.ts" }] });
    diffRequest = async () => [{ path: "src/a.ts", diff: "+added line" }];
    let routed: string[] = [];
    const unsubscribe = registerFileLinkHandler((path) => { routed.push(path); return true; });
    try {
      await render(); await click(button("PRs")); await click(button("Example PR"));
      const outerSummary = Array.from(container.querySelectorAll("summary")).find((entry) => entry.textContent?.includes("Changed files"))!;
      await click(outerSummary);
      const fileName = Array.from(container.querySelectorAll("summary span")).find((entry) => entry.textContent === "src/a.ts")!;
      await click(fileName);
      expect(routed).toEqual([]);
      expect(container.textContent).toContain("added line");
    } finally { unsubscribe(); }
  });
  test("[ADR-0036.D2] pull request mergeability distinguishes unknown, mergeable and conflicting", async () => {
    list = async () => [
      { ...issue, number: 41, title: "Unknown PR" },
      { ...issue, number: 42, title: "Mergeable PR" },
      { ...issue, number: 43, title: "Conflicting PR" },
    ];
    let mergeable = "UNKNOWN";
    detailRequest = async () => ({ ...detail, mergeable });
    await render();
    await click(button("PRs"));
    for (const [title, value, label, color] of [
      ["Unknown PR", "UNKNOWN", "Unknown", "bg-warning"],
      ["Mergeable PR", "MERGEABLE", "No conflicts", "bg-success"],
      ["Conflicting PR", "CONFLICTING", "Conflicting", "bg-danger"],
    ]) {
      mergeable = value;
      await click(button(title));
      const term = Array.from(container.querySelectorAll('[role="tabpanel"]:not([hidden]) dt')).find((element) => element.textContent === "Mergeable")!;
      expect(term.nextElementSibling?.textContent).toBe(label);
      expect(term.nextElementSibling?.querySelector(`.${color}`)).not.toBeNull();
      await backToList();
    }
  });
  test("[ADR-0036.D2] merged and closed pull requests do not show a mergeability row", async () => {
    list = async () => [{ ...issue, number: 5, title: "Merged PR", state: "MERGED" }];
    detailRequest = async () => ({ ...detail, number: 5, state: "MERGED", mergeable: "UNKNOWN", baseRefName: "main", headRefName: "fix/x" });
    await render(); await click(button("PRs")); await click(button("Merged PR"));
    const terms = Array.from(container.querySelectorAll('[role="tabpanel"]:not([hidden]) dt')).map((element) => element.textContent);
    expect(terms).toContain("Branches");
    expect(terms).not.toContain("Mergeable");
  });
  test("[ADR-0072.D3] the Actions card is gone and every action is reachable through the split button's menu", async () => {
    list = async () => [{ ...issue, title: "Example PR" }];
    detailRequest = async () => ({ ...detail, files: [{ path: "src/change.ts" }] });
    await render(); await click(button("PRs")); await click(button("Example PR"));
    expect(container.querySelector('[aria-label="Actions"]')).toBeNull();
    expect(button("Start session from this")).toBeTruthy();
    await openActionMenu();
    for (const label of ["Preview prompt", "Use as prompt", "Check out branch", "Review with agent", "Resolve with agent", "Open in browser"]) {
      expect(actionMenuItem(label)).toBeTruthy();
    }
  });
  test("[ADR-0072.D3] a merged pull request gets a slim footer with only the split button", async () => {
    list = async () => [{ ...issue, number: 5, title: "Merged PR", state: "MERGED" }];
    detailRequest = async () => ({ ...detail, number: 5, state: "MERGED" });
    await render(); await click(button("PRs")); await click(button("Merged PR"));
    expect(container.querySelector('[aria-label="Merge status"]')).toBeNull();
    const footer = container.querySelector('[aria-label="Item actions"]')!;
    expect(footer).toBeTruthy();
    expect(footer.textContent).toContain("Start session from this");
  });
  test("[ADR-0072.D3] an issue gets a slim footer with only the split button", async () => {
    await render(); await click(button("Example issue"));
    const footer = container.querySelector('[aria-label="Item actions"]')!;
    expect(footer).toBeTruthy();
    expect(footer.textContent).toContain("Start session from this");
  });
  test("[ADR-0027.D4] review and resolve actions start sessions with actionable PR context", async () => {
    list = async () => [{ ...issue, title: "Example PR" }];
    detailRequest = async () => ({ ...detail, files: [{ path: "src/change.ts" }] });
    const prompts: string[] = [];
    await renderWith(<GitHubPanel sessionId={1} projectPath="/repo" onStartSession={async (_title, prompt) => { prompts.push(prompt); }} />);
    await click(button("PRs")); await click(button("Example PR"));
    await openActionMenu(); await click(actionMenuItem("Review with agent"));
    await openActionMenu(); await click(actionMenuItem("Resolve with agent"));
    expect(prompts[0]).toContain("pull request's diff");
    expect(prompts[0]).toContain("src/change.ts");
    expect(prompts[1]).toContain("review comments and failing checks");
  });
  test("[ADR-0036.D3] session failures appear in the detail banner", async () => {
    await renderWith(<GitHubPanel sessionId={1} projectPath="/repo" onStartSession={async () => { throw new Error("session failed"); }} />);
    await click(button("Example issue")); await click(button("Start session from this"));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("session failed");
  });
  test("[ADR-0036.D3] starting an agent session is disabled without a project", async () => {
    let started = false;
    await renderWith(<GitHubPanel sessionId={1} onStartSession={async () => { started = true; }} />);
    await click(button("Example issue"));
    expect(button("Start session from this").disabled).toBe(true);
    await click(button("Start session from this"));
    expect(started).toBe(false);
  });
  test("[ADR-0036.D3] use as prompt is disabled when the composer is unavailable", async () => {
    let used = false;
    await renderWith(<GitHubPanel sessionId={1} projectPath="/repo" promptDisabled onUseAsPrompt={() => { used = true; }} />);
    await click(button("Example issue"));
    await openActionMenu();
    expect(actionMenuItem("Use as prompt").getAttribute("aria-disabled")).toBe("true");
    await click(actionMenuItem("Use as prompt"));
    expect(used).toBe(false);
  });
  test("[ADR-0027.D4] removal confirms and reports dirty worktree without forcing", async () => {
    list = async () => [{ ...issue, title: "Example PR", headRefName: "bentobox/task-1" }];
    detailRequest = async () => ({ ...detail, headRefName: "bentobox/task-1" });
    worktrees = [{ path: "/repo/.bentobox/task-1", branch: "bentobox/task-1", instance: "token-1" }];
    const previousConfirm = window.confirm;
    window.confirm = () => false;
    try {
      await render(); await click(button("PRs")); await click(button("Example PR"));
      await openActionMenu(); await click(actionMenuItem("Remove worktree"));
      expect(removalArgs).toBeUndefined();
      window.confirm = () => true;
      await openActionMenu(); await click(actionMenuItem("Remove worktree"));
      expect(removalArgs).toEqual({ repoPath: "/repo", taskId: "task-1", path: "/repo/.bentobox/task-1", instance: "token-1", force: false, enabled: true });
      expect(container.querySelector('[role="alert"]')?.textContent).toContain("uncommitted changes");
    } finally { window.confirm = previousConfirm; }
  });
  test("[ADR-0003.D1] worktrees without instance identity cannot be removed and explain why", async () => {
    list = async () => [{ ...issue, title: "Example PR", headRefName: "bentobox/task-1" }];
    detailRequest = async () => ({ ...detail, headRefName: "bentobox/task-1" });
    worktrees = [{ path: "/repo/.bentobox/task-1", branch: "bentobox/task-1", instance: null }];
    await render(); await click(button("PRs")); await click(button("Example PR"));
    await openActionMenu();
    const removeWorktreeItem = actionMenuItem("Remove worktree");
    expect(removeWorktreeItem.getAttribute("aria-disabled")).toBe("true");
    expect(removeWorktreeItem.textContent).toContain("Cannot remove worktree: instance identity is unavailable.");
  });
  test("[ADR-0003.D1] ignored files are reported without suggesting uncommitted changes", async () => {
    list = async () => [{ ...issue, title: "Example PR", headRefName: "bentobox/task-1" }];
    detailRequest = async () => ({ ...detail, headRefName: "bentobox/task-1" });
    worktrees = [{ path: "/repo/.bentobox/task-1", branch: "bentobox/task-1", instance: "token-1" }];
    const original = handler!;
    handler = (command, args) => command === "remove_worktree" ? Promise.reject(new Error("worktree has ignored files; preserved")) : original(command, args);
    const previousConfirm = window.confirm;
    window.confirm = () => true;
    try {
      await render(); await click(button("PRs")); await click(button("Example PR")); await openActionMenu(); await click(actionMenuItem("Remove worktree"));
      const alert = container.querySelector('[role="alert"]')?.textContent;
      expect(alert).toContain("ignored files");
      expect(alert).not.toContain("uncommitted changes");
    } finally { window.confirm = previousConfirm; }
  });
  test("[ADR-0036.D3] checkout is disabled when the worktree is dirty", async () => {
    list = async () => [{ ...issue, title: "Example PR" }];
    dirty = true;
    await render(); await click(button("PRs")); await click(button("Example PR"));
    await openActionMenu();
    expect(actionMenuItem("Check out branch").getAttribute("aria-disabled")).toBe("true");
  });
  test("[ADR-0036.D3] checkout errors remain visible in the detail panel", async () => {
    list = async () => [{ ...issue, title: "Example PR" }];
    actionRequest = async () => { throw new Error("checkout conflict"); };
    await render(); await click(button("PRs")); await click(button("Example PR"));
    await openActionMenu(); await click(actionMenuItem("Check out branch"));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("checkout conflict");
  });
  test("[ADR-0036.D4] an action finishing after navigation refreshes the current tab", async () => {
    let finish!: (value: unknown) => void;
    actionRequest = () => new Promise((resolve) => { finish = resolve; });
    list = async () => [{ ...issue, title: "Example PR", isDraft: true }];
    detailRequest = async () => ({ ...detail, isDraft: true });
    await render(); await click(button("PRs")); await click(button("Example PR"));
    await openActionMenu(); await click(actionMenuItem("Ready for review"));
    await backToList();
    list = async () => [{ ...issue, title: "Issue result" }];
    await click(button("Issues"));
    await act(async () => { finish(undefined); await flush(); });
    expect(container.textContent).toContain("Issue result");
    expect(container.textContent).not.toContain("Example PR");
  });
  test("[ADR-0036.D2] detail retry refetches after rejection", async () => {
    detailRequest = async () => { throw new Error("detail unavailable"); };
    await render(); await click(button("Example issue"));
    expect(container.textContent).toContain("detail unavailable");
    detailRequest = async () => detail;
    await click(button("Retry"));
    expect(container.textContent).toContain("description");
  });
  test("[ADR-0036.D2] late detail response cannot replace a newer selection", async () => {
    list = async () => [issue, { ...issue, number: 43, title: "Second issue" }];
    let resolveOld!: (value: unknown) => void;
    detailRequest = () => new Promise((resolve) => { resolveOld = resolve; });
    await render(); await click(button("Example issue"));
    await backToList();
    detailRequest = async () => ({ ...detail, number: 43, body: "New detail" });
    await click(button("Second issue"));
    await act(async () => { resolveOld(detail); await flush(); });
    const active = container.querySelector('[role="tabpanel"]:not([hidden])')!;
    expect(active.textContent).toContain("New detail");
    expect(active.textContent).not.toContain("description");
  });
  test("[ADR-0036.D3] preview closes by button and Escape and links use opener", async () => {
    await render(); await click(button("Example issue"));
    await openActionMenu(); await click(actionMenuItem("Preview prompt"));
    expect(container.querySelector('[aria-label="Generated prompt preview"]')).toBeTruthy();
    await click(container.querySelector('[aria-label="Close prompt preview"]')!);
    expect(container.querySelector('[aria-label="Generated prompt preview"]')).toBeNull();
    await openActionMenu(); await click(actionMenuItem("Preview prompt"));
    await act(async () => { container.querySelector('#prompt-preview')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(container.querySelector('[aria-label="Generated prompt preview"]')).toBeNull();
    const link = container.querySelector('a[href="https://example.com"]')!;
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => { link.dispatchEvent(event); await flush(); });
    expect(event.defaultPrevented).toBe(true); expect(opened).toEqual(["https://example.com"]);
    await openActionMenu(); await click(actionMenuItem("Open in browser"));
    expect(opened).toEqual(["https://example.com", issue.url]);
  });
  test("[ADR-0036.D4] arrows move row focus without opening detail or hijacking outside keys", async () => {
    list = async () => [issue, { ...issue, number: 43, title: "Second issue" }];
    await render();
    const first = button("Example issue");
    const second = button("Second issue");
    first.focus();
    const down = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
    await act(async () => { first.dispatchEvent(down); });
    expect(down.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(second);
    expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("GitHub");
    const outside = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
    document.body.dispatchEvent(outside);
    expect(outside.defaultPrevented).toBe(false);
  });
  test("[ADR-0036.D4] project switches restore their own list preferences", async () => {
    localStorage.setItem("bentobox:github:/other:tab", "pr");
    localStorage.setItem("bentobox:github:/other:state", "closed");
    await act(async () => { root.render(<RightPanel projectPath="/repo" sessionId={1} />); await flush(); });
    await click(button("Example issue"));
    await act(async () => { root.render(<RightPanel projectPath="/other" sessionId={1} />); await flush(); });
    expect(button("PRs").getAttribute("aria-selected")).toBe("true");
    expect(localStorage.getItem("bentobox:github:/other:state")).toBe("closed");
    expect(localStorage.getItem("bentobox:github:/repo:tab")).toBe("issue");
  });
  test("[ADR-0041.D1] a row opens one tab; reopening focuses it and middle-click opens in the background", async () => {
    list = async () => [issue, { ...issue, number: 43, title: "Second issue" }];
    await render();
    await click(button("Example issue"));
    expect(container.querySelectorAll('[role="tab"]').length).toBe(2);
    expect(tab("#42").getAttribute("aria-selected")).toBe("true");
    await backToList();
    await act(async () => { button("Second issue").dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true })); await flush(); });
    expect(container.querySelectorAll('[role="tab"]').length).toBe(3);
    expect(tab("GitHub").getAttribute("aria-selected")).toBe("true");
    await click(button("Example issue"));
    expect(container.querySelectorAll('[role="tab"]').length).toBe(3);
    expect(tab("#42").getAttribute("aria-selected")).toBe("true");
  });
  test("[ADR-0027.D4] [ADR-0072.D4] tab tint follows GitHub state: open, draft, merged, closed, conflict", async () => {
    list = async () => [
      { ...issue, number: 1, title: "Open PR" },
      { ...issue, number: 2, title: "Draft PR", isDraft: true },
      { ...issue, number: 3, title: "Merged PR", state: "MERGED" },
      { ...issue, number: 4, title: "Closed PR", state: "CLOSED" },
    ];
    detailRequest = async () => { const n = (detailArgs as { number: number }).number; return { ...detail, number: n, state: ({ 3: "MERGED", 4: "CLOSED" } as Record<number, string>)[n] ?? "OPEN", isDraft: n === 2 }; };
    await render(); await click(button("PRs"));
    for (const title of ["Open PR", "Draft PR", "Merged PR", "Closed PR"]) await click(button(title));
    const tone = (n: number) => tab(`PR #${n}`).parentElement?.getAttribute("data-tone");
    expect([1, 2, 3, 4].map(tone)).toEqual(["success", "muted", "merged", "danger"]);
    expect(tab("PR #1").textContent).toBe("PR #1");
    expect(tab("PR #3").parentElement?.className).toContain("bg-merged");
    await click(tab("GitHub"));
    expect(button("Merged PR").querySelector(".bg-merged")).not.toBeNull();
  });
  test("[ADR-0027.D4] unified right-panel PR tabs are tinted by GitHub state", async () => {
    detailRequest = async () => ({ ...detail, number: 101, state: "MERGED" });
    await act(async () => { root.render(<RightPanel projectPath="/repo" sessionId={1} />); await flush(); });
    await act(async () => { await routeGitHubLink("https://github.com/a/b/pull/101"); await flush(); });
    const wrapper = tab("PR #101").parentElement!;
    expect(wrapper.getAttribute("data-tone")).toBe("merged");
    expect(wrapper.className).toContain("bg-merged");
  });
  test("[ADR-0041.D1] closing the last tab shows the empty state and + reopens one list tab", async () => {
    await render();
    await click(container.querySelector('button[aria-label="Close GitHub"]')!);
    expect(container.textContent).toContain("No GitHub tabs open");
    await click(container.querySelector('button[aria-label="New GitHub tab"]')!);
    await click(container.querySelector('button[aria-label="New GitHub tab"]')!);
    expect(container.querySelectorAll('[role="tab"]').length).toBe(1);
  });
  test("[ADR-0041.D2] same-repo links open a tab and others fall through", async () => {
    let revealed = 0;
    await act(async () => { root.render(<GitHubPanel projectPath="/repo" sessionId={1} onReveal={() => { revealed++; }} />); await flush(); });
    let handled = false;
    await act(async () => { handled = await routeGitHubLink("https://github.com/a/b/pull/9"); await flush(); });
    expect(handled).toBe(true); expect(revealed).toBe(1);
    expect(tab("#9")).toBeTruthy();
    await act(async () => { handled = await routeGitHubLink("https://github.com/other/repo/pull/9"); });
    expect(handled).toBe(false);
    expect(container.querySelectorAll('[role="tab"]').length).toBe(1);
  });
  test("[ADR-0068.D3] tabs are restored across sessions in the same project", async () => {
    await render(); await click(button("Example issue"));
    await act(async () => { root.unmount(); root = createRoot(container); root.render(<GitHubPanel projectPath="/repo" sessionId={1} />); await flush(); });
    expect(tab("#42").getAttribute("aria-selected")).toBe("true");
    await act(async () => { root.unmount(); root = createRoot(container); root.render(<GitHubPanel projectPath="/repo" sessionId={2} />); await flush(); });
    expect(tab("#42").getAttribute("aria-selected")).toBe("true");
  });
  test("[ADR-0036.D4] older list response cannot overwrite newer filter", async () => {
    let resolveOld!: (value: unknown) => void;
    list = () => new Promise((resolve) => { resolveOld = resolve; });
    await render();
    list = async () => [{ ...issue, number: 43, title: "New result" }];
    await click(button("Closed"));
    await act(async () => { resolveOld([issue]); await flush(); });
    expect(container.textContent).toContain("New result");
    expect(container.textContent).not.toContain("Example issue");
  });
  describe("[ADR-0043] merge a pull request", () => {
    const prItem = { ...issue, title: "Example PR", url: "https://github.com/a/b/pull/42" };
    const openPr = async (overrides: Record<string, unknown> = {}) => {
      list = async () => [prItem];
      detailRequest = async () => ({ ...detail, ...overrides });
      await render(); await click(button("PRs")); await click(button("Example PR"));
    };
    const hasButton = (text: string) => Array.from(container.querySelectorAll("button")).some((entry) => entry.textContent?.trim() === text);
    const openMenu = async () => { await act(async () => { container.querySelector('[aria-label="Choose merge method"]')!.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true })); await flush(); }); };
    const menuItem = (text: string) => Array.from(document.querySelectorAll('[role="menuitemradio"]')).find((entry) => entry.textContent?.includes(text)) as HTMLElement;
    const chooseMethod = async (text: string) => { await openMenu(); await act(async () => { menuItem(text).click(); await flush(); }); };
    test("[GH-18] the merge button is only offered for an open, non-draft pull request and nothing runs before confirming", async () => {
      await openPr();
      await click(button("Merge pull request"));
      expect(mergeCalls).toEqual([]);
      await click(button("Cancel"));
      expect(container.querySelector('[aria-label="Merge pull request"]')).toBeNull();
      expect(mergeCalls).toEqual([]);
    });
    test("[GH-18] a draft pull request shows Ready for review instead of merge", async () => {
      actionCalls = [];
      await openPr({ isDraft: true });
      expect(container.querySelector('[aria-label="Choose merge method"]')).toBeNull();
      await click(button("Ready for review"));
      expect(actionCalls).toEqual([{ projectPath: "/repo", kind: "pr", number: 42, action: "ready" }]);
    });
    test("[GH-18] a merged pull request has no merge button", async () => {
      await openPr({ state: "MERGED" });
      expect(container.querySelector('[aria-label="Choose merge method"]')).toBeNull();
    });
    test("[GH-22] the merge button is a split button whose menu lists the three methods", async () => {
      await openPr();
      expect(container.querySelector('[role="group"] [aria-label="Merge pull request"]')).toBeNull();
      expect(container.querySelector('input[type="radio"]')).toBeNull();
      await openMenu();
      expect(["Merge pull request", "Squash and merge", "Rebase and merge"].every((label) => menuItem(label))).toBe(true);
    });
    test("[GH-22] [ADR-0068.D4] choosing squash merges and invalidates the affected caches", async () => {
      await openPr();
      await chooseMethod("Squash and merge");
      expect(hasButton("Squash and merge")).toBe(true);
      expect(mergeCalls).toEqual([]);
      let detailLoads = 0;
      detailRequest = async () => { detailLoads++; return { ...detail, state: "MERGED" }; };
      await click(button("Squash and merge"));
      await click(button("Confirm squash and merge"));
      expect(mergeCalls).toEqual([{ projectPath: "/repo", number: 42, method: "squash" }]);
      expect(detailLoads).toBe(1);
      expect(githubCache.get<{ state: string }>(githubItemKey("/repo", "pr", 42))?.value.state).toBe("MERGED");
      expect(githubCache.get(githubListKey("/repo", "pr", "open", false, ""))?.invalidated).toBe(true);
      expect(container.querySelector('[aria-label="Choose merge method"]')).toBeNull();
    });
    test("[GH-22] the last chosen method is remembered for the next pull request and after a restart", async () => {
      await openPr();
      await chooseMethod("Squash and merge");
      expect(localStorage.getItem("bentobox:github:merge-method")).toBe("squash");
      await act(async () => root.unmount());
      container.remove();
      container = document.createElement("div"); document.body.append(container); root = createRoot(container);
      await openPr();
      expect(hasButton("Squash and merge")).toBe(true);
      expect(hasButton("Merge pull request")).toBe(false);
    });
    test("[GH-22] a corrupt remembered method falls back to a merge commit", async () => {
      localStorage.setItem("bentobox:github:merge-method", "fast-forward");
      await openPr();
      expect(hasButton("Merge pull request")).toBe(true);
    });
    test("[GH-19] a failed merge shows the error and keeps the confirmation open", async () => {
      await openPr();
      await click(button("Merge pull request"));
      mergeRequest = async () => { throw new Error("Pull request is not mergeable"); };
      await click(button("Confirm merge"));
      expect(container.querySelector('[role="alert"]')?.textContent).toContain("not mergeable");
      expect(container.querySelector('[aria-label="Merge pull request"]')).not.toBeNull();
    });
    test("[GH-20] methods the repository disallows are disabled, and a remembered disallowed method falls back to the first allowed one", async () => {
      localStorage.setItem("bentobox:github:merge-method", "merge");
      mergeMethodsRequest = () => ({ mergeCommitAllowed: false, squashMergeAllowed: true, rebaseMergeAllowed: false });
      await openPr();
      expect(hasButton("Squash and merge")).toBe(true);
      await openMenu();
      expect(menuItem("Merge pull request").getAttribute("aria-disabled")).toBe("true");
      expect(menuItem("Rebase and merge").getAttribute("aria-disabled")).toBe("true");
      expect(menuItem("Squash and merge").getAttribute("aria-disabled")).toBeNull();
      expect(localStorage.getItem("bentobox:github:merge-method")).toBe("merge");
    });
    test("[GH-20] a conflict disables the merge button while failing checks do not", async () => {
      await openPr({ mergeable: "CONFLICTING" });
      expect((button("Merge pull request") as HTMLButtonElement).disabled).toBe(true);
    });
    test("[GH-21] the merge status box summarises checks, review and conflicts outside the scrolling body", async () => {
      await openPr({ mergeable: "MERGEABLE", reviewDecision: "APPROVED", statusCheckRollup: [{ name: "build", conclusion: "SUCCESS" }, { name: "lint", conclusion: "SUCCESS" }] });
      const box = container.querySelector('[aria-label="Merge status"]')!;
      expect(box.textContent).toContain("All 2 checks passed");
      expect(box.textContent).toContain("Approved");
      expect(box.textContent).toContain("No conflicts with the base branch.");
      expect(box.textContent).toContain("Merge pull request");
      expect(box.parentElement!.closest(".overflow-y-auto")).toBeNull();
      expect(box.previousElementSibling!.className).toContain("overflow-y-auto");
      expect(box.textContent).not.toContain("build");
      await click(button("Show checks"));
      expect(box.textContent).toContain("build");
      expect(box.textContent).toContain("lint");
    });
    test("[GH-21] a failed merge error is shown outside the scrolling body", async () => {
      await openPr();
      await click(button("Merge pull request"));
      mergeRequest = async () => { throw new Error("blocked by branch protection"); };
      await click(button("Confirm merge"));
      const alert = container.querySelector('[role="alert"]')!;
      expect(alert.textContent).toContain("blocked by branch protection");
      expect(alert.parentElement!.closest(".overflow-y-auto")).toBeNull();
    });
    test("[GH-20] failing checks do not disable merging", async () => {
      await openPr({ mergeable: "MERGEABLE", statusCheckRollup: [{ name: "ci", status: "COMPLETED", conclusion: "FAILURE" }] });
      expect(container.textContent).toContain("1 of 1 checks failing");
      expect((button("Merge pull request") as HTMLButtonElement).disabled).toBe(false);
      await click(button("Merge pull request"));
      expect((button("Confirm merge") as HTMLButtonElement).disabled).toBe(false);
    });
  });
});
