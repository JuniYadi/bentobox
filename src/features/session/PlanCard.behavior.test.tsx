import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { PlanCard as PlanCardType } from "./PlanCard";
import type { createRoot as CreateRootType } from "react-dom/client";
import type { Plan } from "./types";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let mockRevisePlan = mock((_sessionId: number, _tasks: unknown[], _feedback?: string | null, _expectedRevision?: number): Promise<unknown> => {
  return Promise.resolve({ ...samplePlan, revision: 3 });
});

mock.module("@tauri-apps/api/core", () => ({
  transformCallback: () => 1,
  invoke: (cmd: string, args: { sessionId: number; tasks: unknown[]; feedback?: string | null; expectedRevision?: number }) => {
    if (cmd === "session_revise_plan") {
      return mockRevisePlan(args.sessionId, args.tasks, args.feedback, args.expectedRevision);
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
      dependencies: ["task-1"],
      estimated_tokens: 1300,
      pinned: false,
      status: "queued",
    },
  ],
};

test("[ADR-0028.D1] plan shows orchestrator identity and estimates for the edited task graph", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root!.render(<PlanCard plan={samplePlan} onApprove={() => {}} />); });
  expect(container.textContent).toContain("Orchestrator · read-only");
  expect(container.textContent).toContain("2,500");
  await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Remove task"]')!.click(); });
  expect(container.textContent).toContain("1,300");
  expect(container.textContent).not.toContain("2,500");
  await act(async () => { container.querySelector<HTMLButtonElement>("[id=add-task]")!.click(); });
  expect(container.textContent).toContain("est. unknown tokens");
});


test("[ADR-0028.D2] task catalogs load for assigned and newly selected harnesses without changing other assignments", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const harnesses = ["omp", "codex"].map((id) => ({
    executable_path: id, runnable: true, launch_note: null,
    capabilities: { harness_id: id, display_name: id, executable: id, transport: "acp" as const, transport_args: [], binary_version: null, models: [], effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] },
  }));
  const tasks = samplePlan.tasks.map((task) => ({ ...task, harness: "codex", model: "old-model" }));
  const plan = { ...samplePlan, tasks };
  const probe = mock((_id: string, _refresh?: boolean) => {});
  const catalog = { status: "ready" as const, models: [{ id: "new-model", name: "New model" }], currentModel: null, note: null, effort: null };
  const render = async (catalogs: Record<string, typeof catalog | "loading" | "error">) => {
    await act(async () => root!.render(<PlanCard plan={plan} onApprove={() => {}} harnesses={harnesses} pickerCatalogs={catalogs} onProbeCatalog={probe} />));
  };
  await render({ omp: catalog });
  expect(probe.mock.calls).toEqual([["codex"]]);
  expect(container.textContent).toContain("Loading models for codex");
  await render({ omp: catalog, codex: "loading" });
  expect(container.querySelectorAll('[role="status"]').length).toBe(2);
  await render({ omp: catalog, codex: "error" });
  expect(container.textContent).toContain("Models unavailable for codex");
  await act(async () => (Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Retry")) as HTMLButtonElement).click());
  expect(probe.mock.calls[probe.mock.calls.length - 1]).toEqual(["codex", true]);
  await render({ omp: catalog, codex: catalog });
  const models = container.querySelectorAll<HTMLSelectElement>('select[aria-label="Task model"]');
  expect(models[0].value).toBe("old-model");
  expect(models[0].selectedOptions[0].disabled).toBe(true);
  expect(container.textContent).toContain("Model old-model is not advertised by codex");
  await act(async () => { models[0].value = "new-model"; models[0].dispatchEvent(new Event("change", { bubbles: true })); });
  expect(models[1].value).toBe("old-model");
  const selects = container.querySelectorAll<HTMLSelectElement>('select[aria-label="Task harness"]');
  await act(async () => { selects[0].value = "omp"; selects[0].dispatchEvent(new Event("change", { bubbles: true })); });
  expect(selects[1].value).toBe("codex");
  expect(container.querySelectorAll<HTMLSelectElement>('select[aria-label="Task model"]')[1].value).toBe("old-model");
});

