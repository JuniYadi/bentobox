import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, mock, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { Team } from "./api";
import type { RunningTeamStatus, TeamRuntimeSnapshot } from "../runner/api";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());
let statuses: RunningTeamStatus[] = [];
let listener: (() => void) | undefined;
let requests = 0;
let rejectSnapshot = false;
let pendingSnapshots: Array<(snapshot: TeamRuntimeSnapshot) => void> | null = null;
let requestStarted: (() => void) | undefined;
const delay = () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 80);
  return promise;
};
mock.module("../runner/api", () => ({
  runnerRunningTeamStatus: async () => {
    requests++;
    requestStarted?.();
    requestStarted = undefined;
    if (rejectSnapshot) throw new Error("registry unavailable");
    if (pendingSnapshots) {
      const { promise, resolve } = Promise.withResolvers<TeamRuntimeSnapshot>();
      pendingSnapshots.push(resolve);
      return promise;
    }
    return { tasks: statuses, orchestrating: false, unattributedTasks: false };
  },
  onRunnerEvent: async (handler: () => void) => { listener = handler; return () => { listener = undefined; }; },
}));
mock.module("../agent/api", () => ({
  listDetectedHarnesses: async () => [{ capabilities: { harness_id: "first", display_name: "First" }, runnable: true }],
  agentListModels: async () => ({ status: "timeout", models: [] }),
}));
mock.module("../auth/api", () => ({ getAuthStatus: async () => ({ state: "authenticated", auth_method: null }) }));
// The component must load after the runner API mock is installed.
const { TeamsSection } = await import("./TeamsSection");
const team: Team = { id: "canonical", name: "friendly", role: "sub_agents", isDefault: false, steps: [
  { harness: "first", model: "one", effort: "low" },
  { harness: "second", model: "two", effort: null },
] };
const run: RunningTeamStatus = { sessionId: 1, taskId: "a", teamId: "canonical", teamName: "friendly", active: { stepIndex: 1, step: team.steps[1], reason: null }, skipped: [{ stepIndex: 0, step: team.steps[0], reason: "authentication_required" }] };

test("[ADR-0030.D2] renders observed concurrent activity and never transfers it to edited rows", () => {
  const other = { ...run, taskId: "b", active: { stepIndex: 0, step: team.steps[0], reason: null }, skipped: [] };
  const html = renderToStaticMarkup(<TeamsSection initialTeams={[team]} initialSubscriptions={[]} initialRunningTeams={{ tasks: [run, other], orchestrating: false, unattributedTasks: false }} />);
  expect(html.match(/>Live<\/span>/g)).toHaveLength(2);
  const changed = { ...team, steps: [{ ...team.steps[0], effort: "high" as const }, team.steps[1]] };
  const edited = renderToStaticMarkup(<TeamsSection initialTeams={[changed]} initialSubscriptions={[]} initialRunningTeams={{ tasks: [run, other], orchestrating: false, unattributedTasks: false }} />);
  expect(edited.match(/>Live<\/span>/g)).toHaveLength(1);
  expect(edited).not.toContain("authentication_required");
  const skipped = renderToStaticMarkup(<TeamsSection initialTeams={[team]} initialSubscriptions={[]} initialRunningTeams={{ tasks: [run], orchestrating: false, unattributedTasks: false }} />);
  expect(skipped).toContain("Skipped: authentication_required");
  const uncertain = renderToStaticMarkup(<TeamsSection initialTeams={[team]} initialSubscriptions={[]} initialRunningTeams={{ tasks: [run], orchestrating: false, unattributedTasks: true }} />);
  expect(uncertain).not.toContain("Skipped: authentication_required");
  expect(uncertain).toContain(">Unknown</span>");
  expect(uncertain).toContain(">Live</span>");
});

test("[ADR-0030.D2] missing runtime and detection data stays unknown", () => {
  const html = renderToStaticMarkup(<TeamsSection initialTeams={[team]} />);
  expect(html.match(/>Unknown<\/span>/g)).toHaveLength(2);
  expect(html).not.toContain(">Live</span>");
  expect(html).not.toContain(">Standby</span>");
  expect(html).not.toContain(">Offline</span>");
});

