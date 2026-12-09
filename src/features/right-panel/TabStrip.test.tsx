import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

GlobalRegistrator.register();
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
const { TabStrip } = await import("./TabStrip");
const { createTabRegistry } = await import("./registry");

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0068.D1] + button sits inline after tabs instead of sticky to the right edge", async () => {
  const registry = createTabRegistry(() => null);
  await act(async () => root.render(
    <TabStrip
      state={{ tabs: [{ id: "files", type: "files", params: {} }], activeId: "files" }}
      dispatch={() => {}}
      registry={registry}
      openType={() => {}}
    />,
  ));

  const tablist = container.querySelector('[role="tablist"]')!;
  const newTabButton = container.querySelector('button[aria-label="New tab"]')!;
  const listTabsButton = container.querySelector('button[aria-label="List tabs"]')!;
  expect(tablist.className).not.toContain("flex-1");
  expect(newTabButton.compareDocumentPosition(listTabsButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  const stripChildren = [...tablist.parentElement!.children];
  const newTabIndex = stripChildren.indexOf(newTabButton.parentElement!);
  const listTabsIndex = stripChildren.indexOf(listTabsButton.parentElement!);
  const spacer = stripChildren.slice(newTabIndex + 1, listTabsIndex).find((el) => el.className.includes("flex-1"));
  expect(spacer).toBeDefined();

  await act(async () => (newTabButton as HTMLButtonElement).click());
  const menu = newTabButton.parentElement!.querySelector("div.absolute");
  expect(menu?.className).toContain("left-0");
});
