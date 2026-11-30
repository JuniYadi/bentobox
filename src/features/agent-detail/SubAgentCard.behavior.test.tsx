import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { SubAgentCard as SubAgentCardType } from "./SubAgentCard";
import type { createRoot as CreateRootType } from "react-dom/client";
import type { PlanTask } from "@/features/session/types";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | undefined;
let container: HTMLDivElement;
let SubAgentCard: typeof SubAgentCardType;
let createRoot: typeof CreateRootType;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ SubAgentCard } = await import("./SubAgentCard"));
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

test("[ADR-0038.D1] Open agent button on completed task card triggers onOpen without losing session context", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  let opened = false;
  await act(async () => {
    root!.render(
      <SubAgentCard
        task={completedTask}
        onOpen={() => {
          opened = true;
        }}
      />
    );
  });

  const openBtn = container.querySelector("button:last-of-type") as HTMLButtonElement;
  expect(openBtn.textContent).toContain("Open agent");

  await act(async () => {
    openBtn.click();
  });

  expect(opened).toBe(true);

  // Check Hand off button is present on completed task
  const handoffBtn = container.querySelector('[data-feature="WT-11"]') as HTMLButtonElement;
  expect(handoffBtn).not.toBeNull();
  expect(handoffBtn.textContent).toContain("Hand off…");
});
