import { describe, expect, test } from "bun:test";
import type { DetectedHarness } from "../agent/api";
import type { Team } from "../teams/api";
import type { Plan } from "./types";
import {
  buildOneTaskPlan,
  buildSubAgentTask,
  isSubAgent,
  primaryTasks,
  orchestrationReady,
  queuedOnlyPlan,
  routingNote,
  splitRoutingNote,
  settledDirectRun,
  getComposerHarnessOptions,
  getModelDisplayName,
  modelPickerState,
  parsePlanCommand,
  resolveSendRoute,
  sendState,
  toggleSessionConcise,
  unavailableRouteDecision,
  validateHarnessRoute,
} from "./composer";

const sampleHarnesses: DetectedHarness[] = [
  {
    capabilities: {
      harness_id: "omp",
      display_name: "Oh My Pi",
      executable: "omp",
      transport: "acp",
      transport_args: ["acp"],
      binary_version: "19.2.1",
      models: null,
      effort_levels: null,
      features: {
        session_lifecycle: true,
        events: true,
        tool_permissions: true,
        cancellation: true,
        resume_history: null,
        usage_context: true,
      },
      known_limitations: [],
    },
    executable_path: "/opt/homebrew/bin/omp",
    runnable: true,
    launch_note: null,
  },
  {
    capabilities: {
      harness_id: "claude",
      display_name: "Claude Code",
      executable: "claude",
      transport: "acp",
      transport_args: [],
      binary_version: null,
      models: null,
      effort_levels: null,
      features: {
        session_lifecycle: true,
        events: true,
        tool_permissions: true,
        cancellation: true,
        resume_history: null,
        usage_context: true,
      },
      known_limitations: [],
    },
    executable_path: "npx",
    runnable: false,
    launch_note: "downloads the adapter with npx on first use",
  },
  {
    capabilities: {
      harness_id: "pi",
      display_name: "Pi Native",
      executable: "pi",
      transport: "native_process",
      transport_args: [],
      binary_version: "1.0.0",
      models: null,
      effort_levels: null,
      features: {
        session_lifecycle: false,
        events: false,
        tool_permissions: false,
        cancellation: false,
        resume_history: null,
        usage_context: false,
      },
      known_limitations: [],
    },
    executable_path: "/usr/local/bin/pi",
    runnable: false,
    launch_note: null,
  },
];

describe("[ADR-0017.D4] buildOneTaskPlan shape", () => {
  test("[ADR-0020.D1] creates a one-task plan with the unchanged title and chosen settings", () => {
    const tasks = buildOneTaskPlan("  Implement ADR-0017 frontend  ", "omp", true, "abc123");
    expect(tasks).toEqual([
      {
        id: "task-abc123",
        title: "  Implement ADR-0017 frontend  ",
        team: "",
        harness: "omp",
        worktree: true,
        files: [],
        dependencies: [],
        estimated_tokens: null,
        status: "queued",
      },
    ]);
  });

  test("respects false for worktree isolation", () => {
    const tasks = buildOneTaskPlan("Refactor helper", "codex", false, "fixed");
    expect(tasks[0].worktree).toBe(false);
    expect(tasks[0].harness).toBe("codex");
  });

  test("[ADR-0017.D4] distinct suffixes produce distinct workspace-safe task IDs", () => {
    const first = buildOneTaskPlan("First", "omp", true, "abc123")[0].id;
    const second = buildOneTaskPlan("Second", "omp", true, "abc124")[0].id;
    expect(first).not.toBe(second);
    expect(first).toMatch(/^[A-Za-z0-9_][A-Za-z0-9_-]*$/);
    expect(second).toMatch(/^[A-Za-z0-9_][A-Za-z0-9_-]*$/);
  });

  test("[ADR-0021.D2] carries optional model parameter on plan task", () => {
    const withModel = buildOneTaskPlan("Task with model", "omp", true, "m1", "sonnet");
    expect(withModel[0].model).toBe("sonnet");

    const withNull = buildOneTaskPlan("Task with default model", "omp", true, "m2", null);
    expect(withNull[0].model).toBeNull();

    const withoutModel = buildOneTaskPlan("Task without model", "omp", true, "m3");
    expect(withoutModel[0].model).toBeUndefined();
  });
});

