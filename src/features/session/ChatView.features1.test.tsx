import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { DbEvent } from "../../../src-tauri/src/db/api";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | undefined;
let container: HTMLDivElement;
let createRoot: typeof CreateRootType;
let Chat: typeof import("./ChatView").Chat;
let TooltipProvider: typeof import("../../components/ui/tooltip").TooltipProvider;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ TooltipProvider } = await import("../../components/ui/tooltip"));
  ({ Chat } = await import("./ChatView"));
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

test("[ADR-0034.D2] renders assistant and user text with Markdown formatting", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "user_message", payload: { plan_task_id: "t1", text: "Look at [site](https://example.com) and `inline code`" }, created_at: "2026-11-28" },
    { id: 2, session_id: 1, task_id: null, kind: "agent_message", payload: { plan_task_id: "t1", text: "<script>window.compromised = true</script>\n\n![tracking](https://evil.example/secret)\n\n```js\nconst x = 42;\n```" }, created_at: "2026-11-28" },
  ];

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root!.render(
      <TooltipProvider>
        <Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} />
      </TooltipProvider>
    );
  });

  expect(container.querySelector("a")?.getAttribute("href")).toBe("https://example.com");
  expect(container.querySelector("pre code")?.textContent).toContain("const x = 42;");
  expect(container.querySelector("article script, article img")).toBeNull();
});

test("[ADR-0034.D2] fenced code tokens have theme-aware syntax styles", async () => {
  // React DOM and components must load after HappyDOM GlobalRegistrator registers global window/document
  const { Markdown } = await import("../../components/markdown/Markdown");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root!.render(<Markdown source={'```js\nconst greeting = "hello";\n```\n\n```unknown\nplain text\n```'} />); });

  expect(container.querySelector(".markdown pre code .hljs-keyword")?.textContent).toBe("const");
  expect(container.querySelector(".markdown pre code .hljs-string")?.textContent).toBe('"hello"');
  expect(container.querySelectorAll("pre code")[1].textContent).toBe("plain text");

  const css = await Bun.file(new URL("../../styles/globals.css", import.meta.url)).text();
  expect(css).toMatch(/\.markdown pre code \.hljs-string[\s\S]*?\{\s*color:\s*var\(--muted-foreground\)/);
  expect(css).toMatch(/\.markdown pre code \.hljs-keyword[\s\S]*?\{\s*color:\s*var\(--foreground\);\s*font-weight:\s*700/);
});

test("[ADR-0034.D2] code copy reports an unavailable clipboard", async () => {
  const { Markdown } = await import("../../components/markdown/Markdown");
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  try {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => { root!.render(<Markdown source={"```js\nconst x = 42;\n```"} />); });
    await act(async () => { container.querySelector<HTMLButtonElement>("button")!.click(); });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Copy unavailable");
  } finally {
    if (descriptor) Object.defineProperty(navigator, "clipboard", descriptor);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

test("[ADR-0094.D2] code copy shows Copied state on success", async () => {
  const { Markdown } = await import("../../components/markdown/Markdown");
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => { copied.push(text); } },
  });
  try {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => { root!.render(<Markdown source={"```sh\nssh-keygen -t ed25519\n```"} />); });
    const copyButton = container.querySelector<HTMLButtonElement>('button[aria-label="Copy"]')!;
    await act(async () => { copyButton.click(); });
    expect(copied).toEqual(["ssh-keygen -t ed25519"]);
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="Copied"]')?.textContent).toContain("Copied");
    expect(container.querySelector<HTMLButtonElement>('button[data-copied="true"]')).toBeTruthy();
  } finally {
    if (descriptor) Object.defineProperty(navigator, "clipboard", descriptor);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

test("[ADR-0094.D1] Run in terminal triggers one-shot callback without calling onRunCommand", async () => {
  const { Markdown } = await import("../../components/markdown/Markdown");
  const runCalls: string[] = [];
  const oneShotCalls: string[] = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <Markdown
        source={"```bash\nbun dev\n```"}
        onRunCommand={async (cmd) => { runCalls.push(cmd); }}
        onRunInTerminal={async (cmd) => { oneShotCalls.push(cmd); }}
      />,
    );
  });
  const buttons = [...container.querySelectorAll("button")];
  const terminalButton = buttons.find((button) => button.textContent?.includes("Run in terminal"));
  expect(terminalButton).toBeTruthy();
  await act(async () => { terminalButton!.click(); });
  expect(oneShotCalls).toEqual(["bun dev"]);
  expect(runCalls).toEqual([]);
  expect(terminalButton?.textContent).toContain("Sent");
});

