import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { WorktreePopover as WorktreePopoverType } from "./WorktreePopover";
import type { createRoot as CreateRootType } from "react-dom/client";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let calls: string[] = [];
Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", {
  configurable: true,
  value: { unregisterListener: () => {} },
});
Object.defineProperty(window, "__TAURI_INTERNALS__", {
  configurable: true,
  value: {
    transformCallback: () => 1,
    invoke: async (command: string) => {
      calls.push(command);
      switch (command) {
        case "worktree_adoption_candidates": return [];
        case "list_session_worktrees":
          return [
            {
              path: "/repo/.bentobox-worktrees/repo/task-3",
              branch: "bentobox/task-3",
              taskId: "task-3",
              updatedAtSecs: Math.floor(Date.now() / 1000),
            },
            {
              path: "/repo/.bentobox-worktrees/repo/task-1",
              branch: "bentobox/task-1",
              taskId: "task-1",
              updatedAtSecs: Math.floor(Date.now() / 1000) - 8 * 86400,
            },
          ];
        case "get_repo_branch": return "main";
        case "worktree_editor_available": return { available: true, reason: null };
        case "worktree_diff_command":
          return {
            filesChanged: 3,
            additions: 128,
            deletions: 24,
            diff: "mock diff",
            incomplete: false,
          };
        default:
          return null;
      }
    },
  },
});

let root: Root | undefined;
let container: HTMLDivElement;
let WorktreePopover: typeof WorktreePopoverType;
let createRoot: typeof CreateRootType;

beforeAll(async () => {
  // React DOM must load after DOM registration for native input events.
  ({ createRoot } = await import("react-dom/client"));
  ({ WorktreePopover } = await import("./WorktreePopover"));
});

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
  }
  root = undefined;
  container?.remove();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

test("[ADR-0038.D2] WorktreePopover opens and lists session worktrees with staleness", async () => {
  calls = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  let isOpen = true;
  const onClose = () => {
    isOpen = false;
  };

  await act(async () => {
    root!.render(
      <WorktreePopover
        sessionId={7}
        repoPath="/repo"
        tasks={[
          {
            id: "task-3",
            title: "Stream session events",
            team: "Core",
            harness: "Codex",
            worktree: true,
            files: [],
            dependencies: [],
            estimated_tokens: 1000,
            pinned: false,
            status: "completed",
          },
        ]}
        isOpen={isOpen}
        onClose={onClose}
        onToggle={() => {}}
      />
    );
  });

  // Let promises settle
  await act(async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 50);
    await promise;
  });

  const popover = container.querySelector("#worktree-popover");
  expect(popover).not.toBeNull();
  expect(container.textContent).toContain("Stream session events");
  expect(container.textContent).toContain("bentobox/task-3");
  expect(container.textContent).toContain("Stale worktree");

  const closeBtn = container.querySelector('[data-close="worktree-popover"]') as HTMLButtonElement;
  expect(closeBtn).not.toBeNull();
  await act(async () => {
    closeBtn.click();
  });
  expect(isOpen).toBe(false);
});
