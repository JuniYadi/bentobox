import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root, createRoot as CreateRootType } from "react-dom/client";
import type AppType from "./App";
import { promptElement, setPrompt } from "./test-utils/prompt";

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const project = { id: 1, name: "Project", rootPath: "/repo", isGit: true, createdAt: "2026-01-01" };
const sessions = [1, 2, 3].map((id) => ({ id, title: `Session ${id}`, workspacePath: "/repo", optInWorktree: true, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] }));
const summaries = sessions.map(({ id, title }) => ({ id, title, phase: "Build", lastActivityAt: "2026-01-01", state: "active", taskStatuses: [] }));
const createdSessions: typeof sessions = [];
const createdSummaries: typeof summaries = [];
let calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
const callbacks = new Map<number, (event: unknown) => void>();
let callbackId = 0;
Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
  transformCallback: (callback: (event: unknown) => void) => { const id = ++callbackId; callbacks.set(id, callback); return id; },
  invoke: async (command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    switch (command) {
      case "plugin:event|listen": return args!.handler;
      case "project_tree": return [{ project, sessions: [...summaries, ...createdSummaries] }];
      case "project_unassigned_sessions": case "teams_list": case "favorites_list": case "harness_settings_list": case "list_detected_harnesses": case "worktree_adoption_candidates": case "list_session_worktrees": return [];
      case "session_list": return [...sessions, ...createdSessions];
      case "session_create": {
        const id = 4 + createdSessions.length;
        const created = { id, title: String(args?.title ?? "New session"), workspacePath: "/repo", optInWorktree: true, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
        createdSessions.push(created);
        createdSummaries.push({ id, title: created.title, phase: "Build", lastActivityAt: "2026-01-01", state: "active", taskStatuses: [] });
        return created;
      }
      case "session_get_plan": return null;
      case "db_events": return [];
      case "read_file_editable": return { content: "const a = 1;\n", modifiedMs: 1, binary: false, tooLarge: false };
      case "read_file_head": return "const a = 0;\n";
      case "write_file": return 2;
      case "get_repo_branch": return "main";
      case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
      case "gh_workspace_status": return ["main", false];
      default: return null;
    }
  },
} });
let root: Root | undefined;
let container: HTMLDivElement;
let App: typeof AppType;
let createRoot: typeof CreateRootType;
beforeAll(async () => { ({ createRoot } = await import("react-dom/client")); ({ default: App } = await import("./App")); });
beforeEach(() => { localStorage.clear(); });
afterEach(async () => { if (root) await act(async () => root?.unmount()); root = undefined; container?.remove(); localStorage.clear(); callbacks.clear(); calls = []; createdSessions.length = 0; createdSummaries.length = 0; });
afterAll(async () => { await GlobalRegistrator.unregister(); });
async function mount() { container = document.createElement("div"); document.body.append(container); root = createRoot(container); await act(async () => root!.render(<App />)); await settle(); }
async function settle() { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); }); }
async function click(element: Element | null) { expect(element).not.toBeNull(); await act(async () => (element as HTMLElement).click()); await settle(); }
const sidebarSession = (id: number) => container.querySelector<HTMLButtonElement>(`button[title="Session ${id}"]`);
const tabs = () => [...container.querySelectorAll('[data-region="center-tabs"] [role="tab"]')].map((tab) => ({ title: tab.textContent, selected: tab.getAttribute("aria-selected") === "true" }));
const tab = (title: string) => [...container.querySelectorAll('[data-region="center-tabs"] [role="tab"]')].find((item) => item.textContent === title) ?? null;
const topBarTitle = () => container.querySelector("#worktree-button");
async function openSession(id: number) { if (!sidebarSession(id)) await click(container.querySelector('button[aria-label="Expand Project"]')); await click(sidebarSession(id)); }
async function openDiff(path: string) { await act(async () => { window.dispatchEvent(new CustomEvent("bentobox-open-diff", { detail: path })); }); await settle(); }

test("[ADR-0076.D1] each opened session becomes a tab and clicking a tab switches the chat", async () => {
  await mount();
  await openSession(1);
  await openSession(2);
  expect(tabs()).toEqual([{ title: "Session 1", selected: false }, { title: "Session 2", selected: true }]);
  await click(tab("Session 1"));
  expect(tabs().map((item) => item.selected)).toEqual([true, false]);
  expect(sidebarSession(1)?.parentElement?.className).toContain("bg-sidebar-accent");
});

