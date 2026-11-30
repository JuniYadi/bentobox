import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { PlanCard as PlanCardType } from "./PlanCard";
import type { createRoot as CreateRootType } from "react-dom/client";
import type { Plan } from "./types";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let mockRevisePlan = mock((_sessionId: number, _tasks: unknown[], _feedback?: string): Promise<unknown> => {
  return Promise.resolve({ ...samplePlan, revision: 3 });
});

mock.module("@tauri-apps/api/core", () => ({
  transformCallback: () => 1,
  invoke: (cmd: string, args: { sessionId: number; tasks: unknown[]; feedback?: string }) => {
    if (cmd === "session_revise_plan") {
      return mockRevisePlan(args.sessionId, args.tasks, args.feedback);
    }
    return Promise.resolve();
  },
}));

let root: Root | undefined;
let container: HTMLDivElement;
let PlanCard: typeof PlanCardType;
let createRoot: typeof CreateRootType;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ PlanCard } = await import("./PlanCard"));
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

const samplePlan: Plan = {
  session_id: 1,
  revision: 2,
  phase: "Plan",
  approved: false,
  estimated_tokens: 2500,
  tasks_started: false,
  tasks: [
    {
      id: "task-1",
      title: "Build ACP bridge",
      team: "Infrastructure",
      harness: "omp",
      model: null,
      effort: null,
      worktree: true,
      files: [],
      dependencies: [],
      estimated_tokens: 1200,
      pinned: false,
      status: "queued",
    },
    {
      id: "task-2",
      title: "Stream session events",
      team: "Core",
      harness: "Codex",
      model: null,
      effort: null,
      worktree: true,
      files: [],
      dependencies: [],
      estimated_tokens: 1300,
      pinned: false,
      status: "queued",
    },
  ],
};

test("[ADR-0038.D3] new plan tasks inherit project defaults including disabled worktrees", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  let tasks = [...samplePlan.tasks];
  const defaults = { harness: "codex", model: "model-a", effort: "high", team: "team-id", worktree: false };
  await act(async () => root!.render(<PlanCard plan={samplePlan} tasks={tasks} onTasksChange={(next) => { tasks = next; }} onApprove={() => {}} taskDefaults={defaults} />));
  await act(async () => container.querySelector<HTMLButtonElement>("[id=\"add-task\"]")!.click());
  expect(tasks[tasks.length - 1]).toMatchObject(defaults);
});

test("[ADR-0038.D4] in-place plan editing: add, remove, and renumber tasks", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  let currentTasks = [...samplePlan.tasks];

  const renderComponent = async () => {
    await act(async () => {
      root!.render(
        <PlanCard
          plan={samplePlan}
          tasks={currentTasks}
          onTasksChange={(next) => {
            currentTasks = next;
            void renderComponent();
          }}
          onApprove={() => {}}
        />
      );
    });
  };

  await renderComponent();

  // Check initial task inputs
  const inputs = container.querySelectorAll('input[aria-label="Task title"]') as NodeListOf<HTMLInputElement>;
  expect(inputs.length).toBe(2);
  expect(inputs[0].value).toBe("Build ACP bridge");
  expect(inputs[1].value).toBe("Stream session events");

  // Click Add task
  const addBtn = container.querySelector("[id=\"add-task\"]") as HTMLButtonElement;
  expect(addBtn).not.toBeNull();
  await act(async () => {
    addBtn.click();
  });
  expect(currentTasks.length).toBe(3);
  const updatedInputs = container.querySelectorAll('input[aria-label="Task title"]') as NodeListOf<HTMLInputElement>;
  expect(updatedInputs[2].value).toBe("New task");

  // Remove first task
  const removeButtons = container.querySelectorAll('button[aria-label="Remove task"]');
  expect(removeButtons.length).toBe(3);
  await act(async () => {
    (removeButtons[0] as HTMLButtonElement).click();
  });
  expect(currentTasks.length).toBe(2);
  const finalInputs = container.querySelectorAll('input[aria-label="Task title"]') as NodeListOf<HTMLInputElement>;
  expect(finalInputs[0].value).toBe("Stream session events");
  expect(finalInputs[0].value).not.toBe("Build ACP bridge");
});

