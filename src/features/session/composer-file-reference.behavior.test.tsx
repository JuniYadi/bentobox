import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act, useState } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type { Chat as ChatType } from "./ChatView";
import type { TooltipProvider as TooltipProviderType } from "../../components/ui/tooltip";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
const actualCore = await import("@tauri-apps/api/core");
mock.module("@tauri-apps/api/core", () => ({
  ...actualCore,
  invoke: async (command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "search_files") return ["src/main.ts", "docs/main.md"];
    return undefined;
  },
}));
let createRoot: typeof CreateRootType;
let Chat: typeof ChatType;
let TooltipProvider: typeof TooltipProviderType;
let setPrompt: (root: ParentNode, value: string) => void;
let root: Root;
let container: HTMLDivElement;
beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ Chat } = await import("./ChatView"));
  ({ TooltipProvider } = await import("../../components/ui/tooltip"));
  ({ setPrompt } = await import("../../test-utils/prompt"));
});
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); });
afterAll(async () => { await GlobalRegistrator.unregister(); });

const session = { id: 1, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
let latest = "";
function Harness({ initial }: { initial: string }) {
  const [prompt, setValue] = useState(initial);
  latest = prompt;
  return <TooltipProvider><Chat projectPath="/repo" session={session} plan={null} events={[]} busy={false} onApprove={() => {}} onOpenAgent={() => {}} onToggleWorktree={() => {}} onCreateSession={() => {}} prompt={prompt} onPromptChange={setValue} error={null} loading={false} /></TooltipProvider>;
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 150)); });

test("[ADR-0067.D3] typing @ suggests files and choosing one inserts @path with no route chip", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<Harness initial="" />));
  await act(async () => setPrompt(container, "look at @ma"));
  await settle();
  expect(calls.some((c) => c.command === "search_files" && c.args?.root === "/repo" && c.args?.query === "ma")).toBe(true);
  const option = [...container.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes("@src/main.ts"))!;
  expect(option).toBeTruthy();
  await act(async () => option.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(latest).toBe("look at @src/main.ts ");
  expect(container.querySelector("[data-route-chip]")).toBeNull();
});

test("[ADR-0067.D3] an @path already in the prompt is not treated as an unknown harness", async () => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<Harness initial="check @src/main.ts" />));
  expect(container.querySelector("[data-route-chip]")).toBeNull();
  expect(container.textContent).not.toContain("Unknown harness");
});
