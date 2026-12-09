import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

GlobalRegistrator.register();
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
const { CenterTabStrip } = await import("./CenterTabStrip");
const { emptyCenterTabs, sessionTab } = await import("./tabs");

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
afterAll(() => GlobalRegistrator.unregister());
const plus = () => container.querySelector<HTMLButtonElement>('button[aria-label="New session"]');
async function render(projects: Array<{ id: number; name: string }>, created: number[], creating = false, tabs = emptyCenterTabs) {
  await act(async () => root.render(<CenterTabStrip state={tabs} info={() => ({ title: "S" })} dirty={new Set()} onSelect={() => {}} onClose={() => {}} projects={projects} creatingSession={creating} onNewSession={(id) => created.push(id)} shortcutsEnabled={false} />));
}

test("[ADR-0076.D6] even with one project the + button lists it, so the user sees where the session starts", async () => {
  const created: number[] = [];
  await render([{ id: 7, name: "Only" }], created);
  expect(container.querySelector('[role="menu"]')).toBeNull();
  await act(async () => plus()!.click());
  expect(created).toEqual([]);
  expect([...container.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual(["Only"]);
  await act(async () => (container.querySelector('[role="menuitem"]') as HTMLElement).click());
  expect(created).toEqual([7]);
});

test("[ADR-0076.D6] the project menu closes on Escape and on a click elsewhere without starting a session", async () => {
  const created: number[] = [];
  await render([{ id: 1, name: "Alpha" }, { id: 2, name: "Beta" }], created);
  await act(async () => plus()!.click());
  expect(container.querySelector('[role="menu"]')).not.toBeNull();
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(container.querySelector('[role="menu"]')).toBeNull();
  await act(async () => plus()!.click());
  await act(async () => { document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  expect(container.querySelector('[role="menu"]')).toBeNull();
  expect(created).toEqual([]);
});

test("[ADR-0076.D6] with several projects the + button asks which project first", async () => {
  const created: number[] = [];
  await render([{ id: 1, name: "Alpha" }, { id: 2, name: "Beta" }], created);
  await act(async () => plus()!.click());
  expect(created).toEqual([]);
  const items = [...container.querySelectorAll('[role="menuitem"]')];
  expect(items.map((item) => item.textContent)).toEqual(["Alpha", "Beta"]);
  await act(async () => (items[1] as HTMLElement).click());
  expect(created).toEqual([2]);
  expect(container.querySelector('[role="menu"]')).toBeNull();
});

test("[ADR-0076.D6] the + button shows with no tabs open, hides with no projects, and is disabled while a session is being created", async () => {
  await render([{ id: 1, name: "A" }], []);
  expect(container.querySelector('[data-region="center-tabs"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="List open tabs"]')).toBeNull();
  await render([{ id: 1, name: "A" }], [], true, { tabs: [sessionTab(1)], activeId: null });
  expect(plus()!.disabled).toBe(true);
  expect(container.querySelector('[aria-label="List open tabs"]')).not.toBeNull();
  await render([], []);
  expect(container.querySelector('[data-region="center-tabs"]')).toBeNull();
});

test("[ADR-0076.D8] an open draft shows as a selected New session tab that can be discarded", async () => {
  let closed = 0;
  await act(async () => root.render(<CenterTabStrip state={{ tabs: [sessionTab(1)], activeId: null }} info={() => ({ title: "S" })} dirty={new Set()} onSelect={() => {}} onClose={() => {}} draft={{ projectName: "Alpha", onClose: () => { closed++; } }} shortcutsEnabled={false} />));
  const tabs = [...container.querySelectorAll('[role="tab"]')].map((item) => ({ title: item.textContent, selected: item.getAttribute("aria-selected") }));
  expect(tabs).toEqual([{ title: "S", selected: "false" }, { title: "New session", selected: "true" }]);
  expect(container.querySelector('[data-draft-tab="true"] [role="tab"]')?.getAttribute("title")).toBe("New session in Alpha");
  await act(async () => (container.querySelector('button[aria-label="Discard new session"]') as HTMLElement).click());
  expect(closed).toBe(1);
});

test("[ADR-0076.D1] right-clicking a tab opens a context menu with close options and tabs use compact max-w-36 width", async () => {
  const closed: string[] = [];
  const closedOthers: string[] = [];
  const closedRight: string[] = [];
  let closedAll = 0;
  const tabs = { tabs: [sessionTab(1), sessionTab(2), sessionTab(3)], activeId: "session:1" };
  await act(async () => root.render(<CenterTabStrip state={tabs} info={(tab) => ({ title: tab.id })} dirty={new Set()} onSelect={() => {}} onClose={(tab) => closed.push(tab.id)} onCloseOthers={(tab) => closedOthers.push(tab.id)} onCloseRight={(tab) => closedRight.push(tab.id)} onCloseAll={() => { closedAll++; }} shortcutsEnabled={false} />));
  const firstTabEl = container.querySelector('[role="tab"]')?.parentElement;
  expect(firstTabEl?.className).toContain("max-w-36");
  await act(async () => {
    container.querySelector('[role="tab"]')?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
  });
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items.map((item) => item.textContent)).toEqual(["Close", "Close other tabs", "Close tabs to the right", "Close all tabs"]);
  await act(async () => items[1]!.click());
  expect(closedOthers).toEqual(["session:1"]);
});

test("[ADR-0076.D1] center tabs can be reordered via drag-and-drop and accept file drops from the right panel", async () => {
  const { startTabDrag } = await import("./useTabStripScroll");
  const moved: Array<[number, number]> = [];
  const droppedFromRight: Array<{ tabId: string; path: string; toIndex?: number }> = [];
  const tabs = { tabs: [sessionTab(1), sessionTab(2)], activeId: "session:1" };
  await act(async () => root.render(<CenterTabStrip state={tabs} info={(tab) => ({ title: tab.id })} dirty={new Set()} onSelect={() => {}} onClose={() => {}} onMove={(from, to) => moved.push([from, to])} onDropFromRight={(payload, toIndex) => droppedFromRight.push({ ...payload, toIndex })} shortcutsEnabled={false} />));

  const tabEls = [...container.querySelectorAll<HTMLElement>('[role="tab"]')].map((el) => el.parentElement!);
  await act(async () => { tabEls[0]!.dispatchEvent(new Event("dragstart", { bubbles: true })); });
  await act(async () => { tabEls[1]!.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true })); });
  expect(moved).toEqual([[0, 1]]);

  startTabDrag({ dataTransfer: undefined } as unknown as React.DragEvent, { source: "right", index: 0, tabId: "file:src/a.ts", type: "file", path: "src/a.ts" });
  await act(async () => { tabEls[0]!.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true })); });
  expect(droppedFromRight).toEqual([{ tabId: "file:src/a.ts", path: "src/a.ts", toIndex: 0 }]);
});
