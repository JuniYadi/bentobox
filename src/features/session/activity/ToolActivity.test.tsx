import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { DbEvent } from "../../../../src-tauri/src/db/api";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | undefined;
let container: HTMLDivElement;
let createRoot: typeof CreateRootType;
let ToolActivity: typeof import("./ToolActivity").ToolActivity;
let summarizeTurn: typeof import("./tools").summarizeTurn;
let TaskStatus: typeof import("./TaskStatus").TaskStatus;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ ToolActivity } = await import("./ToolActivity"));
  ({ summarizeTurn } = await import("./tools"));
  ({ TaskStatus } = await import("./TaskStatus"));
});
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
});
afterAll(async () => { await GlobalRegistrator.unregister(); });

const tool = (id: number, status: string, target = `cmd ${id}\nsecond line`): DbEvent => ({ id, session_id: 1, task_id: null, kind: "tool_call", payload: { tool_call_id: `c${id}`, tool: "bash", target, status }, created_at: "2026-12-06" });

async function mount(events: DbEvent[], props: { inProgress: boolean; onStop?: () => void; stopping?: boolean; defaultOpen?: boolean }) {
  const activity = summarizeTurn(events);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<ToolActivity {...activity} elapsedSeconds={83} {...props} />); });
}

const many = (count: number, last = "in_progress") => Array.from({ length: count }, (_, i) => tool(i + 1, i === count - 1 ? last : "completed"));

test("[ADR-0057.D3] [CHAT-12.S1] a running turn is one closed status line naming the current step", async () => {
  await mount(many(10), { inProgress: true });
  expect(container.querySelectorAll("[data-activity-row]")).toHaveLength(0);
  expect(container.querySelector("[data-activity-summary]")!.textContent).toBe("Running bash... · 1m 23s");
});

test("[ADR-0057.D1] Stop calls onStop and is disabled with Stopping label while stopping", async () => {
  let stops = 0;
  await mount(many(2), { inProgress: true, onStop: () => { stops += 1; } });
  await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Stop"]')!.click(); });
  expect(stops).toBe(1);
  await act(async () => root!.unmount());
  container.remove();
  await mount(many(2), { inProgress: true, onStop: () => {}, stopping: true });
  const button = container.querySelector<HTMLButtonElement>('[aria-label="Stop"]')!;
  expect(button.disabled).toBe(true);
  expect(button.textContent).toBe("Stopping…");
});

test("[ADR-0057.D3] [CHAT-12.S3] a closed finished turn keeps the failed step visible", async () => {
  const events = [tool(1, "completed"), tool(2, "failed", "rm nope"), tool(3, "completed")];
  await mount(events, { inProgress: false });
  expect(container.querySelector("[data-activity-summary]")!.textContent).toBe("Ran 3 tools · 1 failed · 1m 23s");
  expect(container.querySelector('[data-feature="CHAT2-3"]')!.getAttribute("data-state")).toBe("closed");
  const failed = container.querySelector("[data-activity-failed]")!;
  expect(failed.textContent).toContain("bash rm nope");
  expect(failed.querySelector('[data-activity-row="error"]')).not.toBeNull();
});

test("[ADR-0057.D5] [CHAT-12.S2] a finished turn shows 3 steps, failures first, until asked for all", async () => {
  const events = Array.from({ length: 7 }, (_, i) => tool(i + 1, i === 1 ? "failed" : "completed", `cmd ${i + 1}`));
  await mount(events, { inProgress: false, defaultOpen: true });
  const titles = () => [...container.querySelectorAll("[data-activity-list] [data-activity-row]")].map((row) => row.textContent!.match(/cmd \d+/)![0]);
  expect(titles()).toEqual(["cmd 2", "cmd 6", "cmd 7"]);
  const toggle = container.querySelector<HTMLButtonElement>("[data-activity-show-all]")!;
  expect(toggle.textContent).toBe("Show all 7");
  await act(async () => { toggle.click(); });
  expect(titles()).toEqual(events.map((_, i) => `cmd ${i + 1}`));
  expect(toggle.textContent).toBe("Show fewer");
});

test("[ADR-0057.D5] a running turn's opened list shows the last 4 steps", async () => {
  await mount(many(10), { inProgress: true, defaultOpen: true });
  expect(container.querySelectorAll("[data-activity-row]")).toHaveLength(4);
  expect(container.querySelector("[data-activity-earlier]")!.textContent).toBe("6 earlier actions");
  expect(container.querySelector("[data-activity-show-all]")).toBeNull();
});

