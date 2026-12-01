import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { createRoot as CreateRootType } from "react-dom/client";
import type { WorktreePopover as WorktreePopoverType } from "./WorktreePopover";
import type { PlanTask } from "@/features/session/types";
import type { AdoptionCandidate } from "./api";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let invokedCommands: Array<{ command: string; args: unknown }> = [];
let candidates: AdoptionCandidate[] = [];
let adoptionError: string | null = null;
let candidateLoadError: string | null = null;
let holdWorktrees = false;
let pendingWorktrees: Array<(value: Array<{ path: string; branch: string; taskId: string }>) => void> = [];

mock.module("@tauri-apps/api/core", () => ({
  invoke: (command: string, args: unknown) => {
    invokedCommands.push({ command, args });
    if (command === "worktree_adoption_candidates") return candidateLoadError ? Promise.reject(candidateLoadError) : Promise.resolve(candidates);
    if (command === "adopt_worktree") return adoptionError ? Promise.reject(adoptionError) : Promise.resolve();
    if (command === "list_session_worktrees") {
      if (holdWorktrees) {
        const { promise, resolve } = Promise.withResolvers<Array<{ path: string; branch: string; taskId: string }>>();
        pendingWorktrees.push(resolve);
        return promise;
      }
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
        incomplete: false,
      });
    }
    if (command === "get_repo_branch") {
      return Promise.resolve("feature-branch");
    }
    if (command === "worktree_editor_available") {
      const { taskId } = args as { taskId: string };
      return Promise.resolve(taskId === "task-1" ? { available: true, reason: null } : { available: false, reason: "no_editor" });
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
  candidates = [];
  adoptionError = null;
  candidateLoadError = null;
  holdWorktrees = false;
  pendingWorktrees = [];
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
  await act(async () => root!.render(<WorktreePopover sessionId={7} repoPath="/path/to/repo" isOpen onClose={() => {}} onToggle={() => {}} tasks={tasks} worktreeEnabled={false} />));
  expect(container.querySelector("#worktree-button")?.textContent).toContain("Worktrees off");
  expect(container.querySelector<HTMLButtonElement>('button[data-feature="WT-4"]')?.disabled).toBe(true);
  expect(container.querySelector<HTMLButtonElement>('button[data-feature="WT-6"]')?.disabled).toBe(true);
  await act(async () => root!.render(<WorktreePopover sessionId={7} repoPath="/path/to/repo" isOpen onClose={() => {}} onToggle={() => {}} tasks={tasks} worktreeEnabled />));
  expect(container.querySelector("#worktree-button")?.textContent).toContain("Worktree · bentobox/task-1");
});

test("[ADR-0038.D2] refresh keeps same-session rows and badge without leaking them across sessions", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const render = (sessionId: number, refreshToken: number) => <WorktreePopover sessionId={sessionId} repoPath="/repo" baseBranch="main" isOpen onClose={() => {}} onToggle={() => {}} tasks={sampleTasks} refreshToken={refreshToken} />;
  await act(async () => root!.render(render(7, 1)));
  expect(container.querySelector("#worktree-button")?.textContent).toContain("bentobox/task-1");
  expect(container.querySelector("#worktree-popover")?.textContent).toContain("Implement feature");
  holdWorktrees = true;
  await act(async () => root!.render(render(7, 2)));
  expect(container.querySelector("#worktree-button")?.textContent).toContain("bentobox/task-1");
  expect(container.querySelector("#worktree-popover")?.textContent).toContain("Implement feature");
  const stale = [...pendingWorktrees];
  await act(async () => root!.render(render(8, 2)));
  expect(container.textContent).not.toContain("bentobox/task-1");
  expect(container.textContent).not.toContain("Implement feature");
  await act(async () => { for (const resolve of stale) resolve([{ path: "/old", branch: "bentobox/task-1", taskId: "task-1" }]); });
  expect(container.textContent).not.toContain("bentobox/task-1");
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
        sessionId={7}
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
    { command: "open_worktree_in_editor", args: { sessionId: 7, taskId: "task-1" } },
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
  const listCallsBeforeDiscard = invokedCommands.filter((c) => c.command === "list_session_worktrees").length;

  await act(async () => {
    confirmDiscardBtn!.click();
  });

  const discardCalls = invokedCommands.filter((c) => c.command === "discard_worktree_with_backup");
  expect(discardCalls.length).toBe(1);
  expect(discardCalls[0].args).toEqual({ repoPath: "/path/to/repo", sessionId: 7, taskId: "task-2" });
  expect(invokedCommands.filter((c) => c.command === "list_session_worktrees").length).toBeGreaterThan(listCallsBeforeDiscard);
  expect(notice.message).toContain("Discarded worktree for task-2");
});

