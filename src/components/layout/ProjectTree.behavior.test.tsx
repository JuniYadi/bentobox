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
  await act(async () => root.render(<SidebarProvider><ProjectTree projects={[project]} sessionsByProject={{ 1: sessions }} activeSessionId={null} filter="" loading={false} expanded={{}} onAddProject={() => {}} onToggleProject={() => {}} onSelectSession={() => {}} onCreateSession={() => {}} /></SidebarProvider>));
  expect(container.textContent).toContain("Current");
  expect(container.textContent).not.toContain("Archived");
  await act(async () => { container.querySelector<HTMLButtonElement>('[role="switch"]')!.click(); });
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
  await act(async () => root.render(<SidebarProvider><ProjectTree projects={[project]} sessionsByProject={{ 1: [session] }} activeSessionId={null} filter="" loading={false} expanded={{}} onAddProject={() => {}} onToggleProject={() => {}} onSelectSession={(id) => { selected = id; }} onCreateSession={() => {}} /></SidebarProvider>));
  expect(container.textContent).toContain("main");
  expect(container.querySelector('[aria-label="running"]')).not.toBeNull();
  const nestedItems = [...container.querySelectorAll("li li")];
  expect(nestedItems).toHaveLength(2);
  expect(nestedItems.every((item) => item.parentElement?.tagName === "UL")).toBe(true);
  await act(async () => container.querySelector<HTMLButtonElement>('button[title="Build feature"]')!.click());
  expect(selected).toBe(7);
  await act(async () => root.unmount());
  container.remove();
});