test("[ADR-0030.D2] availability requires successful authentication and model evidence", () => {
  const subscription = {
    harness: { capabilities: { harness_id: "first", display_name: "First", executable: "first", transport: "acp" as const, transport_args: [], binary_version: null, models: null, effort_levels: null, features: { session_lifecycle: null, events: null, tool_permissions: null, cancellation: null, resume_history: null, usage_context: null }, known_limitations: [] }, executable_path: "/first", runnable: true, launch_note: null },
    auth: { state: "authenticated" as const, auth_method: null },
    models: ["one"],
  };
  const ready = renderToStaticMarkup(<TeamsSection initialTeams={[team]} initialSubscriptions={[subscription]} initialRunningTeams={{ tasks: [], orchestrating: false, unattributedTasks: false }} />);
  expect(ready).toContain(">Standby</span>");
  expect(ready).toContain(">Unknown</span>");
  const offline = renderToStaticMarkup(<TeamsSection initialTeams={[team]} initialSubscriptions={[{ ...subscription, harness: { ...subscription.harness, runnable: false } }]} initialRunningTeams={{ tasks: [], orchestrating: false, unattributedTasks: false }} />);
  expect(offline).toContain(">Offline</span>");
  const unknown = renderToStaticMarkup(<TeamsSection initialTeams={[team]} initialSubscriptions={[{ ...subscription, auth: null }]} initialRunningTeams={{ tasks: [], orchestrating: false, unattributedTasks: false }} />);
  expect(unknown).not.toContain(">Standby</span>");
  expect(unknown).toContain(">Unknown</span>");
  const planning = renderToStaticMarkup(<TeamsSection initialTeams={[team]} initialSubscriptions={[subscription]} initialRunningTeams={{ tasks: [], orchestrating: true, unattributedTasks: false }} />);
  expect(planning).not.toContain(">Standby</span>");
  expect(planning).toContain(">Unknown</span>");
  const resolving = renderToStaticMarkup(<TeamsSection initialTeams={[team]} initialSubscriptions={[subscription]} initialRunningTeams={{ tasks: [], orchestrating: false, unattributedTasks: true }} />);
  expect(resolving).not.toContain(">Standby</span>");
  expect(resolving).toContain(">Unknown</span>");
});

test("[ADR-0030.D2] a timed-out model catalog does not imply offline or standby", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => { root.render(<TeamsSection initialTeams={[team]} initialRunningTeams={{ tasks: [], orchestrating: false, unattributedTasks: false }} initialDefaultEffort="medium" initialUnavailableAction="ask" />); });
  expect(container.querySelector('[aria-label="Step 1 status"]')?.textContent).toBe("Unknown");
  await act(async () => { root.unmount(); });
});

test("[ADR-0030.D2] fetches a fresh registry snapshot after runner events", async () => {
  statuses = [];
  requests = 0;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => { root.render(<TeamsSection initialTeams={[team]} initialSubscriptions={[]} initialDefaultEffort="medium" initialUnavailableAction="ask" />); });
  expect(requests).toBe(1);
  expect(container.textContent).not.toContain("Live");
  statuses = [run];
  await act(async () => { listener?.(); await delay(); });
  expect(requests).toBe(2);
  expect(container.textContent).toContain("Live");
  expect(container.textContent).toContain("Skipped: authentication_required");
  await act(async () => { root.unmount(); });
  expect(listener).toBeUndefined();
});