test("[ADR-0028.D2] unavailable task catalogs do not appear to load and retain saved models", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const harness = { executable_path: "omp", runnable: false, launch_note: null, capabilities: { harness_id: "omp", display_name: "omp", executable: "omp", transport: "acp" as const, transport_args: [], binary_version: null, models: [], effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] } };
  const plan = { ...samplePlan, tasks: [{ ...samplePlan.tasks[0], model: "saved-model" }] };
  const probe = mock((_id: string) => {});
  for (const props of [
    { harnesses: [harness], onProbeCatalog: probe },
    { harnesses: [], onProbeCatalog: probe },
    { harnesses: [{ ...harness, runnable: true }] },
  ]) {
    await act(async () => root!.render(<PlanCard plan={plan} onApprove={() => {}} {...props} />));
    expect(container.textContent).toContain("Models unavailable for omp");
    expect(container.textContent).toContain("saved-model");
    expect(container.textContent).not.toContain("Loading models");
    expect(container.querySelector<HTMLSelectElement>('select[aria-label="Task harness"]')?.value).toBe("omp");
  }
  expect(probe).not.toHaveBeenCalled();
  await act(async () => root!.render(<PlanCard plan={plan} onApprove={() => {}} pickerCatalogs={{ omp: "error" }} />));
  expect(container.textContent).toContain("Models unavailable for omp");
  expect(container.textContent).toContain("saved-model");
  expect(container.textContent).not.toContain("Loading models");
  const unassignedPlan = { ...plan, tasks: [{ ...plan.tasks[0], harness: "" }] };
  await act(async () => root!.render(<PlanCard plan={unassignedPlan} tasks={unassignedPlan.tasks} onApprove={() => {}} />));
  expect(container.textContent).toContain("Models unavailable: no harness assigned");
  expect(container.textContent).toContain("saved-model");
  expect(container.textContent).not.toContain("Loading models");
  await act(async () => root!.render(<PlanCard plan={plan} onApprove={() => {}} pickerCatalogs={{ omp: "loading" }} />));
  expect(container.textContent).toContain("Loading models for omp");
  expect(container.textContent).toContain("saved-model");
});

test("[ADR-0028.D2] selecting another task harness requests its catalog and preserves the other task", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const harnesses = ["omp", "codex"].map((id) => ({ executable_path: id, runnable: true, launch_note: null, capabilities: { harness_id: id, display_name: id, executable: id, transport: "acp" as const, transport_args: [], binary_version: null, models: [], effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] } }));
  const plan = { ...samplePlan, tasks: samplePlan.tasks.map((task) => ({ ...task, harness: "omp" })) };
  const probe = mock((_id: string) => {});
  const catalog = { status: "ready" as const, models: [{ id: "omp-model", name: "OMP model" }], currentModel: null, note: null, effort: null };
  await act(async () => root!.render(<PlanCard plan={plan} onApprove={() => {}} harnesses={harnesses} pickerCatalogs={{ omp: catalog }} onProbeCatalog={probe} />));
  const selects = container.querySelectorAll<HTMLSelectElement>('select[aria-label="Task harness"]');
  await act(async () => { selects[0].value = "codex"; selects[0].dispatchEvent(new Event("change", { bubbles: true })); });
  expect(probe.mock.calls).toEqual([["codex"]]);
  expect(container.textContent).toContain("Loading models for codex");
  expect(selects[1].value).toBe("omp");
});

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
  expect(currentTasks[0].pinned).toBe(true);
  expect(currentTasks[0].team).toBe("");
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
  expect(mockRevisePlan).toHaveBeenCalledWith(1, samplePlan.tasks, "Add unit tests first", 2);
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

test("[ADR-0038.D4] removing a task removes its dependency edges", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  let tasks = samplePlan.tasks;
  await act(async () => root!.render(<PlanCard plan={samplePlan} tasks={tasks} onTasksChange={(next) => { tasks = next; }} onApprove={() => {}} />));
  await act(async () => (container.querySelector('button[aria-label="Remove task"]') as HTMLButtonElement).click());
  expect(tasks).toHaveLength(1);
  expect(tasks[0].dependencies).toEqual([]);
});

test("[ADR-0028.D2] pending feedback revision shows busy and blocks approval", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  const { promise, resolve } = Promise.withResolvers<Plan>();
  mockRevisePlan = mock(() => promise);
  await act(async () => root!.render(<PlanCard plan={samplePlan} feedback="Improve tests" onApprove={() => {}} />));
  await act(async () => (container.querySelector("#revise") as HTMLButtonElement).click());
  expect(mockRevisePlan).toHaveBeenCalledWith(1, samplePlan.tasks, "Improve tests", 2);
  expect(container.querySelector("#revise")?.textContent).toBe("Revising…");
  expect((container.querySelector("#approve") as HTMLButtonElement).disabled).toBe(true);
  await act(async () => resolve({ ...samplePlan, revision: 3 }));
});
