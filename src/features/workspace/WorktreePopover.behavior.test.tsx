import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { createRoot as CreateRootType } from "react-dom/client";
import type { WorktreePopover as WorktreePopoverType } from "./WorktreePopover";
import type { PlanTask } from "@/features/session/types";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let invokedCommands: Array<{ command: string; args: unknown }> = [];

mock.module("@tauri-apps/api/core", () => ({
  invoke: (command: string, args: unknown) => {
    invokedCommands.push({ command, args });
    if (command === "list_worktrees") {
      return Promise.resolve([
        {
          path: "/path/to/.bentobox-worktrees/repo/task-1",
          branch: "bentobox/task-1",
          taskId: "task-1",
          updatedAtSecs: Math.floor(Date.now() / 1000),
        },
        {
          path: "/path/to/.bentobox-worktrees/repo/task-2",
          branch: "bentobox/task-2",
          taskId: "task-2",
          updatedAtSecs: Math.floor(Date.now() / 1000),
        },
      ]);
    }
    if (command === "worktree_diff_command") {
      return Promise.resolve({
        filesChanged: 1,
        additions: 5,
        deletions: 2,
        diff: "diff --git a/file.ts b/file.ts\n+added line\n-removed line",
      });
    }
    if (command === "get_repo_branch") {
      return Promise.resolve("feature-branch");
    }
    if (command === "worktree_editor_available") {
      const { path } = args as { path: string };
      return Promise.resolve(path.endsWith("task-1") ? { available: true, reason: null } : { available: false, reason: "no_editor" });
    }
    if (command === "discard_worktree_with_backup") {
      return Promise.resolve();
    }
    if (command === "merge_worktree_command") {
      return Promise.resolve({ success: true, message: "Merged cleanly" });
    }
    return Promise.resolve();
  },
}));

let root: Root | undefined;
let container: HTMLDivElement;
let WorktreePopover: typeof WorktreePopoverType;
let createRoot: typeof CreateRootType;

beforeAll(async () => {
  // Exception: dynamic import is required after mock.module to bind the mocked Tauri modules.
  ({ createRoot } = await import("react-dom/client"));
  ({ WorktreePopover } = await import("./WorktreePopover"));
});

afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount());
  }
  root = undefined;
  container?.remove();
  invokedCommands = [];
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const sampleTasks: PlanTask[] = [
  {
    id: "task-1",
    title: "Implement feature",
    team: "Core",
    harness: "omp",
    model: null,
    effort: null,
    worktree: true,
    files: [],
    dependencies: [],
    estimated_tokens: 1000,
    pinned: false,
    status: "running",
  },
  {
    id: "task-2",
    title: "Review changes",
    team: "Review",
    harness: "claude",
    model: null,
    effort: null,
    worktree: true,
    files: [],
    dependencies: ["task-1"],
    estimated_tokens: 500,
    pinned: false,
    status: "completed",
  },
];

test("[ADR-0038.D2] review tasks cannot merge or discard and the trigger reflects worktree state", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const tasks: PlanTask[] = [{ ...sampleTasks[0], status: "review" }, sampleTasks[1]];
  await act(async () => root!.render(<WorktreePopover repoPath="/path/to/repo" isOpen onClose={() => {}} onToggle={() => {}} tasks={tasks} worktreeEnabled={false} />));
  expect(container.querySelector("#worktree-button")?.textContent).toContain("Worktrees off");
  expect(container.querySelector<HTMLButtonElement>('button[data-feature="WT-4"]')?.disabled).toBe(true);
  expect(container.querySelector<HTMLButtonElement>('button[data-feature="WT-6"]')?.disabled).toBe(true);
  await act(async () => root!.render(<WorktreePopover repoPath="/path/to/repo" isOpen onClose={() => {}} onToggle={() => {}} tasks={tasks} worktreeEnabled activeBranch="feature/test" />));
  expect(container.querySelector("#worktree-button")?.textContent).toContain("Worktree · feature/test");
});

test("[ADR-0038.D2] WorktreePopover renders rows, disables discard on running tasks, and expands inline diff", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  let isOpen = true;
  const notice: { message: string | null } = { message: null };

  await act(async () => {
    root!.render(
      <WorktreePopover
        repoPath="/path/to/repo"
        isOpen={isOpen}
        onClose={() => { isOpen = false; }}
        onToggle={() => { isOpen = !isOpen; }}
        tasks={sampleTasks}
        onNotice={(msg) => { notice.message = msg; }}
      />
    );
  });

  // Check rows rendered
  const popover = container.querySelector("#worktree-popover");
  expect(popover).not.toBeNull();

  // Find discard buttons: task-1 is running (should be disabled), task-2 is completed (should be enabled)
  const discardButtons = container.querySelectorAll('button[data-feature="WT-6"]') as NodeListOf<HTMLButtonElement>;
  expect(discardButtons.length).toBe(2);
  expect(discardButtons[0].disabled).toBe(true);
  expect(discardButtons[1].disabled).toBe(false);

  const editorButtons = container.querySelectorAll('button[data-feature="WT-5"]') as NodeListOf<HTMLButtonElement>;
  expect(editorButtons[0].disabled).toBe(false);
  expect(editorButtons[1].disabled).toBe(true);
  expect(container.textContent).toContain("Set an editor in Settings, General");
  await act(async () => { editorButtons[0].click(); });
  expect(invokedCommands.filter((c) => c.command === "open_worktree_in_editor")).toEqual([
    { command: "open_worktree_in_editor", args: { path: "/path/to/.bentobox-worktrees/repo/task-1" } },
  ]);

  // View diff button expands inline diff
  const viewDiffButtons = container.querySelectorAll('button[data-feature="WT-3"]') as NodeListOf<HTMLButtonElement>;
  expect(viewDiffButtons.length).toBe(2);
  await act(async () => {
    viewDiffButtons[0].click();
  });

  // Verify inline diff preview is displayed with diff text
  const pre = container.querySelector("pre");
  expect(pre).not.toBeNull();
  expect(pre?.textContent).toContain("diff --git a/file.ts b/file.ts");

  // Discard task-2 opens confirmation dialog
  await act(async () => {
    discardButtons[1].click();
  });

  const confirmDiscardBtn = Array.from(document.querySelectorAll("button")).find(
    (b) => b.textContent?.includes("Confirm discard")
  );
  expect(confirmDiscardBtn).toBeDefined();

  await act(async () => {
    confirmDiscardBtn!.click();
  });

  const discardCalls = invokedCommands.filter((c) => c.command === "discard_worktree_with_backup");
  expect(discardCalls.length).toBe(1);
  expect(notice.message).toContain("Discarded worktree for task-2");
});
