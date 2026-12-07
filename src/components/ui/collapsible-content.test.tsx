import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { CollapsibleContent } from "./collapsible-content";

GlobalRegistrator.register();
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let height = 0;
const originalHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
beforeEach(() => {
  height = 0;
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => height });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
afterAll(() => { if (originalHeight) Object.defineProperty(HTMLElement.prototype, "scrollHeight", originalHeight); GlobalRegistrator.unregister(); });

test("[ADR-0070.D2] only overflowing content offers expansion and streaming stays open", async () => {
  await act(async () => root.render(<CollapsibleContent lines={25}><div style={{ lineHeight: "20px" }}>short</div></CollapsibleContent>));
  expect(container.querySelector("button")).toBeNull();
  height = 2000;
  await act(async () => root.render(<CollapsibleContent lines={25}><div>long</div></CollapsibleContent>));
  const button = container.querySelector("button")!;
  expect(button.textContent).toBe("Show more");
  await act(async () => button.click());
  expect(button.textContent).toBe("Show less");
  await act(async () => root.render(<CollapsibleContent lines={25} streaming><div>stream</div></CollapsibleContent>));
  expect(container.querySelector("button")).toBeNull();
});