test("[ADR-0030.D2] coalesces events during an in-flight request and refreshes afterward", async () => {
  pendingSnapshots = [];
  requests = 0;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => { root.render(<TeamsSection initialTeams={[team]} initialSubscriptions={[]} initialDefaultEffort="medium" initialUnavailableAction="ask" />); });
  await act(async () => { listener?.(); listener?.(); listener?.(); await delay(); });
  expect(requests).toBe(1);
  await act(async () => { pendingSnapshots![0]({ tasks: [run], orchestrating: false, unattributedTasks: false }); await delay(); });
  expect(container.textContent).toContain("Live");
  expect(requests).toBe(2);
  await act(async () => { pendingSnapshots![1]({ tasks: [], orchestrating: false, unattributedTasks: false }); });
  expect(container.textContent).not.toContain("Live");
  await act(async () => { root.unmount(); });
  pendingSnapshots = null;
});

test("[ADR-0030.D2] publishes snapshots while runner events continue", async () => {
  pendingSnapshots = [];
  requests = 0;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => { root.render(<TeamsSection initialTeams={[team]} initialSubscriptions={[]} initialDefaultEffort="medium" initialUnavailableAction="ask" />); });
  const firstFollowUp = Promise.withResolvers<void>();
  requestStarted = firstFollowUp.resolve;
  await act(async () => {
    listener?.();
    pendingSnapshots![0]({ tasks: [run], orchestrating: false, unattributedTasks: false });
    await firstFollowUp.promise;
  });
  expect(requests).toBe(2);
  expect(container.textContent).toContain("Live");
  expect(container.textContent).toContain("Skipped: authentication_required");
  const secondFollowUp = Promise.withResolvers<void>();
  requestStarted = secondFollowUp.resolve;
  const other = { ...run, active: { stepIndex: 0, step: team.steps[0], reason: null }, skipped: [] };
  await act(async () => {
    listener?.();
    pendingSnapshots![1]({ tasks: [other], orchestrating: false, unattributedTasks: false });
    await secondFollowUp.promise;
  });
  expect(requests).toBe(3);
  expect(container.querySelector('[aria-label="Step 1 status"]')?.textContent).toBe("Live");
  expect(container.textContent).not.toContain("Skipped: authentication_required");
  await act(async () => { pendingSnapshots![2]({ tasks: [], orchestrating: false, unattributedTasks: false }); });
  expect(container.textContent).not.toContain("Live");
  await act(async () => { root.unmount(); });
  pendingSnapshots = null;
});

test("[ADR-0030.D2] failed refresh clears previously live attribution", async () => {
  statuses = [run];
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => { root.render(<TeamsSection initialTeams={[team]} initialSubscriptions={[]} initialDefaultEffort="medium" initialUnavailableAction="ask" />); });
  expect(container.textContent).toContain("Live");
  rejectSnapshot = true;
  await act(async () => { listener?.(); await delay(); });
  expect(container.textContent).not.toContain("Live");
  expect(container.querySelector('[aria-label="Step 2 status"]')?.textContent).toBe("Unknown");
  await act(async () => { root.unmount(); });
  rejectSnapshot = false;
});

test("[ADR-0030.D2] coalesces event bursts and cancels pending refresh on unmount", async () => {
  statuses = [];
  requests = 0;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => { root.render(<TeamsSection initialTeams={[team]} initialSubscriptions={[]} initialDefaultEffort="medium" initialUnavailableAction="ask" />); });
  await act(async () => { listener?.(); listener?.(); listener?.(); await delay(); });
  expect(requests).toBe(2);
  await act(async () => { listener?.(); root.unmount(); await delay(); });
  expect(requests).toBe(2);
  expect(listener).toBeUndefined();
});

test("[ADR-0030.D2] unmount discards a pending snapshot and its queued refresh", async () => {
  pendingSnapshots = [];
  requests = 0;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => { root.render(<TeamsSection initialTeams={[team]} initialSubscriptions={[]} initialDefaultEffort="medium" initialUnavailableAction="ask" />); });
  await act(async () => { listener?.(); root.unmount(); });
  await act(async () => { pendingSnapshots![0]({ tasks: [run], orchestrating: false, unattributedTasks: false }); await delay(); });
  expect(requests).toBe(1);
  expect(container.textContent).not.toContain("Live");
  expect(listener).toBeUndefined();
  pendingSnapshots = null;
});