test("[ADR-0034.D3][ADR-0057.D1] active turn activity updates its elapsed time", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "user_message", payload: { plan_task_id: "t1", text: "Inspect" }, created_at: "2026-11-28T00:00:00Z" },
    { id: 2, session_id: 1, task_id: null, kind: "tool_call", payload: { plan_task_id: "t1", tool: "Read" }, created_at: "2026-11-28T00:00:01Z" },
  ];
  const originalNow = Date.now;
  const originalInterval = window.setInterval;
  const originalClear = window.clearInterval;
  let now = Date.parse("2026-11-28T00:00:06Z");
  let tick = () => {};
  Date.now = () => now;
  window.setInterval = ((callback: TimerHandler) => { tick = callback as () => void; return 1; }) as typeof window.setInterval;
  window.clearInterval = (() => {}) as typeof window.clearInterval;
  try {
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => { root!.render(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
    expect(container.querySelector("[data-activity-summary]")?.textContent).toContain("5s");
    now += 2000;
    await act(async () => tick());
    expect(container.querySelector("[data-activity-summary]")?.textContent).toContain("7s");
  } finally {
    Date.now = originalNow;
    window.setInterval = originalInterval;
    window.clearInterval = originalClear;
  }
});

test("[ADR-0034.D3] raw event kinds are not exposed in quiet activity", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "user_message", payload: { plan_task_id: "t1", text: "Start" }, created_at: "2026-11-28" },
    { id: 2, session_id: 1, task_id: null, kind: "tool_call", payload: { plan_task_id: "t1", tool: "read", target: "src/App.tsx" }, created_at: "2026-11-28" },
    { id: 3, session_id: 1, task_id: null, kind: "agent_thought", payload: { plan_task_id: "t1", text: "Thinking deep" }, created_at: "2026-11-28" },
  ];

  const originalNow = Date.now;
  Date.now = () => Date.parse("2026-11-28");
  try {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <TooltipProvider>
          <Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} />
        </TooltipProvider>
      );
    });

    const text = container.textContent ?? "";
    expect(text).not.toContain("tool_call");
    expect(text).not.toContain("agent_thought");
    expect(text).toContain("Running read... · 0s");
    expect(text).not.toContain("read src/App.tsx");
  } finally {
    Date.now = originalNow;
  }
});

test("[ADR-0031.D2] resolved permissions appear in quiet turn activity with the recorded outcome", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "completed" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "user_message", payload: { plan_task_id: "t1", text: "Start" }, created_at: "2026-11-28" },
    { id: 2, session_id: 1, task_id: null, kind: "permission_request", payload: { plan_task_id: "t1", request_id: "r1", operation: "Write" }, created_at: "2026-11-28" },
    { id: 3, session_id: 1, task_id: null, kind: "permission_resolved", payload: { plan_task_id: "t1", request_id: "r1", decision: "deny" }, created_at: "2026-11-28" },
    { id: 4, session_id: 1, task_id: null, kind: "permission_resolved", payload: { plan_task_id: "t1", request_id: "r2", decision: "cancelled" }, created_at: "2026-11-28" },
    { id: 5, session_id: 1, task_id: null, kind: "permission_resolved", payload: { plan_task_id: "t1", request_id: "r3", decision: "allow_always" }, created_at: "2026-11-28" },
    { id: 6, session_id: 1, task_id: null, kind: "permission_resolved", payload: { plan_task_id: "t1", request_id: "r4", decision: "allow" }, created_at: "2026-11-28" },
  ];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });

  const activity = container.querySelector<HTMLElement>('[data-feature="CHAT2-3"]');
  expect(activity).not.toBeNull();
  expect(activity!.getAttribute("data-state")).toBe("closed");
  await act(async () => { activity!.querySelector<HTMLButtonElement>("button")!.click(); });
  await act(async () => { activity!.querySelector<HTMLButtonElement>("[data-activity-show-all]")!.click(); });
  expect(activity!.textContent).toContain("Permission denied (request r1)");
  expect(activity!.textContent).toContain("Permission cancelled (request r2)");
  expect(activity!.textContent).toContain("Permission always allowed (request r3)");
  expect(activity!.textContent).toContain("Permission allowed (request r4)");
  expect(container.querySelector('[aria-label="Pending permission"]')).toBeNull();
  expect(container.textContent).not.toContain("permission_resolved");
  expect(container.querySelectorAll('[data-feature="CHAT2-3"]')).toHaveLength(1);
});

test("[ADR-0034.D5] in-flight permissions disable all decision buttons", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "permission_request", payload: { plan_task_id: "t1", request_id: "r1", operation: "Write", allow_always: true }, created_at: "2026-11-28" },
  ];

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root!.render(
      <TooltipProvider>
        <Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} permissionsInFlight={new Set(["1:t1:r1"])} />
      </TooltipProvider>
    );
  });

  const buttons = [...container.querySelectorAll<HTMLButtonElement>("#permission-actions button")];
  expect(buttons.length).toBe(3);
  for (const btn of buttons) {
    expect(btn.disabled).toBe(true);
  }
  expect(container.textContent).toContain("Answering…");
});

