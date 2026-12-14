import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, mock, test } from "bun:test";
import { act } from "react";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0037.D6] session context menu exposes rename, archive and delete actions", async () => {
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { SidebarProvider } = await import("../ui/sidebar");
  const { ProjectTree } = await import("./ProjectTree");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const project = { id: 1, name: "Project", rootPath: "/project", isGit: true, createdAt: "" };
  const session = { id: 7, title: "Review", phase: null, lastActivityAt: "", state: "active" as const, taskStatuses: [] };
  const rename = mock(() => {}); const archive = mock(() => {}); const remove = mock(() => {});
  await act(async () => root.render(<SidebarProvider><ProjectTree projects={[project]} sessionsByProject={{ 1: [session] }} activeSessionId={null} filter="" loading={false} expanded={{}} onAddProject={() => {}} onToggleProject={() => {}} onSelectSession={() => {}} onRenameSession={rename} onArchiveSession={archive} onDeleteSession={remove} /></SidebarProvider>));
  const row = container.querySelector<HTMLButtonElement>('button[title="Review"]')!;
  await act(async () => row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })));
  expect(document.body.textContent).toContain("Rename");
  expect(document.body.textContent).toContain("Archive");
  expect(document.body.textContent).toContain("Delete…");
  const archiveItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Archive")!;
  await act(async () => archiveItem.click());
  expect(archive).toHaveBeenCalledWith(7, true);
  expect(rename).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  await act(async () => row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })));
  const renameItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Rename")!;
  await act(async () => renameItem.click());
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Rename Review"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Renamed"); input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(rename).toHaveBeenCalledWith(7, "Renamed");
  const restoredRow = container.querySelector<HTMLButtonElement>('button[title="Review"]')!;
  await act(async () => restoredRow.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })));
  const deleteItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Delete…")!;
  await act(async () => deleteItem.click());
  expect(remove).toHaveBeenCalledWith(session);
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0037.D6] project context menu requests removal of the selected project", async () => {
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { SidebarProvider } = await import("../ui/sidebar");
  const { ProjectTree } = await import("./ProjectTree");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const project = { id: 1, name: "Project", rootPath: "/project", isGit: true, createdAt: "" };
  const remove = mock(() => {});
  const hide = mock(() => {});
  const focus = mock(() => {});
  await act(async () => root.render(<SidebarProvider><ProjectTree projects={[project]} sessionsByProject={{}} activeSessionId={null} filter="" loading={false} expanded={{}} onAddProject={() => {}} onToggleProject={() => {}} onSelectSession={() => {}} onRemoveProject={remove} onToggleHideProject={hide} onToggleFocusProject={focus} /></SidebarProvider>));
  const row = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Project"))!;
  await act(async () => row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })));
  const focusAction = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Focus project")!;
  await act(async () => focusAction.click());
  expect(focus).toHaveBeenCalledWith(1, true);
  await act(async () => row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })));
  const hideAction = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Hide project")!;
  await act(async () => hideAction.click());
  expect(hide).toHaveBeenCalledWith(1, true);
  await act(async () => row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })));
  const action = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Remove from BentoBox…")!;
  await act(async () => action.click());
  expect(remove).toHaveBeenCalledWith(project);
  await act(async () => root.unmount());
  container.remove();
});
