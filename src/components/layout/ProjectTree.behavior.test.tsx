import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { SidebarProvider } from "../ui/sidebar";
import { ProjectTree } from "./ProjectTree";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0037.D6] archived sessions are hidden until Show archived is selected", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const project = { id: 1, name: "Project", rootPath: "/project", isGit: true, createdAt: "" };
  const sessions = [{ id: 1, title: "Current", phase: null, lastActivityAt: "", state: "active" as const, taskStatuses: [], archived: false }, { id: 2, title: "Archived", phase: null, lastActivityAt: "", state: "active" as const, taskStatuses: [], archived: true }];
  await act(async () => root.render(<SidebarProvider><ProjectTree projects={[project]} sessionsByProject={{ 1: sessions }} activeSessionId={null} filter="" loading={false} expanded={{}} onAddProject={() => {}} onToggleProject={() => {}} onSelectSession={() => {}} /></SidebarProvider>));
  expect(container.textContent).toContain("Current");
  expect(container.textContent).not.toContain("Archived");
  await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Filter projects"]')!.click(); });
  await act(async () => { container.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Show archived"]')!.click(); });
  expect(container.textContent).toContain("Archived");
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0037.D3] the project tree replaces its busy skeleton when loading completes", async () => {
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const props = { projects: [], sessionsByProject: {}, activeSessionId: null, filter: "", expanded: {}, onAddProject: () => {}, onToggleProject: () => {}, onSelectSession: () => {}, onCreateSession: () => {} };
  await act(async () => root.render(<SidebarProvider><ProjectTree {...props} loading /></SidebarProvider>));
  expect(container.querySelector('[aria-label="Loading project tree"]')?.getAttribute("aria-busy")).toBe("true");
  await act(async () => root.render(<SidebarProvider><ProjectTree {...props} loading={false} /></SidebarProvider>));
  expect(container.querySelector('[aria-label="Loading project tree"]')).toBeNull();
  expect(container.textContent).toContain("No projects registered");
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0027.D1] selecting a project session opens that session", async () => {
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  let selected = 0;
  const project = { id: 1, name: "Project", rootPath: "/project", isGit: true, branch: "main", createdAt: "" };
  const session = { id: 7, title: "Build feature", phase: null, lastActivityAt: "", state: "active" as const, taskStatuses: ["running"] };
  await act(async () => root.render(<SidebarProvider><ProjectTree projects={[project]} sessionsByProject={{ 1: [session] }} activeSessionId={null} filter="" loading={false} expanded={{}} onAddProject={() => {}} onToggleProject={() => {}} onSelectSession={(id) => { selected = id; }} /></SidebarProvider>));
  expect(container.textContent).toContain("main");
  expect(container.querySelector('[aria-label="running"]')).not.toBeNull();
  const nestedItems = [...container.querySelectorAll("li li")];
  expect(nestedItems).toHaveLength(1);
  expect(nestedItems.every((item) => item.parentElement?.tagName === "UL")).toBe(true);
  await act(async () => container.querySelector<HTMLButtonElement>('button[title="Build feature"]')!.click());
  expect(selected).toBe(7);
  await act(async () => root.unmount());
  container.remove();
});

const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ id: index + 1, title: `Session ${index + 1}`, phase: null, lastActivityAt: `2026-01-${String(20 - index).padStart(2, "0")}`, state: "active" as const, taskStatuses: index === 6 ? ["failed"] : [] }));

async function renderTree(sessions: React.ComponentProps<typeof ProjectTree>["sessionsByProject"][number]) {
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const project = { id: 1, name: "Project", rootPath: "/project", isGit: true, createdAt: "" };
  await act(async () => root.render(<SidebarProvider><ProjectTree projects={[project]} sessionsByProject={{ 1: sessions }} activeSessionId={null} filter="" loading={false} expanded={{}} onAddProject={() => {}} onToggleProject={() => {}} onSelectSession={() => {}} /></SidebarProvider>));
  const click = (text: string) => act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === text)!.click());
  return { container, click, done: async () => { await act(async () => root.unmount()); container.remove(); } };
}

test("[ADR-0052.D8] [TREE-20] a long project lists 5 sessions until Show more, and flags a hidden failure", async () => {
  const { container, click, done } = await renderTree(rows(8));
  expect(container.textContent).toContain("Session 5");
  expect(container.textContent).not.toContain("Session 6");
  expect(container.querySelector('[aria-label="Hidden sessions: failed"]')).not.toBeNull();
  await click("Show more");
  expect(container.textContent).toContain("Session 8");
  await click("Show less");
  expect(container.textContent).not.toContain("Session 8");
  await done();
});

test("[ADR-0052.D8] [TREE-20] Recents is closed by default and lists the latest sessions", async () => {
  const { container, click, done } = await renderTree(rows(8));
  expect(container.querySelector('[aria-label="Recent sessions"]')).toBeNull();
  await click("Recents");
  const recents = container.querySelector('[aria-label="Recent sessions"]')!;
  expect(recents.querySelectorAll("li")).toHaveLength(5);
  expect(recents.textContent).toContain("Session 1");
  await done();
});

