import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { HandoffModal as HandoffModalType } from "./HandoffModal";
import type { createRoot as CreateRootType } from "react-dom/client";
import type { PlanTask } from "@/features/session/types";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
mock.module("./api", () => ({
  renderHandoff: (_root: string, handoff: { goal: string; files: { path: string }[] }) =>
    Promise.resolve(`${handoff.goal}\n${handoff.files.map((file) => file.path).join("\n") || "No files selected"}`),
}));


let root: Root | undefined;
let container: HTMLDivElement;
let HandoffModal: typeof HandoffModalType;
let createRoot: typeof CreateRootType;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ HandoffModal } = await import("./HandoffModal"));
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

const completedTask: PlanTask = {
  id: "task-1",
  title: "Detect agent binaries",
  team: "Core",
  harness: "omp",
  model: null,
  effort: null,
  worktree: true,
  files: ["src-tauri/src/runner/mod.rs"],
  dependencies: [],
  estimated_tokens: 1500,
  pinned: false,
  status: "completed",
};

test("[ADR-0038.D5] without dispatch, handoff shows a preview and an explanation", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(<HandoffModal task={completedTask} isOpen onClose={() => {}} workspaceRoot="/repo" />));
  expect(container.querySelector("#preview")?.textContent).toContain("Detect agent binaries");
  expect(container.textContent).toContain("Handoff submission is unavailable.");
  expect(container.textContent).not.toContain("Create handoff");
  expect(container.querySelector("#target-session, #target-harness, #handoff-submit, #constraints, #acceptance, #files-list")).toBeNull();
});

test("[ADR-0038.D5] HandoffModal live preview reactively updates with files and constraints", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  let isOpen = true;
  const onClose = () => {
    isOpen = false;
  };

  await act(async () => {
    root!.render(
      <HandoffModal
        task={completedTask}
        isOpen={isOpen}
        onClose={onClose}
        workspaceRoot="/repo"
        onSubmit={mock(() => {})}
      />
    );
  });

  const preview = container.querySelector("#preview");
  expect(preview).not.toBeNull();
  expect(preview?.textContent).toContain("Continue from completed task: Detect agent binaries");
  expect(preview?.textContent).toContain("src-tauri/src/runner/mod.rs");

  // Uncheck file to see 'No files selected'
  const fileCheckboxes = container.querySelectorAll(
    '#files-list input[type="checkbox"]'
  ) as NodeListOf<HTMLInputElement>;
  for (const cb of fileCheckboxes) {
    if (cb.checked) {
      await act(async () => {
        cb.click();
      });
    }
  }

  expect(container.querySelector("#preview")?.textContent).toContain("No files selected");

  // Edit constraints
  const constraintsArea = container.querySelector("#constraints") as HTMLTextAreaElement;
  await act(async () => {
    constraintsArea.value = "Strict unit testing only";
    constraintsArea.dispatchEvent(new Event("change", { bubbles: true }));
  });

  // Modal dismiss
  const closeBtn = container.querySelector('[aria-label="Close handoff"]') as HTMLButtonElement;
  await act(async () => {
    closeBtn.click();
  });
  expect(isOpen).toBe(false);
});

test("[ADR-0038.D5] HandoffModal submits structured handoff context on create handoff click", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  const submitted: { goal: string | null; filesCount: number } = { goal: null, filesCount: 0 };
  let isOpen = true;

  await act(async () => {
    root!.render(
      <HandoffModal
        task={completedTask}
        isOpen={isOpen}
        onClose={() => { isOpen = false; }}
        onSubmit={(data) => {
          submitted.goal = data.goal;
          submitted.filesCount = data.files.length;
        }}
        workspaceRoot="/repo"
      />
    );
  });

  const createBtn = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent?.includes("Create handoff")
  );
  expect(createBtn).toBeDefined();

  await act(async () => {
    createBtn!.click();
  });

  expect(submitted.goal).toContain("Detect agent binaries");
  expect(submitted.filesCount).toBe(1);
  expect(isOpen).toBe(false);
});
