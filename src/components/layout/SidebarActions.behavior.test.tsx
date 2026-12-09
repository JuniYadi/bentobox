import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, test } from "bun:test";
import { act } from "react";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0052.D4] footer caps team rows, marks the default and exposes action tooltips", async () => {
  // React DOM and Radix require browser globals before loading.
  const { createRoot } = await import("react-dom/client");
  const { TooltipProvider } = await import("../ui/tooltip");
  const { SidebarActions } = await import("./Shell");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const actions: string[] = [];
  const teams = Array.from({ length: 5 }, (_, i) => ({ id: String(i), name: `Team ${i}`, role: "orchestrator" as const, isDefault: i === 1, steps: [] }));
  const props = { teams, settingsShortcut: "⌘,", sidebarShortcut: "⌘B", helpShortcut: "⌘/", onTeams: () => actions.push("teams"), onSettings: () => actions.push("settings"), onHelp: () => actions.push("help"), onToggleSidebar: () => actions.push("toggle") };
  await act(async () => root.render(<TooltipProvider><SidebarActions {...props} collapsed={false} /></TooltipProvider>));
  const list = container.querySelector<HTMLElement>('[aria-label="Teams"]')!;
  expect(list.className).toContain("max-h-28");
  expect(list.className).toContain("overflow-y-auto");
  expect(list.querySelectorAll("button")).toHaveLength(5);
  expect([...list.querySelectorAll("button")].map((button) => button.textContent)).toEqual(teams.map((team) => team.name));
  expect(list.querySelectorAll('[aria-label="default"]')).toHaveLength(1);
  expect(list.querySelector('[aria-label="default"]')?.parentElement?.textContent).toBe("Team 1");
  expect(container.querySelector<HTMLButtonElement>('button[aria-label="Settings"]')?.textContent).toBe("Settings");
  for (const [selector, label] of [['button[aria-label="Manage teams"]', "Manage teams"], ['button[aria-label="Settings"]', "Settings ⌘,"], ['button[aria-label="Help"]', "Help ⌘/"], ['button[aria-label="Collapse sidebar ⌘B"]', "Collapse sidebar ⌘B"], ['button', "Team 0"]]) {
    const target = selector === "button" ? list.querySelector<HTMLButtonElement>(selector)! : container.querySelector<HTMLButtonElement>(selector)!;
    await act(async () => target.focus());
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(label);
    await act(async () => target.blur());
  }
  await act(async () => list.querySelector<HTMLButtonElement>("button")!.click());
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Manage teams"]')!.click());
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Settings"]')!.click());
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Collapse sidebar ⌘B"]')!.click());
  expect(actions).toEqual(["teams", "teams", "settings", "toggle"]);
  await act(async () => root.render(<TooltipProvider><SidebarActions {...props} collapsed /></TooltipProvider>));
  expect(container.querySelector('[aria-label="Teams"]')).toBeNull();
  expect(container.querySelector('[aria-label="Manage teams"]')).toBeNull();
  const buttons = [...container.querySelectorAll("button")];
  expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(["Settings", "Help", "Expand sidebar ⌘B"]);
  expect(buttons[0].textContent).toBe("");
  await act(async () => buttons[1].dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" })));
  const shortcut = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Keyboard shortcuts")!;
  expect(shortcut).toBeDefined();
  await act(async () => shortcut.click());
  expect(actions[actions.length - 1]).toBe("help");
  await act(async () => root.unmount()); container.remove();
});

test("renders update icon on the settings row and reflects update availability", async () => {
  const { createRoot } = await import("react-dom/client");
  const { TooltipProvider } = await import("../ui/tooltip");
  const { SidebarActions } = await import("./Shell");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  let updateClicks = 0;
  const base = { teams: [], settingsShortcut: "⌘,", sidebarShortcut: "⌘B", helpShortcut: "⌘/", onTeams: () => {}, onSettings: () => {}, onHelp: () => {}, onToggleSidebar: () => {}, onUpdate: () => { updateClicks++; } };
  await act(async () => root.render(<TooltipProvider><SidebarActions {...base} collapsed={false} /></TooltipProvider>));
  const checkBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Check for updates"]')!;
  expect(checkBtn).not.toBeNull();
  await act(async () => checkBtn.click());
  expect(updateClicks).toBe(1);

  await act(async () => root.render(<TooltipProvider><SidebarActions {...base} collapsed updateAvailable updateVersion="0.4.0" /></TooltipProvider>));
  const availBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Update available"]')!;
  expect(availBtn).not.toBeNull();
  await act(async () => availBtn.focus());
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Update available (v0.4.0)");
  await act(async () => availBtn.blur());
  await act(async () => root.unmount()); container.remove();
});