test("[ADR-0076.D1] closing the active tab activates its neighbour, and closing the last one empties the chat", async () => {
  await mount();
  await openSession(1); await openSession(2); await openSession(3);
  await click(tab("Session 2"));
  await click(container.querySelector('button[aria-label="Close Session 2"]'));
  expect(tabs()).toEqual([{ title: "Session 1", selected: false }, { title: "Session 3", selected: true }]);
  // Closing a tab does not delete the session.
  expect(sidebarSession(2)).not.toBeNull();
  expect(calls.some((call) => call.command === "session_delete")).toBe(false);
  await click(container.querySelector('button[aria-label="Close Session 3"]'));
  await click(container.querySelector('button[aria-label="Close Session 1"]'));
  expect(tabs()).toEqual([]);
  // The strip stays so a new session can still be started from it.
  expect(container.querySelector('[data-region="center-tabs"] button[aria-label="New session"]')).not.toBeNull();
});

test("[ADR-0076.D5] open tabs are restored after a restart", async () => {
  await mount();
  await openSession(1); await openSession(3);
  await act(async () => root!.unmount()); root = undefined; container.remove();
  await mount();
  expect(tabs()).toEqual([{ title: "Session 1", selected: true }, { title: "Session 3", selected: false }]);
});

test("[ADR-0076.D1] a tab for a session that no longer exists is dropped", async () => {
  localStorage.setItem("bentobox:center:tabs", JSON.stringify({ tabs: [{ type: "session", sessionId: 1 }, { type: "session", sessionId: 99 }] }));
  await mount();
  expect(tabs().map((item) => item.title)).toEqual(["Session 1"]);
});

test("[ADR-0076.D2] a file opens as a center tab, replaces the chat while active, and the chat comes back with its tab", async () => {
  await mount();
  await openSession(1);
  await openDiff("src/a.ts");
  expect(tabs()).toEqual([{ title: "Session 1", selected: false }, { title: "a.ts", selected: true }]);
  expect(container.querySelector('section[aria-label="File src/a.ts"]')).not.toBeNull();
  expect(calls.find((call) => call.command === "read_file_editable")?.args).toEqual({ root: "/repo", relPath: "src/a.ts" });
  expect(container.querySelector("#worktree-button")?.closest(".hidden")).not.toBeNull();
  await click(tab("Session 1"));
  expect(tabs().map((item) => item.selected)).toEqual([true, false]);
  expect(container.querySelector('section[aria-label="File src/a.ts"]')?.closest("[hidden]")).not.toBeNull();
  expect(topBarTitle()?.closest(".hidden")).toBeNull();
});

test("[ADR-0076.D2] a file path outside the project is not opened", async () => {
  await mount();
  await openSession(1);
  await openDiff("../secret.txt");
  await openDiff("/etc/passwd");
  expect(tabs()).toEqual([{ title: "Session 1", selected: true }]);
});

test("[ADR-0076.D4] an agent's changed file opens straight in diff view", async () => {
  await mount();
  await openSession(1);
  await openDiff("/repo/src/a.ts");
  expect(container.querySelector(".cm-mergeView")).not.toBeNull();
  expect(calls.some((call) => call.command === "read_file_head" && call.args?.relPath === "src/a.ts")).toBe(true);
});

test("[ADR-0076.D3] closing a file with unsaved edits asks first and keeps the tab when declined", async () => {
  await mount();
  await openSession(1);
  await openDiff("src/a.ts");
  const { EditorView } = await import("@codemirror/view");
  const edit = async () => { await click([...container.querySelectorAll("button")].find((item) => item.textContent === "Edit") ?? null); const view = EditorView.findFromDOM(container.querySelector<HTMLElement>('section[aria-label^="File "] .cm-editor')!)!; await act(async () => view.dispatch({ changes: { from: 0, insert: "x" } })); };
  await edit();
  const unsavedTab = container.querySelector('[data-region="center-tabs"] [data-unsaved="true"]');
  expect(unsavedTab).not.toBeNull();
  expect(unsavedTab?.className).toContain("bg-warning");
  expect(unsavedTab?.getAttribute("title")).toBe("Unsaved changes. Press Cmd/Ctrl+S to save.");
  expect(unsavedTab?.querySelector('[role="tab"]')?.getAttribute("title")).toContain("Unsaved changes");
  expect(unsavedTab?.textContent).toContain("Unsaved changes");
  const asked: string[] = [];
  const original = window.confirm;
  window.confirm = (message?: string) => { asked.push(String(message)); return false; };
  await click(container.querySelector('button[aria-label="Close a.ts"]'));
  expect(asked).toEqual(["Discard unsaved changes to src/a.ts?"]);
  expect(tab("a.ts")).not.toBeNull();
  window.confirm = () => true;
  await click(container.querySelector('button[aria-label="Close a.ts"]'));
  window.confirm = original;
  expect(tab("a.ts")).toBeNull();
  expect(tabs()).toEqual([{ title: "Session 1", selected: true }]);
});

