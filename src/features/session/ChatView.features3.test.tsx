import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | undefined;
let container: HTMLDivElement;
let createRoot: typeof CreateRootType;
let Chat: typeof import("./ChatView").Chat;
let StatusBar: typeof import("../../components/layout/StatusBar").StatusBar;
let TooltipProvider: typeof import("../../components/ui/tooltip").TooltipProvider;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ TooltipProvider } = await import("../../components/ui/tooltip"));
  ({ Chat } = await import("./ChatView"));
  ({ StatusBar } = await import("../../components/layout/StatusBar"));
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

test("[ADR-0040.D2] nonGit disables worktree in the overflow and keeps shortcuts hint", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/folder", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root!.render(
      <TooltipProvider>
        <Chat session={session} plan={null} nonGit busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} />
      </TooltipProvider>
    );
  });

  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="More options"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const item = [...document.querySelectorAll('[role="menuitemcheckbox"]')].find((element) => element.textContent?.includes("Run in worktree"));
  expect(item?.getAttribute("aria-disabled")).toBe("true");
  expect(document.body.textContent).toContain("Unavailable: this project is not a Git repository.");
  expect(container.textContent).toContain("Enter to send · Shift+Enter newline");
});

test("[ADR-0034.D1] the composer shortcut hint shows the platform modifier", async () => {
  const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  try {
    for (const [platform, hint] of [["MacIntel", "⌘/ shortcuts"], ["iPhone", "⌘/ shortcuts"], ["Win32", "Ctrl+/ shortcuts"], ["Linux x86_64", "Ctrl+/ shortcuts"]]) {
      Object.defineProperty(navigator, "platform", { configurable: true, value: platform });
      await act(async () => { root!.render(<TooltipProvider><Chat session={session} plan={null} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt="" onPromptChange={() => {}} error={null} loading={false} /></TooltipProvider>); });
      expect(container.textContent).toContain(`Shift+Enter newline · ${hint}`);
      expect(container.textContent).not.toContain(hint.startsWith("⌘") ? "Ctrl+/" : "⌘/");
    }
  } finally { Reflect.deleteProperty(navigator, "platform"); }
});

test("[ADR-0063.D1] status bar exposes usage popover with currency grouping", async () => {
  const fakeUsage = {
    session_id: 1,
    total: { input_tokens: 9240, output_tokens: 3160, costs: { USD: 0.08, EUR: 0.07 } },
    tasks: {},
    tasks_by_plan_id: { "plan-1": { input_tokens: 9240, output_tokens: 3160, costs: { USD: 0.08 } } },
    skipped_events: 0,
    reported_events: 1,
  };

  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {
      invoke: async (cmd: string) => {
        if (cmd === "get_session_usage") return fakeUsage;
        if (cmd === "list_detected_harnesses") return [];
        if (cmd === "check_github_status") return { authenticated: false };
        return null;
      },
    },
  });

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root!.render(
      <TooltipProvider>
        <StatusBar selectedSessionId={1} />
      </TooltipProvider>
    );
  });

  expect(container.textContent).toContain("12,400 tokens");
  expect(container.textContent).toContain("USD 0.08");
  expect(container.textContent).toContain("Session");
  expect(container.textContent).not.toContain("Per-Task Breakdown");
  expect(container.textContent).not.toContain("plan-1");
});

test("[ADR-0063.D1] unreported tokens show Unavailable and sub-cent costs never render as 0.00", async () => {
  const fakeUsage = {
    session_id: 1,
    total: { input_tokens: 0, output_tokens: 0, tokens_reported: false, costs: { USD: 0.004 } },
    tasks: {},
    tasks_by_plan_id: { "plan-1": { input_tokens: 0, output_tokens: 0, tokens_reported: false, costs: { USD: 0.004 } } },
    skipped_events: 0,
    reported_events: 1,
  };

  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {
      invoke: async (cmd: string) => {
        if (cmd === "get_session_usage") return fakeUsage;
        if (cmd === "list_detected_harnesses") return [];
        return null;
      },
    },
  });

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root!.render(<TooltipProvider><StatusBar selectedSessionId={1} /></TooltipProvider>); });

  const text = container.textContent ?? "";
  expect(text).toContain("Tokens unavailable");
  expect(text).toContain("Unavailable");
  expect(text).not.toContain("0 tokens");
  expect(text).toContain("USD <0.01");
  expect(text).not.toContain("0.00");
});