test("[ADR-0012.D3] sub-agent tasks retain the routed prompt and settings", () => {
  const primary = buildOneTaskPlan("Main", "omp", false, "main")[0];
  const sub = buildSubAgentTask("  Question  ", "codex", true, "123", "luna", "high");
  expect(sub).toEqual({ id: "sub-123", title: "Question", team: "", pinned: true, prompt: "  Question  ", harness: "codex", model: "luna", effort: "high", worktree: true, files: [], dependencies: [], estimated_tokens: null, status: "queued" });
  expect(isSubAgent(sub)).toBe(true);
  expect(isSubAgent(primary)).toBe(false);
  const plan: Plan = { session_id: 1, revision: 1, phase: "Build", approved: true, estimated_tokens: null, tasks_started: true, tasks: [primary, sub] };
  expect(primaryTasks(plan)).toEqual([primary]);
  expect(primaryTasks(null)).toEqual([]);
});

test("[ADR-0089.D1] sub-agent tasks derive a concise single-line title while keeping the full prompt", () => {
  const longPrompt = "\n  Use the design-studio and frontend-skill skills to implement the frontend UI for the newly accepted ADRs from PR #11\n  Second line with extra details";
  const sub = buildSubAgentTask(longPrompt, "claude", false, "short-1");
  expect(sub.prompt).toBe(longPrompt);
  expect(sub.title.endsWith("…")).toBe(true);
  expect(Array.from(sub.title).length).toBeLessThanOrEqual(60);
  expect(sub.title).toBe("Use the design-studio and frontend-skill skills to…");
});

test("[ADR-0012.D3] a running sub-agent neither settles the run nor blocks a running primary", () => {
  const primary = buildOneTaskPlan("Main", "omp", false, "main")[0];
  const sub = buildSubAgentTask("Question", "codex", false, "sub");
  const plan: Plan = { session_id: 1, revision: 1, phase: "Review", approved: true, estimated_tokens: null, tasks_started: true, tasks: [{ ...primary, status: "completed" }, { ...sub, status: "running" }] };
  expect(settledDirectRun(plan)).toBe(false);
  expect(settledDirectRun({ ...plan, tasks: [plan.tasks[0], { ...sub, status: "completed" }] })).toBe(true);
  expect(sendState({ text: "@codex/luna Next", harness: "omp", plan: { ...plan, phase: "Build", tasks: [{ ...primary, status: "running" }, { ...sub, status: "running" }] } }).enabled).toBe(true);
  expect(sendState({ text: "@codex/luna Next", harness: "omp", plan: { ...plan, phase: "Build" } }).enabled).toBe(true);
  expect(sendState({ text: "(@codex/luna) Next", harness: "omp", plan: { ...plan, phase: "Build" } }).enabled).toBe(true);
  const approvedPlan = { ...plan, phase: "Approve" as const, tasks_started: false, tasks: [primary] };
  expect(sendState({ text: "@codex/luna Next", harness: "omp", plan: approvedPlan }).enabled).toBe(true);
  expect(sendState({ text: "@codex/luna Next", harness: "omp", plan: { ...approvedPlan, approved: false } }).enabled).toBe(false);
});

test("[ADR-0012.D1] carries the selected team into the task", () => {
  expect(buildOneTaskPlan("goal", "codex", false, "id", "model", { team: "team-id" })[0].team).toBe("team-id");
});

test("[ADR-0012.D1] pins explicit harness routes", () => {
  expect(buildOneTaskPlan("goal", "codex", false, "id", "model", { pinned: true })[0]).toMatchObject({ team: "", pinned: true });
});

test("[ADR-0012.D1] unavailable routes ask or fall back", () => {
  expect(unavailableRouteDecision("codex", false, "ask")).toEqual({ useFallback: false, error: expect.stringContaining("codex") });
  expect(unavailableRouteDecision("codex", false, "fallback")).toEqual({ useFallback: true, error: null });
  expect(unavailableRouteDecision("codex", true, "fallback")).toEqual({ useFallback: false, error: null });
});