test("[ADR-0057.D3] [CHAT-12.S2] the full list is in order, height-capped, with durations", async () => {
  const timed = (id: number): DbEvent => ({ ...tool(id, "completed"), payload: { tool_call_id: `c${id}`, tool: "bash", target: `cmd ${id}`, status: "completed", description: `Step ${id}`, started_at_ms: 1000, finished_at_ms: 75000 } });
  await mount(Array.from({ length: 7 }, (_, i) => timed(i + 1)), { inProgress: false, defaultOpen: true });
  await act(async () => { container.querySelector<HTMLButtonElement>("[data-activity-show-all]")!.click(); });
  const list = container.querySelector("[data-activity-list]")!;
  expect(list.className).toContain("max-h-[60vh]");
  expect(list.className).toContain("overflow-auto");
  const rows = [...list.querySelectorAll("[data-activity-row]")];
  expect(rows).toHaveLength(7);
  expect(rows[0].textContent).toBe("Step 11m 14s");
  expect(container.querySelector("[data-activity-failed]")).toBeNull();
});

test("[ADR-0057.D3] a shell step that opened a pull request links it", () => {
  const event: DbEvent = { ...tool(1, "completed"), payload: { tool_call_id: "c1", tool: "Bash", target: "gh pr create --fill", status: "completed", output: "https://github.com/o/r/pull/215" } };
  expect(summarizeTurn([event]).rows[0].pullRequest).toEqual({ url: "https://github.com/o/r/pull/215", number: "215" });
});

test("[ADR-0057.D2] plan task status maps to pending, running, done and failed with only running emphasized", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<>{(["queued", "running", "completed", "failed"] as const).map((status, i) => <TaskStatus key={status} status={status} number={i + 1} />)}</>); });
  const lines = [...container.querySelectorAll("[data-task-state]")];
  expect(lines.map((line) => line.getAttribute("data-task-state"))).toEqual(["pending", "running", "done", "failed"]);
  expect(lines.map((line) => line.getAttribute("data-status"))).toEqual([null, "running", null, "error"]);
});

test("[ADR-0057.D1] each tool row expands to show the command and truncated output with a show-more toggle", async () => {
  const long = "x".repeat(2000);
  const events = [{ ...tool(1, "completed", "ls -la\nsecond line"), payload: { tool_call_id: "c1", tool: "bash", target: "ls -la\nsecond line", status: "completed", output: long } }, tool(2, "completed", "pwd")];
  await mount(events, { inProgress: false, defaultOpen: true });
  const expandable = container.querySelectorAll("[data-activity-expandable]");
  expect(expandable).toHaveLength(1);
  expect(container.querySelector("[data-activity-detail]")).toBeNull();
  await act(async () => { expandable[0].querySelector<HTMLButtonElement>("button")!.click(); });
  expect(container.querySelector("[data-activity-detail]")!.textContent).toContain("second line");
  expect(container.querySelector("[data-activity-output]")!.textContent!.length).toBeLessThan(700);
  await act(async () => { container.querySelector<HTMLButtonElement>("[data-activity-more]")!.click(); });
  expect(container.querySelector("[data-activity-output]")!.textContent).toBe(long);
});

test("[ADR-0057.D1] a Bash row shows its command, and a later update without a target keeps it", () => {
  const at = "2026-12-06T00:00:00Z";
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "tool_call", payload: { tool_call_id: "b1", tool: "Bash", kind: "execute", status: "in_progress", target: "cargo test --lib" }, created_at: at },
    { id: 2, session_id: 1, task_id: null, kind: "tool_call", payload: { tool_call_id: "b1", tool: "Bash", kind: "execute", status: "failed" }, created_at: at },
  ];
  const { rows } = summarizeTurn(events);
  expect(rows).toHaveLength(1);
  expect(rows[0].label).toBe("Bash cargo test --lib");
  expect(rows[0].status).toBe("error");
});

test("[ADR-0057.D1] summarizeTurn unwraps legacy omp JSON tool output strings", () => {
  const at = "2026-12-19T08:50:10Z";
  const raw = JSON.stringify({
    content: [{ type: "text", text: "Background task Rules complete." }],
    details: { progress: [{ id: "Rules", agent: "triage", status: "completed", recentTools: [{ tool: "bash" }] }] },
  });
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "tool_call", payload: { tool_call_id: "t1", tool: "task", status: "completed", output: raw }, created_at: at },
  ];
  const { rows } = summarizeTurn(events);
  expect(rows[0].output).toBe("Background task Rules complete.\n- [completed] Rules (triage) · 1 tool");
});