test("[ADR-0052.D9] [TREE-21] a session row counts its open and merged pull requests", async () => {
  const { container, done } = await renderTree([{ ...rows(1)[0], pullRequests: [{ number: 4, state: "OPEN" }, { number: 5, state: "OPEN" }, { number: 3, state: "MERGED" }] }]);
  expect(container.querySelector('[aria-label="2 open pull requests: #4, #5"]')?.textContent).toBe("2");
  expect(container.querySelector('[aria-label="1 merged pull request: #3"]')?.textContent).toBe("1");
  await done();
});

test("dragging a project onto another project invokes onReorderProjects with the new order", async () => {
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const reordered: number[][] = [];
  const projects = [
    { id: 1, name: "Alpha", rootPath: "/alpha", isGit: true, createdAt: "" },
    { id: 2, name: "Beta", rootPath: "/beta", isGit: true, createdAt: "" },
    { id: 3, name: "Gamma", rootPath: "/gamma", isGit: true, createdAt: "" },
  ];
  await act(async () => root.render(<SidebarProvider><ProjectTree projects={projects} sessionsByProject={{}} activeSessionId={null} filter="" loading={false} expanded={{}} onAddProject={() => {}} onToggleProject={() => {}} onSelectSession={() => {}} onReorderProjects={(ids) => reordered.push(ids)} /></SidebarProvider>));
  const row1 = container.querySelector('[data-project-id="1"]')!.parentElement!;
  const row3 = container.querySelector('[data-project-id="3"]')!.parentElement!;
  expect(row1.getAttribute("draggable")).toBe("true");
  await act(async () => {
    row1.dispatchEvent(new Event("dragstart", { bubbles: true }));
    row3.dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
    row3.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
  });
  expect(reordered).toEqual([[2, 3, 1]]);

  await act(async () => root.render(<SidebarProvider><ProjectTree projects={projects} sessionsByProject={{}} activeSessionId={null} filter="alp" loading={false} expanded={{}} onAddProject={() => {}} onToggleProject={() => {}} onSelectSession={() => {}} onReorderProjects={(ids) => reordered.push(ids)} /></SidebarProvider>));
  expect(container.querySelector('[data-project-id="1"]')!.parentElement!.getAttribute("draggable")).toBe("false");
  await act(async () => root.unmount());
  container.remove();
});

test("hidden projects move to the Hidden drawer and can be unhidden", async () => {
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const toggled: Array<[number, boolean]> = [];
  const projects = [
    { id: 1, name: "Alpha", rootPath: "/alpha", isGit: true, createdAt: "" },
    { id: 2, name: "Beta", rootPath: "/beta", isGit: true, createdAt: "" },
  ];
  await act(async () => root.render(<SidebarProvider><ProjectTree projects={projects} sessionsByProject={{}} activeSessionId={null} filter="" loading={false} expanded={{}} hiddenProjectIds={[2]} onAddProject={() => {}} onToggleProject={() => {}} onSelectSession={() => {}} onToggleHideProject={(id, hidden) => toggled.push([id, hidden])} /></SidebarProvider>));
  expect(container.textContent).toContain("Alpha");
  expect(container.textContent).not.toContain("Beta");
  expect(container.textContent).toContain("Hidden (1)");
  const drawerToggle = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Hidden (1)"))!;
  await act(async () => drawerToggle.click());
  expect(container.textContent).toContain("Beta");
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Unhide Beta"]')!.click());
  expect(toggled).toEqual([[2, false]]);
  await act(async () => root.unmount());
  container.remove();
});

test("focus mode filters the project tree to focused projects", async () => {
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const modeChanges: boolean[] = [];
  const projects = [
    { id: 1, name: "Alpha", rootPath: "/alpha", isGit: true, createdAt: "" },
    { id: 2, name: "Beta", rootPath: "/beta", isGit: true, createdAt: "" },
  ];
  await act(async () => root.render(<SidebarProvider><ProjectTree projects={projects} sessionsByProject={{}} activeSessionId={null} filter="" loading={false} expanded={{}} focusedProjectIds={[1]} focusMode={false} onAddProject={() => {}} onToggleProject={() => {}} onSelectSession={() => {}} onToggleFocusMode={(enabled) => modeChanges.push(enabled)} /></SidebarProvider>));
  expect(container.textContent).toContain("Alpha");
  expect(container.textContent).toContain("Beta");
  expect(container.querySelector('[aria-label="Focused"]')).not.toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Focus mode"]')!.click());
  expect(modeChanges).toEqual([true]);

  await act(async () => root.render(<SidebarProvider><ProjectTree projects={projects} sessionsByProject={{}} activeSessionId={null} filter="" loading={false} expanded={{}} focusedProjectIds={[1]} focusMode={true} onAddProject={() => {}} onToggleProject={() => {}} onSelectSession={() => {}} onToggleFocusMode={(enabled) => modeChanges.push(enabled)} /></SidebarProvider>));
  expect(container.textContent).toContain("Alpha");
  expect(container.textContent).not.toContain("Beta");
  await act(async () => root.unmount());
  container.remove();
});