test("[ADR-0012.D1] resolves routes without changing the session team", () => {
  const teams: Team[] = [{ id: "t1", name: "cheap", role: "orchestrator", isDefault: true, steps: [{ harness: "omp", model: "local", effort: null }] }, { id: "t2", name: "review", role: "review", isDefault: false, steps: [{ harness: "codex", model: "review-model", effort: null }] }];
  const input = { route: null, selectedHarness: "omp", sessionTeam: "t1", sessionModel: "original", teams, runnableHarnesses: ["codex", "omp"], unavailableAction: "ask" as const };
  const harnessRoute = { kind: "harness" as const, harness: "codex", model: "routed", effort: null };
  expect(resolveSendRoute({ ...input, route: harnessRoute })).toEqual({ error: null, harness: "codex", model: "routed", team: "", pinned: true });
  expect(resolveSendRoute({ ...input, route: { kind: "team", name: "review" } })).toEqual({ error: null, harness: "codex", model: "review-model", team: "t2", pinned: false });
  expect(resolveSendRoute(input)).toEqual({ error: null, harness: "omp", model: "local", team: "t1", pinned: false });
  expect(input.sessionTeam).toBe("t1");
  expect(resolveSendRoute({ ...input, route: harnessRoute, runnableHarnesses: ["omp"] })).toEqual({ error: expect.stringContaining("codex is unavailable") });
  expect(resolveSendRoute({ ...input, route: harnessRoute, runnableHarnesses: ["omp"], unavailableAction: "fallback" })).toEqual({ error: null, harness: "omp", model: "local", team: "t1", pinned: false });
  expect(resolveSendRoute({ ...input, route: harnessRoute, runnableHarnesses: ["omp"], unavailableAction: "fallback", sessionTeam: null })).toEqual({ error: null, harness: "omp", model: "original", team: "", pinned: false });
});

describe("[ADR-0017.D4] composer send disabled reasons", () => {
  const basePlan: Plan = {
    session_id: 1,
    revision: 1,
    phase: "Plan",
    approved: false,
    estimated_tokens: null,
    tasks_started: false,
    tasks: [],
  };

  test("disabled when plan is in progress (Plan, Approve, Build, Review)", () => {
    for (const phase of ["Plan", "Approve", "Build", "Review"] as const) {
      const state = sendState({
        text: "Add new feature",
        harness: "omp",
        plan: { ...basePlan, phase },
      });
      expect(state.enabled).toBe(false);
      expect(state.reason).toContain(`Plan in progress (${phase})`);
    }
  });

  test("[ADR-0018.D1] permits follow-ups to a running or review single-task chat but requires a harness", () => {
    const task = buildOneTaskPlan("First", "omp", false, "one")[0];
    for (const status of ["running", "review"] as const) {
      const plan = { ...basePlan, phase: status === "running" ? "Build" as const : "Review" as const, tasks: [{ ...task, status }] };
      expect(sendState({ text: "Follow up", harness: "omp", plan }).enabled).toBe(true);
      expect(sendState({ text: "Follow up", harness: null, plan }).enabled).toBe(false);
    }
  });

  test("disabled when harness is not selected", () => {
    const state = sendState({
      text: "Investigate crash",
      harness: null,
      plan: null,
    });
    expect(state.enabled).toBe(false);
    expect(state.reason).toBe("Select an ACP harness to run this goal.");
  });

  test("disabled when prompt text is empty or whitespace", () => {
    const state = sendState({
      text: "   ",
      harness: "omp",
      plan: null,
    });
    expect(state.enabled).toBe(false);
    expect(state.reason).toBe("Describe a goal for the agent.");
  });

  test("enabled when text is non-empty, harness is selected, and plan is null or closed/cancelled", () => {
    const freshState = sendState({
      text: "Write tests",
      harness: "omp",
      plan: null,
    });
    expect(freshState.enabled).toBe(true);
    expect(freshState.reason).toBeNull();

    for (const phase of ["Rejected", "Closed", "Cancelled"] as const) {
      const state = sendState({
        text: "Write tests",
        harness: "omp",
        plan: { ...basePlan, phase },
      });
      expect(state.enabled).toBe(true);
      expect(state.reason).toBeNull();
    }
  });
});