test("[ADR-0057.D1] running tool rows are expandable to inspect command and live output", async () => {
  const events: DbEvent[] = [{ ...tool(1, "in_progress", "bun test\n--isolate"), payload: { tool_call_id: "c1", tool: "bash", target: "bun test\n--isolate", status: "in_progress", output: "running..." } }];
  await mount(events, { inProgress: true, defaultOpen: true });
  const expandable = container.querySelector("[data-activity-expandable]");
  expect(expandable).not.toBeNull();
  await act(async () => { expandable!.querySelector<HTMLButtonElement>("button")!.click(); });
  expect(container.querySelector("[data-activity-detail]")!.textContent).toContain("--isolate");
  expect(container.querySelector("[data-activity-output]")!.textContent).toContain("running...");
});

test("[ADR-0057.D1] long single-line command without output is expandable and renders unwrapped in Terminal", async () => {
  const longCmd = "bun test src/features/settings/HarnessesSection.test.tsx src/features/settings/HarnessCards.behavior.test.tsx";
  const events: DbEvent[] = [{ id: 1, session_id: 1, task_id: null, kind: "tool_call", payload: { tool_call_id: "c1", tool: "run_command", target: longCmd, status: "completed" }, created_at: "2026-12-06" }];
  await mount(events, { inProgress: false, defaultOpen: true });
  const expandable = container.querySelector("[data-activity-expandable]");
  expect(expandable).not.toBeNull();
  await act(async () => { expandable!.querySelector<HTMLButtonElement>("button")!.click(); });
  const cmdNode = container.querySelector('[data-slot="terminal-command"]')!;
  expect(cmdNode.textContent).toBe(longCmd);
  expect(cmdNode.className).not.toContain("truncate");
  expect(cmdNode.className).toContain("whitespace-pre-wrap");
});

test("[ADR-0057.D1] tool calls with parent_tool_call_id group under their parent row and expand on click", async () => {
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "tool_call", payload: { tool_call_id: "p1", tool: "Agent", target: "Explore auth", status: "completed" }, created_at: "2026-12-14" },
    { id: 2, session_id: 1, task_id: null, kind: "tool_call", payload: { tool_call_id: "c1", parent_tool_call_id: "p1", tool: "Read", target: "src/auth.ts", status: "completed" }, created_at: "2026-12-14" },
    { id: 3, session_id: 1, task_id: null, kind: "tool_call", payload: { tool_call_id: "c2", parent_tool_call_id: "p1", tool: "Grep", target: "token", status: "failed" }, created_at: "2026-12-14" },
    { id: 4, session_id: 1, task_id: null, kind: "tool_call", payload: { tool_call_id: "p2", tool: "Agent", target: "Check tests", status: "in_progress" }, created_at: "2026-12-14" },
    { id: 5, session_id: 1, task_id: null, kind: "tool_call", payload: { tool_call_id: "c3", parent_tool_call_id: "p2", tool: "Bash", target: "bun test", status: "in_progress" }, created_at: "2026-12-14" },
  ];
  await mount(events, { inProgress: true, defaultOpen: true });
  const groups = container.querySelectorAll("[data-activity-group]");
  expect(groups).toHaveLength(2);
  expect(container.querySelector("[data-activity-summary]")!.textContent).toBe("Running Bash... · 1 failed · 1m 23s");
  expect(groups[0].textContent).toContain("Agent Explore auth");
  expect(groups[0].textContent).toContain("2 tools");
  expect(groups[0].textContent).toContain("1 failed");
  expect(groups[0].querySelector('[data-activity-row="error"]')).not.toBeNull();
  expect(groups[1].textContent).toContain("Agent Check tests");
  expect(groups[1].textContent).toContain("1 tool");
  expect(groups[1].textContent).toContain("running");
  expect(container.querySelector("[data-activity-children]")).toBeNull();

  await act(async () => { groups[0].querySelector<HTMLButtonElement>("button")!.click(); });
  const children = groups[0].querySelector("[data-activity-children]")!;
  expect(children.textContent).toContain("Read src/auth.ts");
  expect(children.textContent).toContain("Grep token");
  expect(groups[1].querySelector("[data-activity-children]")).toBeNull();
});
