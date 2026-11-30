import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, test } from "bun:test";
import { act } from "react";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0027.D2] collapsed rail shows project status and keeps navigation and selected session available", async () => {
  const project = { id: 1, name: "Repo", rootPath: "/repo", isGit: true, createdAt: "2026-01-01" };
  const other = { ...project, id: 2, name: "Quiet" };
  const session = { id: 7, title: "Selected session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    transformCallback: () => 1,
    invoke: async (command: string) => {
      switch (command) {
        case "project_tree": return [{ project, sessions: [{ id: 7, title: "Selected session", phase: null, lastActivityAt: "", state: "active", taskStatuses: ["running"] }] }, { project: other, sessions: [] }];
        case "session_list": return [session];
        case "project_settings_get": return { worktree: false, model: null, effort: null, team: null, harness: null };
        case "project_unassigned_sessions": case "teams_list": case "db_events": case "list_detected_harnesses": return [];
        case "plugin:event|listen": return 1;
        case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
        default: return null;
      }
    },
  } });
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  // React DOM and Radix must load only after the browser test globals are registered.
  const { createRoot } = await import("react-dom/client");
  const { default: App } = await import("../../App");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<App />));
  await act(async () => container.querySelector<HTMLButtonElement>('button[title="Selected session"]')!.click());
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label^="Collapse sidebar"]')!.click());
  const rail = container.querySelector<HTMLElement>('[data-region="left"]')!;
  expect(rail.style.getPropertyValue("--sidebar-width")).toBe("3.25rem");
  const active = rail.querySelector<HTMLButtonElement>('button[aria-label="Open project Repo, running"]')!;
  expect(active.getAttribute("aria-current")).toBe("true");
  expect(active.textContent).toBe("R");
  expect(active.querySelector(".rounded-full")).not.toBeNull();
  expect(rail.querySelector('button[aria-label="Open project Quiet"] .rounded-full')).toBeNull();
  await act(async () => rail.querySelector<HTMLButtonElement>('button[aria-label="Manage teams"]')!.click());
  expect(container.querySelector('section[aria-label="Teams"]')).not.toBeNull();
  await act(async () => rail.querySelector<HTMLButtonElement>('button[aria-label="Settings"]')!.click());
  expect(window.location.hash).toBe("#harnesses");
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Close settings"]')!.click());
  await act(async () => rail.querySelector<HTMLButtonElement>('button[aria-label="Search sessions"]')!.click());
  expect(document.querySelector('input[aria-label="Search BentoBox"]')).not.toBeNull();
  await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await act(async () => active.click());
  expect(window.localStorage.getItem("bentobox.leftCollapsed")).toBe("false");
  expect(container.querySelector<HTMLButtonElement>('button[title="Selected session"]')?.getAttribute("data-active")).toBe("true");
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0027.D2] rail handles empty projects and ignores archived session status", async () => {
  // React DOM and Radix must load only after the browser test globals are registered.
  const { createRoot } = await import("react-dom/client");
  const { CollapsedSidebarRail } = await import("./Shell");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const actions: string[] = [];
  const props = { projects: [], sessionsByProject: {}, unassignedSessions: [], activeSessionId: null, onOpenProject: () => {}, onSelectSession: () => {}, onSearch: () => actions.push("search"), onTeams: () => actions.push("teams"), onSettings: () => actions.push("settings") };
  await act(async () => root.render(<CollapsedSidebarRail {...props} />));
  expect(container.querySelectorAll("button")).toHaveLength(3);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Manage teams"]')!.click());
  expect(actions).toEqual(["teams"]);
  const project = { id: 1, name: "Repo", rootPath: "/repo", isGit: true, createdAt: "" };
  const session = { id: 1, title: "Archived", phase: null, lastActivityAt: "", state: "active" as const, taskStatuses: ["failed"], archived: true };
  await act(async () => root.render(<CollapsedSidebarRail {...props} projects={[project]} sessionsByProject={{ 1: [session] }} />));
  expect(container.querySelector('button[aria-label="Open project Repo"] .rounded-full')).toBeNull();
  await act(async () => root.unmount());
  container.remove();
});
test("[ADR-0027.D2] collapsed rail renders unassigned sessions with status indicator and selected state", async () => {
  // React DOM and Radix must load only after browser test globals are registered.
  const { createRoot } = await import("react-dom/client");
  const { CollapsedSidebarRail } = await import("./Shell");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const selected: number[] = [];
  const unassigned = [
    { id: 10, title: "Failed bugfix", phase: null, lastActivityAt: "", state: "active" as const, taskStatuses: ["failed"] },
    { id: 11, title: "Needs review", phase: "Review", lastActivityAt: "", state: "active" as const, taskStatuses: [] },
    { id: 12, title: "Done task", phase: "Closed", lastActivityAt: "", state: "closed" as const, taskStatuses: [] },
    { id: 13, title: "Archived item", phase: null, lastActivityAt: "", state: "active" as const, taskStatuses: ["failed"], archived: true },
  ];
  const props = {
    projects: [],
    sessionsByProject: {},
    unassignedSessions: unassigned,
    activeSessionId: 10,
    onOpenProject: () => {},
    onSelectSession: (id: number) => selected.push(id),
    onSearch: () => {},
    onTeams: () => {},
    onSettings: () => {},
  };
  await act(async () => root.render(<CollapsedSidebarRail {...props} />));
  const failedBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Open unassigned session Failed bugfix, failed"]')!;
  expect(failedBtn).not.toBeNull();
  expect(failedBtn.getAttribute("aria-current")).toBe("true");
  expect(failedBtn.querySelector(".bg-danger")).not.toBeNull();

  const reviewBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Open unassigned session Needs review, needs-approval"]')!;
  expect(reviewBtn).not.toBeNull();
  expect(reviewBtn.getAttribute("aria-current")).toBeNull();
  expect(reviewBtn.querySelector(".bg-warning")).not.toBeNull();

  const doneBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Open unassigned session Done task, done"]')!;
  expect(doneBtn).not.toBeNull();
  expect(doneBtn.querySelector(".bg-success")).not.toBeNull();

  expect(container.querySelector('button[aria-label^="Open unassigned session Archived item"]')).toBeNull();

  await act(async () => reviewBtn.click());
  expect(selected).toEqual([11]);
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0027.D2] keyboard project activation moves focus to expanded ProjectTree row or sensible sidebar control", async () => {
  const project = { id: 1, name: "Repo", rootPath: "/repo", isGit: true, createdAt: "2026-01-01" };
  const session = { id: 7, title: "Selected session", workspacePath: "/repo", optInWorktree: false, conciseReplies: false, model: null, effort: null, team: null, subAgents: [] };
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { configurable: true, value: { unregisterListener: () => {} } });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {
    transformCallback: () => 1,
    invoke: async (command: string) => {
      switch (command) {
        case "project_tree": return [{ project, sessions: [{ id: 7, title: "Selected session", phase: null, lastActivityAt: "", state: "active", taskStatuses: ["running"] }] }];
        case "session_list": return [session];
        case "project_settings_get": return { worktree: false, model: null, effort: null, team: null, harness: null };
        case "project_unassigned_sessions": return [{ id: 8, title: "Unassigned session", phase: null, lastActivityAt: "", state: "active", taskStatuses: ["running"] }];
        case "teams_list": case "db_events": case "list_detected_harnesses": return [];
        case "plugin:event|listen": return 1;
        case "gh_check_status": return { installed: false, authenticated: false, username: null, message: "Unavailable" };
        default: return null;
      }
    },
  } });
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  // React DOM and Radix must load only after browser test globals are registered.
  const { createRoot } = await import("react-dom/client");
  const { default: App } = await import("../../App");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<App />));

  // Verify unassigned session in ProjectTree
  expect(container.textContent).toContain("Unassigned session");

  // Collapse sidebar
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label^="Collapse sidebar"]')!.click());
  const rail = container.querySelector<HTMLElement>('[data-region="left"]')!;
  expect(rail.style.getPropertyValue("--sidebar-width")).toBe("3.25rem");

  // Verify unassigned session is present in rail with status
  const unassignedRailBtn = rail.querySelector<HTMLButtonElement>('button[aria-label="Open unassigned session Unassigned session, running"]')!;
  expect(unassignedRailBtn).not.toBeNull();
  await act(async () => unassignedRailBtn.click());
  expect(unassignedRailBtn.getAttribute("aria-current")).toBe("true");

  // Keyboard activate project button (detail === 0 simulating Enter/Space keypress)
  const projectBtn = rail.querySelector<HTMLButtonElement>('button[aria-label^="Open project Repo"]')!;
  projectBtn.focus();
  await act(async () => projectBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })));

  // Sidebar should now be expanded and focus moved to the project row button
  expect(window.localStorage.getItem("bentobox.leftCollapsed")).toBe("false");
  const focusedElement = document.activeElement;
  const projectRowBtn = container.querySelector<HTMLButtonElement>('button[data-project-id="1"]');
  expect(projectRowBtn).not.toBeNull();
  expect(focusedElement).toBe(projectRowBtn);

  await act(async () => root.unmount());
  container.remove();
});
