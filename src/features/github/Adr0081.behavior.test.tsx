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
const { handleGitHubPrMerged, syncOpenSessionPrs } = await import("./api");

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

  test("[ADR-0081.D2] routeGitHubLink opens subrepo PR even when root repo PR with same number is already open", async () => {
    localStorage.setItem(
      "bentobox:rightpanel:tabs:/workspace-root",
      JSON.stringify({ tabs: [{ id: "pr:12", type: "pr", params: { number: 12 } }], activeId: "pr:12" }),
    );
    localStorage.setItem("bentobox:rightpanel:migrated:/workspace-root", "1");

    const detailCalls: Array<Record<string, unknown> | undefined> = [];
    handler = (command, args) => {
      if (command === "gh_get_detail") {
        detailCalls.push(args);
        if (args?.url === "https://github.com/owner/subrepo/pull/12") {
          return { number: 12, title: "Subrepo PR #12", state: "OPEN", url: "https://github.com/owner/subrepo/pull/12", labels: [], comments: [] };
        }
        return { number: 12, title: "Root PR #12", state: "OPEN", url: "https://github.com/owner/root-repo/pull/12", labels: [], comments: [] };
      }
      if (command === "gh_workspace_status" || command === "list_worktrees") return command === "gh_workspace_status" ? ["main", false] : [];
      if (command === "gh_repo_merge_methods") return { mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true };
      return undefined;
    };

    await act(async () => {
      root.render(<RightPanel projectPath="/workspace-root" sessionId={1} />);
      await flush();
    });
    expect(container.textContent).toContain("Root PR #12");

    await act(async () => {
      await routeGitHubLink("https://github.com/owner/subrepo/pull/12");
      await flush();
    });

    expect(detailCalls.some((c) => c?.url === "https://github.com/owner/subrepo/pull/12")).toBe(true);
    expect(container.textContent).toContain("Subrepo PR #12");
  });

  test("[ADR-0081.D2] routeGitHubLink reveals panel and renders real-component skeleton immediately while detail loads", async () => {
    let resolveDetail!: (value: unknown) => void;
    let revealed = 0;
    handler = (command) => {
      if (command === "gh_get_detail") return new Promise((resolve) => { resolveDetail = resolve; });
      if (command === "gh_workspace_status") return ["main", false];
      if (command === "list_worktrees") return [];
      if (command === "gh_repo_merge_methods") return { mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true };
      return undefined;
    };

    await act(async () => {
      root.render(<RightPanel projectPath="/workspace-root" sessionId={1} onReveal={() => { revealed++; }} />);
      await flush();
    });

    await act(async () => {
      await routeGitHubLink("https://github.com/sub/repo/pull/12");
      await flush();
    });

    expect(revealed).toBe(1);
    expect(container.querySelector('[aria-busy="true"][aria-label="Loading pull request details"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
    expect(container.textContent).toContain("#12");
    expect(container.textContent).toContain("Description");

    await act(async () => {
      resolveDetail({ number: 12, title: "Loaded PR #12", state: "OPEN", url: "https://github.com/sub/repo/pull/12", labels: [], comments: [] });
      await flush();
    });

    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(container.textContent).toContain("Loaded PR #12");
  });

  test("[ADR-0081.D1] handleGitHubPrMerged and syncOpenSessionPrs invoke backend tracking commands", async () => {
    const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
    handler = (command, args) => {
      calls.push({ command, args });
      if (command === "gh_handle_pr_merged") return [10];
      if (command === "gh_sync_open_session_prs") return [10, 12];
      return undefined;
    };

    expect(await handleGitHubPrMerged({ number: 42, url: "https://github.com/org/repo/pull/42" }, "/repo")).toEqual([10]);
    expect(await syncOpenSessionPrs()).toEqual([10, 12]);
    expect(calls).toEqual([
      { command: "gh_handle_pr_merged", args: { url: "https://github.com/org/repo/pull/42", number: 42, projectPath: "/repo" } },
      { command: "gh_sync_open_session_prs", args: undefined },
    ]);
  });
});
