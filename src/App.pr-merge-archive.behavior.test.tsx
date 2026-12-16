import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type AppType from "./App";
import { routeGitHubLink } from "./features/github/links";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const project = { id: 1, name: "Project", rootPath: "/repo", isGit: true, createdAt: "2026-01-01" };
const sessions = [1, 2].map((id) => ({
  id,
  title: `Session ${id}`,
  workspacePath: "/repo",
  optInWorktree: true,
  conciseReplies: false,
  model: null,
  effort: null,
  team: null,
  subAgents: [],
}));
let archivedSessionIds = new Set<number>();
let calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
let prState = "OPEN";
let handlePrMergedResult: number[] = [1];

Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", {
  configurable: true,
  value: { unregisterListener: () => {} },
});
Object.defineProperty(window, "__TAURI_INTERNALS__", {
  configurable: true,
  value: {
    transformCallback: () => 1,
    invoke: async (command: string, args?: Record<string, unknown>) => {
      calls.push({ command, args });
      switch (command) {
        case "plugin:event|listen":
          return 1;
        case "project_tree":
          return [
            {
              project,
              sessions: sessions.map(({ id, title }) => ({
                id,
                title,
                phase: "Build",
                lastActivityAt: "2026-01-01",
                state: archivedSessionIds.has(id) ? "closed" : "active",
                taskStatuses: [],
                archived: archivedSessionIds.has(id),
              })),
            },
          ];
        case "project_unassigned_sessions":
        case "teams_list":
        case "favorites_list":
        case "harness_settings_list":
        case "list_detected_harnesses":
        case "worktree_adoption_candidates":
        case "list_session_worktrees":
        case "list_worktrees":
          return [];
        case "session_list":
          return sessions;
        case "session_get_plan":
          return null;
        case "db_events":
          return [];
        case "get_repo_branch":
          return "main";
        case "gh_check_status":
          return { installed: true, authenticated: true, username: "octocat", message: "ok" };
        case "gh_workspace_status":
          return ["main", false];
        case "gh_repo_name":
          return "org/repo";
        case "gh_get_detail": {
          const num = typeof args?.number === "number" ? args.number : 77;
          return {
            number: num,
            title: `Feature PR #${num}`,
            state: prState,
            url: `https://github.com/org/repo/pull/${num}`,
            headRefName: "feat/archive",
            mergeable: "MERGEABLE",
            labels: [],
            comments: [],
          };
        }
        case "gh_repo_merge_methods":
          return { mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true };
        case "gh_merge_pr":
          prState = "MERGED";
          return undefined;
        case "gh_handle_pr_merged":
          for (const id of handlePrMergedResult) archivedSessionIds.add(id);
          return handlePrMergedResult;
        case "settings_get":
          if (args?.key === "github.auto_archive_on_merge") return true;
          return null;
        case "session_archive":
          if (typeof args?.sessionId === "number") {
            if (args.archived) archivedSessionIds.add(args.sessionId);
            else archivedSessionIds.delete(args.sessionId);
          }
          return null;
        default:
          return null;
      }
    },
  },
});

let root: Root | undefined;
let container: HTMLDivElement;
let App: typeof AppType;
let createRoot: typeof CreateRootType;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ default: App } = await import("./App"));
});

beforeEach(() => {
  localStorage.clear();
  archivedSessionIds = new Set();
  calls = [];
  prState = "OPEN";
  handlePrMergedResult = [1];
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
  localStorage.clear();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
}

async function mount() {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(<App />));
  await settle();
}

async function click(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => (element as HTMLElement).click());
  await settle();
}

const sidebarSession = (id: number) => container.querySelector<HTMLButtonElement>(`button[title="Session ${id}"]`);
const tabs = () =>
  [...container.querySelectorAll('[data-region="center-tabs"] [role="tab"]')].map((tab) => ({
    title: tab.textContent,
    selected: tab.getAttribute("aria-selected") === "true",
  }));

async function openSession(id: number) {
  if (!sidebarSession(id)) await click(container.querySelector('button[aria-label="Expand Project"]'));
  await click(sidebarSession(id));
}

test("[ADR-0081.D1] merging PR from session 1 while session 2 is active only archives session 1 and never archives active session 2", async () => {
  await mount();
  await openSession(1);
  await openSession(2);
  expect(tabs()).toEqual([
    { title: "Session 1", selected: false },
    { title: "Session 2", selected: true },
  ]);

  let handled = false;
  await act(async () => {
    handled = await routeGitHubLink("https://github.com/org/repo/pull/77");
    await settle();
  });
  expect(handled).toBe(true);

  await click(Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Merge pull request")));
  await click(Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Confirm merge")));

  expect(calls.some((c) => c.command === "gh_handle_pr_merged")).toBe(true);
  expect(calls.some((c) => c.command === "session_archive" && c.args?.sessionId === 2)).toBe(false);
  expect(tabs()).toEqual([{ title: "Session 2", selected: true }]);
});

test("[ADR-0081.D1] merging an unrelated PR while session 2 is active does not archive session 2", async () => {
  handlePrMergedResult = [];
  await mount();
  await openSession(2);
  const expectedTabs = [
    { title: "Session 1", selected: false },
    { title: "Session 2", selected: true },
  ];
  expect(tabs()).toEqual(expectedTabs);

  await act(async () => {
    await routeGitHubLink("https://github.com/org/repo/pull/88");
    await settle();
  });

  await click(Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Merge pull request")));
  await click(Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Confirm merge")));

  expect(calls.some((c) => c.command === "gh_handle_pr_merged")).toBe(true);
  expect(calls.some((c) => c.command === "session_archive")).toBe(false);
  expect(tabs()).toEqual(expectedTabs);
});