const candidate: AdoptionCandidate = {
  sessionId: 7, sessionTitle: "Original session", repository: "/repo", taskId: "legacy-task",
  taskTitle: "Legacy work", taskStatus: "completed", revision: 3, path: "/worktrees/legacy",
  branch: "bentobox/legacy", instance: "instance-123", head: "head-123", baseline: "base-123",
  baselineSource: "historical", dirty: true, ahead: 4, evidenceKind: "priorRevision",
  evidenceRevision: 2, contenders: [{ sessionId: 8, sessionTitle: "Other session", taskId: "other-task", taskTitle: "Other work", taskStatus: "ready" }],
  blocked: null, confirmation: "opaque-confirmation-token",
};

async function renderAdoption() {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(<WorktreePopover sessionId={7} repoPath="/repo" baseBranch="main" isOpen onClose={() => {}} onToggle={() => {}} />));
}

function button(text: string): HTMLButtonElement {
  const result = Array.from(document.querySelectorAll("button")).find((element) => element.textContent?.trim() === text);
  if (!result) throw new Error(`Missing button: ${text}`);
  return result;
}

test("[ADR-0038.D6] candidates show all evidence and blocked reasons without adopting on discovery", async () => {
  candidates = [candidate, { ...candidate, path: "/worktrees/blocked", taskId: "blocked", taskTitle: "Blocked work", blocked: "Task lease is held" }];
  await renderAdoption();
  const section = container.querySelector('[aria-label="Unassigned worktrees"]')!;
  for (const value of ["/repo", "Original session", "7", "legacy-task", "Legacy work", "completed", "3", "/worktrees/legacy", "bentobox/legacy", "instance-123", "head-123", "base-123", "historical", "Dirty: Yes", "Commits ahead: 4", "Marker belongs to a prior plan revision", "Evidence revision: 2", "Other session", "8", "other-task", "Other work", "ready", "Task lease is held"]) {
    expect(section.textContent).toContain(value);
  }
  expect(section.textContent).not.toContain(candidate.confirmation);
  expect(section.querySelector("dl")).not.toBeNull();
  expect(section.querySelector("button")?.getAttribute("aria-label")).toContain("legacy-task, /worktrees/legacy");
  expect(Array.from(section.querySelectorAll("button")).map((element) => element.textContent?.trim())).toEqual(["Adopt Legacy work"]);
  expect(invokedCommands.filter((call) => call.command === "worktree_adoption_candidates")).toEqual([{ command: "worktree_adoption_candidates", args: { sessionId: 7, baseBranch: "main" } }]);
  expect(invokedCommands.some((call) => call.command === "adopt_worktree")).toBe(false);
});

test("[ADR-0038.D6] adoption requires renewed affirmation, supports cancellation, and refreshes both lists", async () => {
  candidates = [{ ...candidate, contenders: [] }];
  await renderAdoption();
  await act(async () => button("Adopt Legacy work").click());
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Competing sessions and tasks:None");
  expect(button("Confirm adoption").disabled).toBe(true);
  await act(async () => button("Cancel").click());
  expect(invokedCommands.some((call) => call.command === "adopt_worktree")).toBe(false);
  await act(async () => button("Adopt Legacy work").click());
  const checkbox = document.querySelector<HTMLInputElement>('[role="alertdialog"] input[type="checkbox"]')!;
  expect(checkbox.checked).toBe(false);
  await act(async () => checkbox.click());
  expect(button("Confirm adoption").disabled).toBe(false);
  const beforeCandidates = invokedCommands.filter((call) => call.command === "worktree_adoption_candidates").length;
  const beforeOwned = invokedCommands.filter((call) => call.command === "list_session_worktrees").length;
  await act(async () => button("Confirm adoption").click());
  expect(invokedCommands.filter((call) => call.command === "adopt_worktree")).toEqual([{ command: "adopt_worktree", args: { candidate: candidates[0], affirmed: true } }]);
  expect(invokedCommands.filter((call) => call.command === "worktree_adoption_candidates").length).toBe(beforeCandidates + 1);
  expect(invokedCommands.filter((call) => call.command === "list_session_worktrees").length).toBe(beforeOwned + 1);
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
});

