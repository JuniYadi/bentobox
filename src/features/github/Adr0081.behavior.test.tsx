import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

GlobalRegistrator.register();
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { createRoot } = await import("react-dom/client");
const { GitHubItemTab } = await import("./GitHubPanel");
const { RightPanel } = await import("../../components/layout/RightPanel");
const { routeGitHubLink } = await import("./links");
const { githubCache } = await import("./cache");

let handler: ((command: string, args?: Record<string, unknown>) => unknown) | null = null;
mock.module("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args?: Record<string, unknown>) => {
    if (!handler) throw new Error(`unexpected IPC ${command}`);
    return handler(command, args);
  },
}));

let container: HTMLDivElement;
let root: Root;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const click = async (element: Element | null | undefined) => {
  if (!element) throw new Error("Missing element to click");
  await act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush();
  });
};

describe("ADR-0081 behavior", () => {
  beforeEach(() => {
    githubCache.clear();
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    handler = null;
  });

  afterAll(() => {
    GlobalRegistrator.unregister();
  });

  test("[ADR-0081.D1] merging a PR invokes onPrMerged with PR details", async () => {
    let prState = "OPEN";
    const mergedEvents: Array<{ number: number; url?: string; headRefName?: string }> = [];
    handler = (command) => {
      if (command === "gh_get_detail") return { number: 77, title: "Feature PR", state: prState, url: "https://github.com/org/repo/pull/77", headRefName: "feat/archive", mergeable: "MERGEABLE", labels: [], comments: [] };
      if (command === "gh_workspace_status") return ["main", false];
      if (command === "list_worktrees") return [];
      if (command === "gh_repo_merge_methods") return { mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true };
      if (command === "gh_merge_pr") { prState = "MERGED"; return undefined; }
      return undefined;
    };

    await act(async () => {
      root.render(<GitHubItemTab projectPath="/repo" active tab="pr" selectedNumber={77} promptDisabled={false} onStatus={() => {}} onPrMerged={(pr) => mergedEvents.push(pr)} />);
      await flush();
    });

    await click(Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Merge pull request")));
    await click(Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Confirm merge")));

    expect(mergedEvents).toEqual([{ number: 77, url: "https://github.com/org/repo/pull/77", headRefName: "feat/archive" }]);
  });

  test("[ADR-0081.D1] refreshing an open PR that transitions to MERGED invokes onPrMerged, whereas opening an already-merged PR does not", async () => {
    let prState = "MERGED";
    const mergedEvents: Array<{ number: number; url?: string; headRefName?: string }> = [];
    handler = (command) => {
      if (command === "gh_get_detail") return { number: 88, title: "Old PR", state: prState, url: "https://github.com/org/repo/pull/88", headRefName: "old-branch", labels: [], comments: [] };
      if (command === "gh_workspace_status") return ["main", false];
      if (command === "list_worktrees") return [];
      if (command === "gh_repo_merge_methods") return { mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true };
      return undefined;
    };

    await act(async () => {
      root.render(<GitHubItemTab projectPath="/repo" active tab="pr" selectedNumber={88} promptDisabled={false} onStatus={() => {}} onPrMerged={(pr) => mergedEvents.push(pr)} />);
      await flush();
    });
    expect(mergedEvents).toEqual([]);

    githubCache.clear();
    prState = "OPEN";
    await act(async () => {
      root.render(<GitHubItemTab projectPath="/repo" active tab="pr" selectedNumber={89} promptDisabled={false} onStatus={() => {}} onPrMerged={(pr) => mergedEvents.push(pr)} />);
      await flush();
    });
    expect(mergedEvents).toEqual([]);

    prState = "MERGED";
    await click(container.querySelector('button[aria-label="Refresh GitHub"]'));
    expect(mergedEvents).toEqual([{ number: 88, url: "https://github.com/org/repo/pull/88", headRefName: "old-branch" }]);
  });

  test("[ADR-0081.D2] routeGitHubLink opens PR by URL without requiring projectPath to be a git repo", async () => {
    const detailCalls: Array<Record<string, unknown> | undefined> = [];
    let revealed = 0;
    handler = (command, args) => {
      if (command === "gh_get_detail") {
        detailCalls.push(args);
        return { number: 12, title: "Subdir PR", state: "OPEN", url: "https://github.com/sub/repo/pull/12", labels: [], comments: [] };
      }
      if (command === "gh_workspace_status" || command === "list_worktrees") throw new Error("not a git repository");
      if (command === "gh_repo_merge_methods") return { mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true };
      return undefined;
    };

    await act(async () => {
      root.render(<RightPanel projectPath="/workspace-root" sessionId={1} onReveal={() => { revealed++; }} />);
      await flush();
    });

    let handled = false;
    await act(async () => {
      handled = await routeGitHubLink("https://github.com/sub/repo/pull/12");
      await flush();
    });

    expect(handled).toBe(true);
    expect(revealed).toBe(1);
    expect(detailCalls[0]).toEqual({ projectPath: "/workspace-root", kind: "pr", number: 12, url: "https://github.com/sub/repo/pull/12" });
    expect(container.textContent).toContain("Subdir PR");
    expect(container.textContent).not.toContain("not a git repository");
  });

  test("[ADR-0081.D2] routeGitHubLink shows browser fallback modal on failure and opens URL on confirmation", async () => {
    const openedUrls: string[] = [];
    handler = (command, args) => {
      if (command === "gh_get_detail") throw new Error("HTTP 404: Not Found");
      if (command === "plugin:opener|open_url" && typeof args?.url === "string") openedUrls.push(args.url);
      return undefined;
    };

    await act(async () => {
      root.render(<RightPanel projectPath="/workspace-root" sessionId={1} />);
      await flush();
    });

    let handled = false;
    await act(async () => {
      handled = await routeGitHubLink("https://github.com/private/repo/issues/55");
      await flush();
    });

    expect(handled).toBe(true);
    expect(document.body.textContent).toContain("Open private/repo#55 in browser?");
    expect(document.body.textContent).toContain("HTTP 404: Not Found");
    expect(openedUrls).toEqual([]);

    await click(Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Open in Browser"));
    expect(openedUrls).toEqual(["https://github.com/private/repo/issues/55"]);
  });
});
