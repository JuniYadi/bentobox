import { afterAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";

GlobalRegistrator.register({ url: "http://localhost/" });
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => GlobalRegistrator.unregister());

let termFocus = 0;
const termElement = document.createElement("div");
const session = {
  opened: false,
  term: { element: termElement, cols: 80, rows: 24, open: (el: HTMLElement) => { el.appendChild(termElement); }, focus: () => { termFocus++; } },
  fit: { fit: () => {} },
};
mock.module("./sessions", () => ({ getTerminalSession: () => session, chosenHost: () => null, chooseHost: () => {} }));
mock.module("./api", () => ({ terminalResize: async () => {}, terminalSshHosts: async () => [] }));
mock.module("@xterm/xterm/css/xterm.css", () => ({}));
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} };

const { createRoot } = await import("react-dom/client");
const { TerminalTab } = await import("./TerminalTab");
const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)));

test("[ADR-0074.D1] mounting or activating a terminal does not steal focus; clicking it does", async () => {
  const prompt = document.createElement("textarea");
  document.body.append(prompt);
  prompt.focus();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(<TerminalTab id="t1" ssh={false} active={false} />); await frame(); });
  await act(async () => { root.render(<TerminalTab id="t1" ssh={false} active={true} />); await frame(); await frame(); });
  expect(termFocus).toBe(0);
  expect(document.activeElement).toBe(prompt);
  await act(async () => { container.firstElementChild!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  expect(termFocus).toBe(1);
  await act(async () => root.unmount());
});