test("[ADR-0038.D6] stale adoption closes confirmation, reports refusal and reloads evidence", async () => {
  candidates = [candidate];
  adoptionError = "HEAD changed";
  await renderAdoption();
  await act(async () => button("Adopt Legacy work").click());
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Other session");
  expect(button("Confirm adoption").disabled).toBe(true);
  await act(async () => document.querySelector<HTMLInputElement>('[role="alertdialog"] input[type="checkbox"]')!.click());
  candidates = [{ ...candidate, head: "new-head" }];
  await act(async () => button("Confirm adoption").click());
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("HEAD changed");
  expect(container.textContent).toContain("new-head");
  expect(invokedCommands.filter((call) => call.command === "adopt_worktree")[0].args).toEqual({ candidate, affirmed: true });
  await act(async () => button("Adopt Legacy work").click());
  expect(button("Confirm adoption").disabled).toBe(true);
});

test("[ADR-0038.D6] blocked inspection failures show unavailable evidence without an adoption action", async () => {
  candidates = [{ ...candidate, path: "/worktrees/uninspectable", branch: "", instance: "", head: "", baseline: "", baselineSource: "unavailable", evidenceKind: "unknown", evidenceRevision: null, contenders: [], blocked: "Worktree inspection failed" }];
  await renderAdoption();
  const section = container.querySelector('[aria-label="Unassigned worktrees"]')!;
  expect(section.textContent).toContain("Branch: Unavailable");
  expect(section.textContent).toContain("Instance: Unavailable");
  expect(section.textContent).toContain("HEAD: Unavailable");
  expect(section.textContent).toContain("Baseline: Unavailable (source: unavailable)");
  expect(section.textContent).toContain("Ownership evidence: Unknown (inspection failed)");
  expect(section.textContent).toContain("Dirty: Unavailable");
  expect(section.textContent).toContain("Commits ahead: Unavailable");
  expect(section.textContent).toContain("Evidence revision: Unavailable");
  expect(section.textContent).toContain("Worktree inspection failed");
  expect(section.querySelector("button")).toBeNull();
  expect(invokedCommands.some((call) => call.command === "adopt_worktree")).toBe(false);
});

test("[ADR-0038.D6] changing sessions dismisses confirmation and resets stale loading and errors", async () => {
  candidates = [candidate];
  await renderAdoption();
  await act(async () => button("Adopt Legacy work").click());
  await act(async () => root!.render(<WorktreePopover repoPath="/repo" baseBranch="main" isOpen onClose={() => {}} onToggle={() => {}} />));
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(container.querySelector('[aria-label="Unassigned worktrees"]')).toBeNull();

  holdWorktrees = true;
  candidateLoadError = "Inspection unavailable";
  await act(async () => root!.render(<WorktreePopover sessionId={8} repoPath="/repo" baseBranch="main" isOpen onClose={() => {}} onToggle={() => {}} />));
  expect(container.textContent).toContain("Loading worktrees");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Inspection unavailable");
  await act(async () => root!.render(<WorktreePopover repoPath="/repo" baseBranch="main" isOpen onClose={() => {}} onToggle={() => {}} />));
  expect(container.textContent).toContain("No active worktrees");
  expect(container.textContent).not.toContain("Loading worktrees");
  expect(container.querySelector('[role="alert"]')).toBeNull();
});
