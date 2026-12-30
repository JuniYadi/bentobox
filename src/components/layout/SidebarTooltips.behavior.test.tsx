import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, test } from "bun:test";
import { act } from "react";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

const warning = "Not a git repository. Worktree isolation is unavailable for this project.";
const project = { id: 1, name: "Folder", rootPath: "/folder", isGit: false, createdAt: "" };
const session = { id: 7, title: "Work", phase: null, lastActivityAt: "", state: "active" as const, taskStatuses: ["running"] };

async function exerciseMark(mark: HTMLElement, label: string) {
  expect(mark.tabIndex).toBe(0);
  expect(mark.getAttribute("aria-label")).toBe(label);
  expect(mark.closest("button, a, [role=button]")).toBeNull();
  await act(async () => { mark.focus(); });
  expect(document.activeElement).toBe(mark);
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(label);
  await act(async () => { mark.blur(); });
  await act(async () => { mark.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" })); });
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(label);
  await act(async () => { mark.dispatchEvent(new PointerEvent("pointerleave", { bubbles: true, pointerType: "mouse" })); });
}

test("[ADR-0052.D2] expanded project warning and session statuses have hover and focus tooltips", async () => {
  // React DOM and Radix require the browser globals to exist before loading.
  const { createRoot } = await import("react-dom/client");
  const { SidebarProvider } = await import("../ui/sidebar");
  const { ProjectTree } = await import("./ProjectTree");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const selected: number[] = [];
  const statuses = [session, { ...session, id: 8, taskStatuses: ["failed"] }, { ...session, id: 9, phase: "Review", taskStatuses: [] }, { ...session, id: 10, phase: "Plan", taskStatuses: [] }, { ...session, id: 11, taskStatuses: [] }, { ...session, id: 12, state: "closed" as const, taskStatuses: [] }];
  await act(async () => root.render(<SidebarProvider><ProjectTree projects={[project]} sessionsByProject={{ 1: statuses }} activeSessionId={7} filter="" loading={false} expanded={{}} onAddProject={() => {}} onToggleProject={() => {}} onSelectSession={(id) => selected.push(id)} /></SidebarProvider>));
  const wrapper = container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
  wrapper.style.setProperty("--sidebar-width", "16rem");
  wrapper.style.setProperty("--sidebar-width-icon", "3rem");
  await exerciseMark(container.querySelector<HTMLElement>(`[aria-label="${warning}"]`)!, warning);
  await exerciseMark(container.querySelector<HTMLElement>('[aria-label="running"]')!, "running");
  await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Show more")!.click()); // [ADR-0052.D8]
  for (const [label, color] of [["running", "text-success"], ["failed", "text-danger"], ["needs-approval", "text-warning"], ["planning", "text-primary"], ["done", "text-success"]]) {
    const mark = container.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
    expect(mark.querySelector(`.${color}`)).not.toBeNull();
    expect(mark.tabIndex).toBe(0);
  }
  expect(container.querySelector('[aria-label="idle"]')).toBeNull(); // [ADR-0052.D7]
  const running = container.querySelector<HTMLElement>('[aria-label="running"]')!;
  expect(running.parentElement?.className).toContain("bg-sidebar-accent");
  await act(async () => running.click());
  expect(selected).toEqual([7]);
  await act(async () => running.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })));
  expect(document.body.textContent).toContain("Rename");
  expect(document.body.textContent).toContain("Archive");
  await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 0);
  await act(async () => { await promise; });
  await act(async () => root.unmount()); container.remove();
});

test("[ADR-0052.D2] collapsed rail exposes warning and project and unassigned statuses", async () => {
  // React DOM and Radix require the browser globals to exist before loading.
  const { createRoot } = await import("react-dom/client");
  const { TooltipProvider } = await import("../ui/tooltip");
  const { CollapsedSidebarRail } = await import("./Shell");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const opened: number[] = []; const selected: number[] = [];
  await act(async () => root.render(<TooltipProvider><CollapsedSidebarRail projects={[project]} sessionsByProject={{ 1: [session] }} unassignedSessions={[{ ...session, id: 8, taskStatuses: ["failed"] }]} activeSessionId={null} onOpenProject={(id) => opened.push(id)} onSelectSession={(id) => selected.push(id)} onSearch={() => {}} /></TooltipProvider>));
  await exerciseMark(container.querySelector<HTMLElement>(`[aria-label="${warning}"]`)!, warning);
  await exerciseMark(container.querySelector<HTMLElement>('[aria-label="running"]')!, "running");
  await exerciseMark(container.querySelector<HTMLElement>('[aria-label="failed"]')!, "failed");
  await act(async () => container.querySelector<HTMLElement>(`[aria-label="${warning}"]`)!.click());
  await act(async () => container.querySelector<HTMLElement>('[aria-label="running"]')!.click());
  await act(async () => container.querySelector<HTMLElement>('[aria-label="failed"]')!.click());
  expect(opened).toEqual([1, 1]);
  expect(selected).toEqual([8]);
  await act(async () => root.unmount()); container.remove();
});
