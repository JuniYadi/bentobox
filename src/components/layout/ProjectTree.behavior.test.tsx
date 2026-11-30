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
  await act(async () => { container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
  expect(container.textContent).toContain("Archived");
  await act(async () => root.unmount());
  container.remove();
});
