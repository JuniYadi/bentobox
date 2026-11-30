import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, mock, test } from "bun:test";
import { act } from "react";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0037.D5] the palette selects a real session result with the keyboard", async () => {
  const invoke = mock(async () => [{ kind: "session", sessionId: 7, projectId: 4, text: "Permission handling", projectName: "Bento" }]);
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke } });
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { CommandPalette } = await import("./CommandPalette");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  let selected = 0;
  let open = true;
  await act(async () => { root.render(<CommandPalette open onOpenChange={(value) => { open = value; }} onSelect={(result) => { selected = result.sessionId ?? 0; }} />); });
  const delay = Promise.withResolvers<void>();
  setTimeout(delay.resolve, 120);
  await act(async () => { await delay.promise; });
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain("Permission handling");
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Search BentoBox"]')!;
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(selected).toBe(7);
  expect(open).toBe(false);
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0037.D5] search highlights matching text and Escape dismisses the palette", async () => {
  const invoke = mock(async (_command: string, args: { query: string }) => args.query ? [{ kind: "message", sessionId: 7, projectId: 4, text: "Permission handling", projectName: "Bento" }] : []);
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke } });
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { CommandPalette } = await import("./CommandPalette");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  let open = true;
  await act(async () => root.render(<CommandPalette open onOpenChange={(value) => { open = value; }} onSelect={() => {}} />));
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Search BentoBox"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "permission"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  const delay = Promise.withResolvers<void>(); setTimeout(delay.resolve, 120);
  await act(async () => { await delay.promise; });
  expect(document.querySelector("mark")?.textContent).toBe("Permission");
  expect(invoke.mock.calls.some(([, args]) => args.query === "permission")).toBe(true);
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(open).toBe(false);
  await act(async () => root.unmount());
  container.remove();
});

test("[ADR-0037.D5] matching actions can be selected by keyboard", async () => {
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke: async () => [] } });
  // React DOM and Radix must load after the test document is registered.
  const { createRoot } = await import("react-dom/client");
  const { CommandPalette } = await import("./CommandPalette");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  let settingsOpened = false;
  let open = true;
  await act(async () => root.render(<CommandPalette open onOpenChange={(value) => { open = value; }} onSelect={() => {}} actions={[{ label: "Open settings", run: () => { settingsOpened = true; } }, { label: "Add project", run: () => {} }]} />));
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Search BentoBox"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "settings"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(document.body.textContent).toContain("Open settings");
  expect(document.body.textContent).not.toContain("Add project");
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(settingsOpened).toBe(true);
  expect(open).toBe(false);
  await act(async () => root.unmount());
  container.remove();
});