test("[ADR-0027.D3] proposed permission diffs disclose only supplied content without changing responses", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "permission_request", payload: { plan_task_id: "t1", request_id: "r1", operation: "Write", proposed_diffs_truncated: true, proposed_diffs: [{ path: "file\n.txt", diff: "-old\n+new\n+[REDACTED]\n+\u202evalue\n+\\u202e literal\n+\tindent\n+\u200bhidden\n", line_endings_incomplete: true }, { path: "large\\n.txt", path_escaped: true, diff: "Diff unavailable: size limit exceeded" }] }, created_at: "2026-11-28" },
    { id: 2, session_id: 1, task_id: null, kind: "permission_request", payload: { plan_task_id: "t1", request_id: "r2", operation: "Run" }, created_at: "2026-11-28" },
    { id: 3, session_id: 1, task_id: null, kind: "permission_request", payload: { plan_task_id: "t1", request_id: "r3", operation: "Write", proposed_diffs: [{ path: "large.txt", diff: "Diff unavailable: size limit exceeded" }] }, created_at: "2026-11-28" },
    { id: 4, session_id: 1, task_id: null, kind: "permission_request", payload: { plan_task_id: "t1", request_id: "r4", operation: "Write", target: "file\nforged\u200f", proposed_diffs_unavailable: true }, created_at: "2026-11-28" },
  ];
  const answers: string[] = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} onPermission={(taskId, requestId, decision) => answers.push(`${taskId}:${requestId}:${decision}`)} /></TooltipProvider>));
  const cards = container.querySelectorAll<HTMLElement>('[aria-label="Pending permission"]');
  expect(cards.length).toBe(4);
  expect(cards[0].textContent).toContain("Preview incomplete: some proposed changes were omitted");
  expect(cards[0].textContent).toContain("Preview contains redacted content and cannot be fully reviewed here.");
  expect(cards[0].textContent).toContain("Preview incomplete: line endings or the final newline are not represented exactly.");
  expect(cards[0].textContent).toContain("Special characters in the preview are shown using escapes.");
  const details = cards[0].querySelector("details")!;
  expect(details.open).toBe(false);
  expect(details.querySelector("summary")?.textContent).toBe("View diff");
  await act(async () => { details.querySelector("summary")!.click(); });
  expect(details.querySelectorAll("pre")[1]?.textContent).toContain("Diff unavailable: size limit exceeded");
  expect(details.open).toBe(true);
  expect(details.querySelector("pre")?.textContent).toContain("+new");
  expect(details.querySelector("pre")?.textContent).toContain("+\\u202evalue");
  expect(details.querySelector("pre")?.textContent).toContain("+\\\\u202e literal");
  expect(details.querySelector("pre")?.textContent).toContain("+\\u0009indent");
  expect(details.querySelector("pre")?.textContent).toContain("+\\u200bhidden");
  expect(details.querySelector("strong")?.textContent).toBe("file\\u000a.txt");
  expect(cards[1].querySelector("details")).toBeNull();
  expect(cards[1].textContent).toContain("No proposed diff provided by the agent.");
  expect(cards[3].textContent).toContain("Proposed diff unavailable: the permission request did not include content.");
  expect(cards[3].textContent).toContain("file\\u000aforged\\u200f");
  expect(cards[2].querySelector("details")).toBeNull();
  expect(cards[2].textContent).toContain("Proposed diff unavailable: size limit exceeded.");
  const allow = [...cards[0].querySelectorAll("button")].find((button) => button.textContent === "Allow")!;
  const deny = [...cards[1].querySelectorAll("button")].find((button) => button.textContent === "Deny")!;
  await act(async () => { allow.click(); deny.click(); });
  expect(answers).toEqual(["t1:r1:allow", "t1:r2:deny"]);
});

test("[ADR-0027.D3] execute permission requests preserve newlines and omit diff-unavailable notes", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Run", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "running" as const };
  const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };
  const events: DbEvent[] = [
    { id: 1, session_id: 1, task_id: null, kind: "permission_request", payload: { plan_task_id: "t1", request_id: "r5", tool_kind: "execute", operation: "git push && gh pr create --body \"## Summary\n- \\'ToolActivity\\'\"\u202e" }, created_at: "2026-11-28" },
  ];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(<TooltipProvider><Chat session={session} plan={plan} events={events} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>));
  const card = container.querySelector<HTMLElement>('[aria-label="Pending permission"]')!;
  expect(card.textContent).toContain("git push && gh pr create --body \"## Summary\n- \\'ToolActivity\\'\"\\u202e");
  expect(card.textContent).not.toContain("\\u000a");
  expect(card.textContent).not.toContain("\\\\'");
  expect(card.textContent).not.toContain("Proposed diff unavailable");
  expect(card.textContent).not.toContain("No proposed diff provided by the agent.");
});