test("[ADR-0076.D1] Cmd/Ctrl+number selects a tab", async () => {
  await mount();
  await openSession(1); await openSession(2);
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "Digit1", key: "1", metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true })); });
  expect(tabs().map((item) => item.selected)).toEqual([true, false]);
});

test("[ADR-0076.D6] New session lives in the tab strip, not under each project in the sidebar", async () => {
  await mount();
  await openSession(1);
  const sidebar = container.querySelector('[data-region="left"]')!;
  expect([...sidebar.querySelectorAll("button")].some((item) => item.textContent?.includes("New session") && item.title !== "New session")).toBe(false);
  const plus = container.querySelector<HTMLButtonElement>('[data-region="center-tabs"] button[aria-label="New session"]');
  expect(plus).not.toBeNull();
  await click(plus);
  expect(calls.some((call) => call.command === "session_create")).toBe(false);
  const projectChoice = [...container.querySelectorAll('[data-region="center-tabs"] [role="menuitem"]')].find((item) => item.textContent === "Project");
  expect(projectChoice).toBeDefined();
  await click(projectChoice!);
  expect(container.querySelector('[data-feature="PROMPT-EDITOR"]')).not.toBeNull();
  expect(calls.some((call) => call.command === "session_create")).toBe(false);
  // The draft is visible as the selected tab, and no real session tab is selected.
  expect(tabs()).toEqual([{ title: "Session 1", selected: false }, { title: "New session", selected: true }]);
  expect(container.querySelector('[data-draft-tab="true"] [role="tab"]')?.getAttribute("title")).toBe("New session in Project");
  await click(container.querySelector('button[aria-label="Discard new session"]'));
  expect(container.querySelector('[data-draft-tab="true"]')).toBeNull();
  expect(tabs()).toEqual([{ title: "Session 1", selected: true }]);
});

test("[ADR-0076.D8] materializing a draft after a file tab does not hide the chat wrapper or blur the prompt editor", async () => {
  await mount();
  await openSession(1);
  await openDiff("src/a.ts");
  expect(tabs()).toEqual([{ title: "Session 1", selected: false }, { title: "a.ts", selected: true }]);

  await click(container.querySelector<HTMLButtonElement>('[data-region="center-tabs"] button[aria-label="New session"]'));
  const projectChoice = [...container.querySelectorAll('[data-region="center-tabs"] [role="menuitem"]')].find((item) => item.textContent === "Project");
  await click(projectChoice!);

  const editor = promptElement(container) as HTMLElement;
  editor.focus();
  expect(document.activeElement).toBe(editor);

  const chatWrapper = editor.closest("div.contents, div.hidden") as HTMLElement;
  expect(chatWrapper).not.toBeNull();
  let hidDuringTransition = false;
  const observer = new MutationObserver(() => {
    if (chatWrapper.classList.contains("hidden")) hidDuringTransition = true;
  });
  observer.observe(chatWrapper, { attributes: true, attributeFilter: ["class"] });

  await act(async () => { setPrompt(container, "a"); });
  await settle();
  observer.disconnect();

  expect(hidDuringTransition).toBe(false);
  expect(chatWrapper.classList.contains("hidden")).toBe(false);
  expect(document.activeElement).toBe(editor);
  expect(tabs()).toEqual([
    { title: "Session 1", selected: false },
    { title: "a.ts", selected: false },
    { title: "New session", selected: true },
  ]);
});

test("[ADR-0076.D8] materializing a draft restores prompt editor focus if lost during transition", async () => {
  await mount();
  await openSession(1);

  await click(container.querySelector<HTMLButtonElement>('[data-region="center-tabs"] button[aria-label="New session"]'));
  const projectChoice = [...container.querySelectorAll('[data-region="center-tabs"] [role="menuitem"]')].find((item) => item.textContent === "Project");
  await click(projectChoice!);

  const editor = promptElement(container) as HTMLElement;
  editor.focus();
  expect(document.activeElement).toBe(editor);

  await act(async () => {
    setPrompt(container, "a");
    editor.blur();
  });
  await settle();

  expect(document.activeElement).toBe(editor);
});
