import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, test } from "bun:test";
import { act } from "react";
import { promptElement, setPrompt } from "../../test-utils/prompt";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0037.D4] modifier shortcuts work from editable controls, respect modals, display platform labels, and close with Escape", async () => {
  const originalPlatform = Object.getOwnPropertyDescriptor(navigator, "platform");
  Object.defineProperty(navigator, "platform", { configurable: true, value: "Linux x86_64" });
  const project = { id: 1, name: "Repo", rootPath: "/repo", isGit: true, createdAt: "2026-01-01" };
  const session = { id: 7, title: "Session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  let created = 0;
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    transformCallback: () => 1,
    invoke: async (command: string, args?: { key?: string }) => {
      switch (command) {
        case "settings_get": return args?.key === "keyboard.bindings" ? JSON.stringify({ search: "Ctrl+Shift+KeyF" }) : null;
        case "project_tree": return [{ project, sessions: [{ id: 7, title: "Session", phase: null, lastActivityAt: "", state: "active", taskStatuses: [] }] }];
        case "session_list": return [session];
        case "project_settings_get": return { worktree: false, model: null, effort: null, team: null, harness: null };
        case "session_create": created += 1; return { ...session, id: 8 };
        case "project_unassigned_sessions": case "teams_list": case "db_events": case "list_detected_harnesses": return [];
        case "plugin:event|listen": return 1;
        case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
        default: return null;
      }
    },
  } });
  window.localStorage.clear();
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { default: App } = await import("../../App");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<App />));
  const sidebar = container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
  sidebar.style.setProperty("--sidebar-width", "16rem");
  sidebar.style.setProperty("--sidebar-width-icon", "3rem");
  expect(container.textContent).toContain("Search sessions Ctrl+Shift+F");
  await act(async () => window.dispatchEvent(new CustomEvent("bentobox-shortcuts", { detail: {} })));
  const prompt = promptElement(container)!;
  await act(async () => prompt.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyB", key: "b", metaKey: true, ctrlKey: true, bubbles: true })));
  expect(window.localStorage.getItem("bentobox.leftCollapsed")).toBe("true");
  expect(container.querySelector('button[aria-label="Expand sidebar Ctrl+B"]')).not.toBeNull();
  await act(async () => prompt.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyB", key: "b", ctrlKey: true, bubbles: true })));
  expect(container.querySelector('button[aria-label="Collapse sidebar Ctrl+B"]')).not.toBeNull();
  await act(async () => prompt.dispatchEvent(new KeyboardEvent("keydown", { code: "Slash", key: "/", ctrlKey: true, bubbles: true })));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Keyboard shortcuts");
  await act(async () => prompt.dispatchEvent(new KeyboardEvent("keydown", { code: "Slash", key: "/", ctrlKey: true, bubbles: true })));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "Slash", key: "/", metaKey: true, ctrlKey: true, bubbles: true })));
  expect(document.body.textContent).toContain("Keyboard shortcuts");
  expect(document.body.textContent).toContain("Ctrl+Alt+B");
  await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyB", key: "b", ctrlKey: true, bubbles: true })));
  expect(container.querySelector('button[aria-label="Collapse sidebar Ctrl+B"]')).not.toBeNull();
  await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "Slash", key: "/", ctrlKey: true, bubbles: true })));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "Slash", key: "/", ctrlKey: true, bubbles: true })));
  await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true })));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => prompt.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyK", key: "k", ctrlKey: true, bubbles: true })));
  expect(document.querySelector('input[aria-label="Search BentoBox"]')).not.toBeNull();
  await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true })));
  await act(async () => prompt.dispatchEvent(new KeyboardEvent("keydown", { code: "Comma", key: ",", ctrlKey: true, bubbles: true })));
  // ADR-0030.D1 / TEAMS-2: Settings opens on the persisted section, and Teams when none was saved.
  expect(window.location.hash).toBe("#teams");
  const input = document.createElement("input"); container.append(input);
  const initialRight = window.localStorage.getItem("bentobox.rightCollapsed");
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyB", key: "b", ctrlKey: true, altKey: true, bubbles: true })));
  const toggledRight = window.localStorage.getItem("bentobox.rightCollapsed");
  expect(toggledRight).not.toBe(initialRight);
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyB", key: "b", ctrlKey: true, altKey: true, bubbles: true })));
  expect(window.localStorage.getItem("bentobox.rightCollapsed")).not.toBe(toggledRight);
  input.remove();
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Close settings"]')!.click());
  await act(async () => promptElement(container)!.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyN", key: "n", ctrlKey: true, bubbles: true })));
  expect(document.querySelector('input[placeholder="Select project for new session…"]')).not.toBeNull();
  const projectBtn = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.includes("Repo"))!;
  await act(async () => { projectBtn.click(); });
  expect(created).toBe(0);
  await act(async () => { setPrompt(container, "a"); });
  expect(created).toBe(1);
  await act(async () => window.dispatchEvent(new CustomEvent("bentobox-shortcuts", { detail: { left: "Ctrl+Shift+KeyJ", right: "Alt+KeyR", search: "Ctrl+KeyF", settings: "Ctrl+Period", shortcuts: "Ctrl+Shift+Slash" } })));
  expect(container.querySelector('button[aria-label="Collapse sidebar Ctrl+Shift+J"]')).not.toBeNull();
  expect(container.querySelector('button[aria-label="Toggle right panel Alt+R"]')).not.toBeNull();
  expect(container.textContent).toContain("Search sessions Ctrl+F");
  const settings = container.querySelector<HTMLButtonElement>('button[aria-label="Settings"]')!;
  await act(async () => settings.focus());
  expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Ctrl+.");
  expect(container.textContent).toContain("Ctrl+Shift+/ shortcuts");
  await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "Slash", key: "?", ctrlKey: true, shiftKey: true, bubbles: true })));
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain("Ctrl+Shift+J");
  expect(dialog.textContent).toContain("Alt+R");
  expect(dialog.textContent).toContain("Ctrl+Shift+/");
  await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true })));
  await act(async () => window.dispatchEvent(new CustomEvent("bentobox-shortcuts", { detail: {} })));
  Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
  await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "Slash", key: "/", metaKey: true, bubbles: true })));
  expect(document.body.textContent).toContain("⌥⌘B");
  await act(async () => root.unmount());
  container.remove();
  if (originalPlatform) Object.defineProperty(navigator, "platform", originalPlatform); else Reflect.deleteProperty(navigator, "platform");
});