async function renderActivityToggle(handlers: { get: () => unknown; set: (args: unknown) => unknown }) {
  const calls: Array<{ cmd: string; args: unknown }> = [];
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke: async (cmd: string, args: unknown) => {
    calls.push({ cmd, args });
    if (cmd === "settings_get") return handlers.get();
    if (cmd === "settings_set") return handlers.set(args);
    return null;
  } } });
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => { root!.render(<TooltipProvider><Chat session={session} plan={null} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
  const open = async () => act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="More options"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  const box = () => [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')].find((item) => item.textContent?.includes("Show tool activity"))!;
  await open();
  return { calls, box, open };
}

test("[ADR-0040.D2] Show tool activity reads and writes only chat.show_activity", async () => {
  const view = await renderActivityToggle({ get: () => true, set: () => null });
  try {
    expect(view.calls.filter((call) => call.cmd === "settings_get").map((call) => call.args)).toEqual([{ key: "chat.show_activity" }, { key: "chat.auto_compact" }]);
    expect(view.box().getAttribute("aria-checked")).toBe("true");
    await act(async () => { view.box().click(); });
    expect(view.calls.filter((call) => call.cmd === "settings_set").map((call) => call.args)).toEqual([{ key: "chat.show_activity", value: false }]);
    await view.open();
    expect(view.box().getAttribute("aria-checked")).toBe("false");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  } finally { Reflect.deleteProperty(window, "__TAURI_INTERNALS__"); }
});

test("[ADR-0040.D2] Show tool activity shows save and load failures and rolls back", async () => {
  const failing = await renderActivityToggle({ get: () => { throw new Error("store offline"); }, set: () => { throw new Error("disk full"); } });
  try {
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Show activity unavailable: Error: store offline");
    await act(async () => { failing.box().click(); });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not save Show activity: Error: disk full");
    await failing.open();
    expect(failing.box().getAttribute("aria-checked")).toBe("false");
  } finally { Reflect.deleteProperty(window, "__TAURI_INTERNALS__"); }
});

const openMore = () => act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="More options"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
const handoffItem = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.includes("Hand off"));

test("[ADR-0012.D6] single-task chat offers Hand off in the composer menu for review and completed only", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  for (const status of ["review" as const, "completed" as const]) {
    const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status };
    const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };

    await act(async () => {
      root!.render(
        <TooltipProvider>
          <Chat session={session} plan={plan} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} />
        </TooltipProvider>
      );
    });

    expect(container.querySelector('#chat [data-feature="WT-11"]')).toBeNull();
    await openMore();
    expect(handoffItem()?.textContent).toBe("Hand off...");
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  }

  for (const status of ["running" as const, "queued" as const]) {
    const task = { id: "t1", title: "Work", team: "", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status };
    const plan = { session_id: 1, revision: 1, phase: "Build" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };

    await act(async () => {
      root!.render(
        <TooltipProvider>
          <Chat session={session} plan={plan} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} />
        </TooltipProvider>
      );
    });

    await openMore();
    expect(handoffItem()).toBeUndefined();
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  }
});

test("[ADR-0012.D6] the composer menu Hand off item opens the modal", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  const task = { id: "t1", title: "Single task", team: "Core", harness: "omp", worktree: false, files: [], dependencies: [], estimated_tokens: null, status: "review" as const };
  const plan = { session_id: 1, revision: 1, phase: "Review" as const, approved: true, estimated_tokens: null, tasks_started: true, tasks: [task] };

  const handleSubmitHandoff = async (_taskId: string) => {};

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root!.render(
      <TooltipProvider>
        <Chat
          session={session}
          plan={plan}
          events={[]}
          busy={false}
          onApprove={() => {}}
          onOpenAgent={() => {}}
          onToggleWorktree={() => {}}
          onCreateSession={() => {}}
          prompt=""
          onPromptChange={() => {}}
          error={null}
          loading={false}
          onSubmitHandoff={handleSubmitHandoff}
        />
      </TooltipProvider>
    );
  });

  expect(container.querySelector('[role="dialog"]')).toBeNull();
  await openMore();
  expect(handoffItem()).toBeDefined();
  await act(async () => { handoffItem()!.click(); });

  const dialog = container.querySelector('[role="dialog"]');
  expect(dialog).not.toBeNull();
  expect(dialog?.textContent).toContain("Hand off completed task");
  expect(dialog?.textContent).toContain("Single task");
});
