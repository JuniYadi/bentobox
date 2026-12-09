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
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

test("[ADR-0066.D3] nonGit hides the worktree switch and keeps shortcuts hint", async () => {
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

  expect(container.querySelector('[data-feature="CHAT-WORKTREE"]')).toBeNull();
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