describe("[ADR-0017.D4] harness list options and runnable states", () => {
  test("includes all detected harnesses, marks non-acp as non-runnable, and exposes launch notes", () => {
    const options = getComposerHarnessOptions(sampleHarnesses);
    expect(options.length).toBe(3);
    expect(options.map((o) => o.harnessId)).toEqual(["omp", "claude", "pi"]);

    const omp = options.find((o) => o.harnessId === "omp")!;
    expect(omp.runnable).toBe(true);
    expect(omp.disabledReason).toBeNull();
    expect(omp.launchNote).toBeNull();

    const claude = options.find((o) => o.harnessId === "claude")!;
    expect(claude.runnable).toBe(false);
    expect(claude.disabledReason).toBe("downloads the adapter with npx on first use");
    expect(claude.launchNote).toBe("downloads the adapter with npx on first use");

    const pi = options.find((o) => o.harnessId === "pi")!;
    expect(pi.runnable).toBe(false);
    expect(pi.disabledReason).toBe("offline");
  });
});

test("[ADR-0018.D1] a multi-task plan awaiting approval blocks direct send", () => {
  const first = buildOneTaskPlan("First", "omp", false, "first")[0];
  const second = buildOneTaskPlan("Second", "omp", false, "second")[0];
  const plan: Plan = { session_id: 1, revision: 1, phase: "Plan", approved: false, estimated_tokens: null, tasks_started: false, tasks: [first, second] };
  const state = sendState({ text: "Another message", harness: "omp", plan });
  expect(state.enabled).toBe(false);
  expect(state.reason).toContain("Plan in progress");
});


describe("[ADR-0020.D2] toggleSessionConcise", () => {
  test("toggles concise setting optimistically and invokes API once", async () => {
    const calls: Array<{ id: number; enabled: boolean }> = [];
    let state = { sessions: [{ id: 1, conciseReplies: false }], error: null as string | null };
    const mutate = (updater: (prev: typeof state) => typeof state) => {
      state = updater(state);
    };

    const ok = await toggleSessionConcise(
      1,
      mutate,
      async (id, enabled) => {
        calls.push({ id, enabled });
      }
    );

    expect(ok).toBe(true);
    expect(calls).toEqual([{ id: 1, enabled: true }]);
    expect(state.sessions[0].conciseReplies).toBe(true);
    expect(state.error).toBeNull();
  });

  test("rolls back and shows error banner on failure", async () => {
    let state = { sessions: [{ id: 1, conciseReplies: false }], error: null as string | null };
    const mutate = (updater: (prev: typeof state) => typeof state) => {
      state = updater(state);
    };

    const ok = await toggleSessionConcise(
      1,
      mutate,
      async () => {
        throw new Error("backend failed");
      }
    );

    expect(ok).toBe(false);
    expect(state.sessions[0].conciseReplies).toBe(false);
    expect(state.error).toContain("backend failed");
  });

  test("rapid toggle: does not overwrite a newer toggle state on delayed failure", async () => {
    let state = { sessions: [{ id: 1, conciseReplies: false }], error: null as string | null };
    const mutate = (updater: (prev: typeof state) => typeof state) => {
      state = updater(state);
    };

    // First toggle starts (false -> true) and will fail later
    const { promise: firstApiPromise, reject: rejectFirst } = Promise.withResolvers<void>();
    const firstPromise = toggleSessionConcise(
      1,
      mutate,
      () => firstApiPromise
    );
    expect(state.sessions[0].conciseReplies).toBe(true);

    // User toggles again before first completes (true -> false), succeeds
    const secondPromise = toggleSessionConcise(
      1,
      mutate,
      async () => {}
    );
    await secondPromise;
    expect(state.sessions[0].conciseReplies).toBe(false);

    // Now first toggle fails: it should NOT roll back the second toggle's state
    rejectFirst(new Error("first toggle rejected"));
    await firstPromise;

    expect(state.sessions[0].conciseReplies).toBe(false);
    expect(state.error).toContain("first toggle rejected");
  });
});