test("[ADR-0028.D2] changing one assignment preserves the others and yields a revised plan on approve", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  let currentTasks = [...samplePlan.tasks];
  const result: { approvedRevision: number | null; revisedPlan: Plan | null } = { approvedRevision: null, revisedPlan: null };

  mockRevisePlan = mock((_sessionId: number, tasks: unknown[]) => {
    return Promise.resolve({
      ...samplePlan,
      revision: 4,
      tasks: tasks as Plan["tasks"],
    });
  });

  const harnesses = ["omp", "claude", "codex"].map((id) => ({
    executable_path: id, runnable: true, launch_note: null,
    capabilities: {
      harness_id: id, display_name: id, executable: id, transport: "acp" as const,
      transport_args: [], binary_version: null, models: [], effort_levels: null,
      features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null },
      known_limitations: [],
    },
  }));

  await act(async () => {
    root!.render(
      <PlanCard
        plan={samplePlan}
        tasks={currentTasks}
        onTasksChange={(next) => {
          currentTasks = next;
        }}
        onPlanChange={(revised) => {
          result.revisedPlan = revised;
        }}
        onApprove={(rev) => {
          result.approvedRevision = rev;
        }}
        harnesses={harnesses}
      />
    );
  });

  // Change task 0 harness to codex
  const harnessSelects = container.querySelectorAll('select[aria-label="Task harness"]') as NodeListOf<HTMLSelectElement>;
  expect(harnessSelects.length).toBe(2);
  await act(async () => {
    harnessSelects[0].value = "codex";
    harnessSelects[0].dispatchEvent(new Event("change", { bubbles: true }));
  });

  // Verify task 1 was preserved
  expect(currentTasks[0].harness).toBe("codex");
  expect(currentTasks[1].harness).toBe("Codex");
  expect(currentTasks[1].title).toBe("Stream session events");
  expect(currentTasks[1].team).toBe("Core");

  // Re-render with updated tasks to simulate controlled parent
  await act(async () => {
    root!.render(
      <PlanCard
        plan={samplePlan}
        tasks={currentTasks}
        onTasksChange={(next) => {
          currentTasks = next;
        }}
        onPlanChange={(revised) => {
          result.revisedPlan = revised;
        }}
        onApprove={(rev) => {
          result.approvedRevision = rev;
        }}
        harnesses={harnesses}
      />
    );
  });

  // Click Approve & build
  const approveBtn = container.querySelector("#approve") as HTMLButtonElement;
  await act(async () => {
    approveBtn.click();
  });

  expect(mockRevisePlan).toHaveBeenCalledTimes(1);
  expect(result.approvedRevision).toBe(4);
  expect(result.revisedPlan?.revision).toBe(4);
});

test("[ADR-0028.D2] revise failure retains input and surfaces error, success clears input", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  let feedbackText = "Add unit tests first";
  mockRevisePlan = mock(() => Promise.reject(new Error("Orchestrator offline")));

  const renderWithFeedback = async () => {
    await act(async () => {
      root!.render(
        <PlanCard
          plan={samplePlan}
          feedback={feedbackText}
          onFeedbackChange={(fb) => {
            feedbackText = fb;
          }}
          onApprove={() => {}}
        />
      );
    });
  };

  await renderWithFeedback();

  const textarea = container.querySelector("#feedback") as HTMLTextAreaElement;
  expect(textarea.value).toBe("Add unit tests first");

  const reviseBtn = container.querySelector("#revise") as HTMLButtonElement;
  await act(async () => {
    reviseBtn.click();
    await Bun.sleep(20);
  });

  // Input retained on failure
  expect(feedbackText).toBe("Add unit tests first");
  const alert = container.querySelector('[role="alert"]');
  expect(alert).not.toBeNull();
  expect(alert?.textContent).toContain("Orchestrator offline");

  // Now simulate successful revise
  mockRevisePlan = mock(() => Promise.resolve({ ...samplePlan, revision: 3 }));
  await act(async () => {
    reviseBtn.click();
    await Bun.sleep(20);
  });

  expect(feedbackText).toBe("");
});
