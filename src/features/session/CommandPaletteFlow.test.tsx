import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, test } from "bun:test";
import { act } from "react";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0037.D5] the global search shortcut opens a session selected from results", async () => {
  const project = { id: 1, name: "Repo", rootPath: "/repo", isGit: true, createdAt: "" };
  const sessions = [1, 2].map((id) => ({ id, title: `Session ${id}`, workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] }));
  const summaries = sessions.map((session) => ({ id: session.id, title: session.title, phase: null, lastActivityAt: "", state: "active", taskStatuses: [] }));
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    transformCallback: () => 1,
    invoke: async (command: string) => {
      switch (command) {
        case "project_tree": return [{ project, sessions: summaries }];
        case "session_list": return sessions;
        case "session_search": return [{ kind: "session", sessionId: 2, projectId: 1, text: "Session 2", projectName: "Repo" }];
        case "project_unassigned_sessions": case "teams_list": case "db_events": case "list_detected_harnesses": return [];
        case "plugin:event|listen": return 1;
        case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
        default: return null;
      }
    },
  } });
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { default: App } = await import("../../App");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<App />));
  expect(container.querySelector('button[title="Session 1"]')?.getAttribute("data-active")).toBe("true");
  await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyK", key: "k", metaKey: true, ctrlKey: true, bubbles: true })));
  const delay = Promise.withResolvers<void>(); setTimeout(delay.resolve, 120);
  await act(async () => { await delay.promise; });
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Search BentoBox"]')!;
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(container.querySelector('button[title="Session 2"]')?.getAttribute("data-active")).toBe("true");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => root.unmount());
  container.remove();
});