describe("[ADR-0021.D2] modelPickerState mapping", () => {
  test("maps loading and undefined to loading state", () => {
    expect(modelPickerState(undefined)).toEqual({ status: "loading", message: "Loading models…", models: [], retry: false, note: null });
    expect(modelPickerState("loading")).toEqual({ status: "loading", message: "Loading models…", models: [], retry: false, note: null });
  });

  test("maps error to retryable error state", () => {
    expect(modelPickerState("error")).toEqual({ status: "error", message: "Could not load models", models: [], retry: true, note: null });
  });

  test("maps auth_required with note", () => {
    const state = modelPickerState({ status: "auth_required", models: [], currentModel: null, note: "Login with claude login", effort: null });
    expect(state).toEqual({ status: "auth_required", message: "Sign in to list models", models: [], retry: false, note: "Login with claude login" });
  });

  test("maps timeout and unavailable to retryable states with note", () => {
    expect(modelPickerState({ status: "timeout", models: [], currentModel: null, note: "Process timed out", effort: null })).toEqual({
      status: "timeout",
      message: "Could not load models",
      models: [],
      retry: true,
      note: "Process timed out",
    });
    expect(modelPickerState({ status: "unavailable", models: [], currentModel: null, note: "Harness not runnable", effort: null })).toEqual({
      status: "unavailable",
      message: "Could not load models",
      models: [],
      retry: true,
      note: "Harness not runnable",
    });
  });

  test("maps unadvertised and empty models list without inventing names", () => {
    expect(modelPickerState({ status: "unadvertised", models: [], currentModel: null, note: null, effort: null })).toEqual({
      status: "unadvertised",
      message: "Model selection not advertised by this agent",
      models: [],
      retry: false,
      note: null,
    });
    expect(modelPickerState({ status: "ready", models: [], currentModel: null, note: null, effort: null })).toEqual({
      status: "unadvertised",
      message: "Model selection not advertised by this agent",
      models: [],
      retry: false,
      note: null,
    });
  });

  test("maps ready status with advertised models", () => {
    const state = modelPickerState({
      status: "ready",
      models: [{ id: "sonnet", name: "Sonnet" }, { id: "haiku", name: "Haiku" }],
      currentModel: "sonnet",
      note: null,
      effort: null,
    });
    expect(state.status).toBe("ready");
    expect(state.message).toBeNull();
    expect(state.retry).toBe(false);
    expect(state.models).toEqual([{ id: "sonnet", name: "Sonnet" }, { id: "haiku", name: "Haiku" }]);
  });
});

describe("[ADR-0021.D2] getModelDisplayName", () => {
  test("getModelDisplayName returns Default model or advertised name without inventing models", () => {
    const models = [{ id: "sonnet", name: "Sonnet" }, { id: "haiku", name: "Haiku" }];
    expect(getModelDisplayName(null, models)).toBe("Default model");
    expect(getModelDisplayName(undefined, models)).toBe("Default model");
    expect(getModelDisplayName("sonnet", models)).toBe("Sonnet");
    expect(getModelDisplayName("raw-id", models)).toBe("raw-id");
  });
});

test("[ADR-0022.D2] validates routed model and effort and includes effort on the task", () => {
  const catalog = { status: "ready" as const, models: [{ id: "model", name: "Model" }], currentModel: null, note: null, effort: { configId: "thought", kind: "select" as const, current: null, options: [{ id: "xhigh", name: "Extra high", description: null }] } };
  const route = { kind: "harness" as const, harness: "codex", model: "model", effort: "xhigh" };
  expect(validateHarnessRoute(route, catalog)).toBeNull();
  expect(validateHarnessRoute({ ...route, effort: "unknown" }, catalog)).toContain("not advertised");
  expect(validateHarnessRoute({ ...route, model: "unknown" }, catalog)).toContain("not advertised");
  expect(buildOneTaskPlan("work", route.harness, false, "1", route.model, { pinned: true, effort: route.effort })[0].effort).toBe("xhigh");
});

test("[ADR-0018.D1] a settled one-task Review plan does not block the next message", () => {
  const task = buildOneTaskPlan("First", "omp", false, "one")[0];
  for (const status of ["failed", "cancelled", "completed"] as const) {
    const plan: Plan = { session_id: 1, revision: 1, phase: "Review", approved: true, estimated_tokens: null, tasks_started: true, tasks: [{ ...task, status }] };
    expect(sendState({ text: "Try again", harness: "omp", plan }).enabled).toBe(true);
  }
});

test("[ADR-0040.D2] parsePlanCommand recognizes only the /plan command", () => {
  expect(parsePlanCommand("/plan Ship it")).toBe("Ship it");
  expect(parsePlanCommand("  /plan   Ship it  ")).toBe("Ship it");
  expect(parsePlanCommand("/plan\nShip it")).toBe("Ship it");
  expect(parsePlanCommand("/plan")).toBe("");
  expect(parsePlanCommand("/plan   ")).toBe("");
  expect(parsePlanCommand("/planx foo")).toBeNull();
  expect(parsePlanCommand("please /plan this")).toBeNull();
});

test("[ADR-0040.D2] a failed main task with an idle sub-agent leaves the composer usable", () => {
  const primary = buildOneTaskPlan("Main", "omp", false, "main")[0];
  const sub = buildSubAgentTask("Question", "claude", false, "sub");
  const stuck: Plan = { session_id: 1, revision: 1, phase: "Build", approved: true, estimated_tokens: null, tasks_started: true, tasks: [{ ...primary, status: "failed" }, { ...sub, status: "review" }] };
  expect(settledDirectRun(stuck)).toBe(true);
  expect(sendState({ text: "found the issue", harness: "omp", plan: stuck }).enabled).toBe(true);
  const working: Plan = { ...stuck, tasks: [{ ...primary, status: "failed" }, { ...sub, status: "running" }] };
  expect(settledDirectRun(working)).toBe(false);
  expect(sendState({ text: "found the issue", harness: "omp", plan: working }).enabled).toBe(false);
  const liveMain: Plan = { ...stuck, tasks: [{ ...primary, status: "review" }, { ...sub, status: "review" }] };
  expect(settledDirectRun(liveMain)).toBe(false);
  expect(settledDirectRun({ ...stuck, tasks: [{ ...primary, status: "queued" }, { ...sub, status: "review" }] })).toBe(false);
});

test("[ADR-0056.D3] a plan with only queued tasks does not block the composer", () => {
  const task = { id: "t", title: "t", team: "", harness: "codex", model: null, effort: null, worktree: false, files: [], dependencies: [], estimated_tokens: null, pinned: false, status: "queued" } as unknown as Plan["tasks"][number];
  const plan = { session_id: 1, revision: 1, phase: "Approve", approved: true, estimated_tokens: null, tasks_started: false, tasks: [task] } as unknown as Plan;
  expect(queuedOnlyPlan(plan)).toBe(true);
  expect(sendState({ text: "hello", harness: "codex", plan }).enabled).toBe(true);
  expect(queuedOnlyPlan({ ...plan, tasks: [{ ...task, status: "running" }] })).toBe(false);
});

test("[ADR-0012.D9] the routing note names every target and is split off the chat bubble", () => {
  const routes = [{ kind: "harness", harness: "codex", model: "gpt-6", effort: "high" }, { kind: "team", name: "cheap" }] as never;
  const note = routingNote(routes);
  expect(note).toContain("`codex/gpt-6:high`");
  expect(note).toContain("`team:cheap`");
  expect(note).toContain("gather any needed context/data");
  expect(note).toContain("hand off to another model or harness");
  expect(splitRoutingNote(`review this${note}`)).toEqual({ text: "review this", targets: ["codex/gpt-6:high", "team:cheap"] });
  expect(splitRoutingNote("review this\n\n[BentoBox routing note] The user asked for this work to be done by: `codex/gpt-6:high`. Start one sub-agent per target.")).toEqual({ text: "review this", targets: ["codex/gpt-6:high"] });
  expect(splitRoutingNote("plain")).toEqual({ text: "plain", targets: [] });
});

test("[ADR-0012.D9] orchestration is ready only after the agent recorded it", () => {
  const event = (id: number, kind: string, task: string) => ({ id, session_id: 1, task_id: null, kind, payload: { plan_task_id: task }, created_at: "" });
  expect(orchestrationReady([event(1, "orchestration_ready", "main")], "main")).toBe(true);
  expect(orchestrationReady([event(1, "orchestration_ready", "main"), event(2, "orchestration_unavailable", "main")], "main")).toBe(false);
  expect(orchestrationReady([event(1, "orchestration_ready", "other")], "main")).toBe(false);
});
