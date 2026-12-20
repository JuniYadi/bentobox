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

test("[ADR-0082.D1] scope prefixes, preview pane, item action menu, and Backspace step-back work", async () => {
  const originalPlatform = Object.getOwnPropertyDescriptor(navigator, "platform");
  Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
  try {
    const invoke = mock(async () => [
      { kind: "session", sessionId: 10, projectId: 1, text: "Fix auth", projectName: "Bento" },
      { kind: "message", sessionId: 10, projectId: 1, text: "Token refreshed", projectName: "Bento" },
    ]);
    Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke } });
    const { createRoot } = await import("react-dom/client");
    const { CommandPalette } = await import("./CommandPalette");
    const container = document.createElement("div"); document.body.append(container);
    const root = createRoot(container);
    let openedInTab = 0;
    await act(async () => root.render(
      <CommandPalette
        open
        onOpenChange={() => {}}
        onSelect={() => {}}
        onOpenInNewTab={(sid) => { openedInTab = sid; }}
        projects={[{ id: 1, name: "Bento", rootPath: "/bento", isGit: true }]}
        sessions={[{ id: 10, projectId: 1, projectName: "Bento", title: "Fix auth", state: "running", harness: "claude" }]}
        actions={[{ label: "Open settings", group: "App", run: () => {} }]}
      />
    ));
    const delay = Promise.withResolvers<void>(); setTimeout(delay.resolve, 120);
    await act(async () => { await delay.promise; });

    expect(document.querySelector('[role="region"][aria-label="Preview"]')?.textContent).toContain("Running");

    const input = document.querySelector<HTMLInputElement>('input[aria-label="Search BentoBox"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, ">settings"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(document.body.textContent).toContain("Commands");
    expect(document.body.textContent).toContain("Open settings");
    expect(document.body.textContent).not.toContain("Token refreshed");

    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, ""); input.dispatchEvent(new Event("input", { bubbles: true })); });
    const delay2 = Promise.withResolvers<void>(); setTimeout(delay2.resolve, 120);
    await act(async () => { await delay2.promise; });
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true })); });
    expect(document.body.textContent).toContain("Open in new tab");
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true })); });
    const delay3 = Promise.withResolvers<void>(); setTimeout(delay3.resolve, 120);
    await act(async () => { await delay3.promise; });
    expect(document.body.textContent).toContain("Fix auth");

    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true })); });
    expect(openedInTab).toBe(10);

    await act(async () => root.unmount());
    container.remove();
  } finally {
    if (originalPlatform) Object.defineProperty(navigator, "platform", originalPlatform); else Reflect.deleteProperty(navigator, "platform");
  }
});

test("[ADR-0082.D2] New session multi-step flow, Find session Tab filters, and prompt fallback", async () => {
  const originalPlatform = Object.getOwnPropertyDescriptor(navigator, "platform");
  Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
  try {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke: async () => [] } });
    const { createRoot } = await import("react-dom/client");
    const { CommandPalette } = await import("./CommandPalette");
    const container = document.createElement("div"); document.body.append(container);
    const root = createRoot(container);
    let created = null as { projectId: number; harnessId?: string } | null;
    let promptSession = null as string | null;
    await act(async () => root.render(
      <CommandPalette
        open
        onOpenChange={() => {}}
        onSelect={() => {}}
        projects={[{ id: 1, name: "Alpha", rootPath: "/alpha", isGit: true }]}
        sessions={[
          { id: 1, projectId: 1, projectName: "Alpha", title: "Active task", state: "running" },
          { id: 2, projectId: 1, projectName: "Alpha", title: "Waiting task", state: "needs_input" },
          { id: 3, projectId: 1, projectName: "Alpha", title: "Old task", state: "idle", archived: true },
        ]}
        harnesses={[{ id: "claude", name: "Claude Code", runnable: true }]}
        onCreateSession={(project, harnessId) => { created = { projectId: project.id, harnessId }; }}
        onCreateSessionWithPrompt={(_project, promptText) => { promptSession = promptText; }}
      />
    ));

    const input = document.querySelector<HTMLInputElement>('input[aria-label="Search BentoBox"]')!;
    // Find session flow + Tab filter cycling (All -> Running -> Needs input -> Archived)
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Find session"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(document.body.textContent).toContain("Active task");
    expect(document.body.textContent).not.toContain("Old task");
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); });
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); });
    expect(document.body.textContent).toContain("Waiting task");
    expect(document.body.textContent).not.toContain("Active task");
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); });
    expect(document.body.textContent).toContain("Old task");
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true })); });

    // Jump into New session flow via Cmd+N, use Shift+Enter to open optional harness picker, then select Claude Code
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "n", metaKey: true, bubbles: true })); });
    expect(document.body.textContent).toContain("Alpha");
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true })); });
    expect(document.body.textContent).toContain("Start with Claude Code");
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(created).toEqual({ projectId: 1, harnessId: "claude" });

    // Empty-result prompt fallback (step back to root first)
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true })); });
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true })); });
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "refactor auth module"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(document.body.textContent).toContain('Start session: "refactor auth module"');
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(promptSession).toBe("refactor auth module");

    await act(async () => root.unmount());
    container.remove();
  } finally {
    if (originalPlatform) Object.defineProperty(navigator, "platform", originalPlatform); else Reflect.deleteProperty(navigator, "platform");
  }
});

test("[ADR-0082.D3] Windows/Linux uses Ctrl modifier labels and Ctrl+N / Ctrl+K shortcuts", async () => {
  const originalPlatform = Object.getOwnPropertyDescriptor(navigator, "platform");
  Object.defineProperty(navigator, "platform", { configurable: true, value: "Win32" });
  try {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke: async () => [] } });
    const { createRoot } = await import("react-dom/client");
    const { CommandPalette } = await import("./CommandPalette");
    const container = document.createElement("div"); document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(
      <CommandPalette
        open
        onOpenChange={() => {}}
        onSelect={() => {}}
        projects={[{ id: 1, name: "WinRepo", rootPath: "C:\\repo", isGit: true }]}
        onCreateSession={() => {}}
      />
    ));
    expect(document.body.textContent).toContain("Ctrl+K");
    expect(document.body.textContent).toContain("Ctrl+N");
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Search BentoBox"]')!;
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "n", ctrlKey: true, bubbles: true })); });
    expect(document.body.textContent).toContain("WinRepo");
    await act(async () => root.unmount());
    container.remove();
  } finally {
    if (originalPlatform) Object.defineProperty(navigator, "platform", originalPlatform); else Reflect.deleteProperty(navigator, "platform");
  }
});

test("[ADR-0082.D2] New session project picker creates directly with defaults and supports 1-9 quick pick", async () => {
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke: async () => [] } });
  const { createRoot } = await import("react-dom/client");
  const { CommandPalette } = await import("./CommandPalette");
  const projects = [
    { id: 1, name: "Alpha", rootPath: "/alpha", isGit: true },
    { id: 2, name: "Beta", rootPath: "/beta", isGit: true },
    { id: 3, name: "Gamma", rootPath: "/gamma", isGit: false },
  ];
  const harnesses = [{ id: "claude", name: "Claude Code", runnable: true }];

  // 1. Direct Enter creates session with project defaults and closes palette
  {
    const container = document.createElement("div"); document.body.append(container);
    const root = createRoot(container);
    const created: { projectId: number; harnessId?: string }[] = [];
    let open = true;
    await act(async () => root.render(
      <CommandPalette
        open
        initialView={{ kind: "new-session", step: "project" }}
        onOpenChange={(value) => { open = value; }}
        onSelect={() => {}}
        projects={projects}
        activeProjectId={2}
        harnesses={harnesses}
        onCreateSession={(project, harnessId) => { created.push({ projectId: project.id, harnessId }); }}
      />
    ));
    const buttons = [...document.querySelectorAll("button")].filter((btn) => /Alpha|Beta|Gamma/.test(btn.textContent ?? ""));
    expect(buttons.length).toBe(3);
    // Active project (Beta) is sorted first and gets badge "1"
    expect(buttons[0]?.textContent).toContain("Beta");
    expect(buttons[0]?.querySelector("kbd")?.textContent).toBe("1");
    expect(buttons[1]?.querySelector("kbd")?.textContent).toBe("2");
    expect(buttons[2]?.querySelector("kbd")?.textContent).toBe("3");

    const input = document.querySelector<HTMLInputElement>('input[aria-label="Search BentoBox"]')!;
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(created).toEqual([{ projectId: 2, harnessId: undefined }]);
    expect(open).toBe(false);
    await act(async () => root.unmount());
    container.remove();
  }

  // 2. Digit 1-9 creates session directly when query is empty, ignored when query is non-empty
  {
    const container = document.createElement("div"); document.body.append(container);
    const root = createRoot(container);
    const created: { projectId: number; harnessId?: string }[] = [];
    let open = true;
    await act(async () => root.render(
      <CommandPalette
        open
        initialView={{ kind: "new-session", step: "project" }}
        onOpenChange={(value) => { open = value; }}
        onSelect={() => {}}
        projects={projects}
        activeProjectId={2}
        harnesses={harnesses}
        onCreateSession={(project, harnessId) => { created.push({ projectId: project.id, harnessId }); }}
      />
    ));
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Search BentoBox"]')!;
    // Typing a query hides badges and disables 1-9 quick pick
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "a"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true })); });
    expect(created).toEqual([]);
    expect(open).toBe(true);

    // Clearing query restores badges and enables 1-9 quick pick
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, ""); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "3", bubbles: true })); });
    expect(created).toEqual([{ projectId: 3, harnessId: undefined }]);
    expect(open).toBe(false);
    await act(async () => root.unmount());
    container.remove();
  }

  // 3. Direct click creates session with project defaults and closes palette
  {
    const container = document.createElement("div"); document.body.append(container);
    const root = createRoot(container);
    const created: { projectId: number; harnessId?: string }[] = [];
    let open = true;
    await act(async () => root.render(
      <CommandPalette
        open
        initialView={{ kind: "new-session", step: "project" }}
        onOpenChange={(value) => { open = value; }}
        onSelect={() => {}}
        projects={projects}
        harnesses={harnesses}
        onCreateSession={(project, harnessId) => { created.push({ projectId: project.id, harnessId }); }}
      />
    ));
    const betaButton = [...document.querySelectorAll("button")].find((btn) => btn.textContent?.includes("Beta"))!;
    await act(async () => { betaButton.click(); });
    expect(created).toEqual([{ projectId: 2, harnessId: undefined }]);
    expect(open).toBe(false);
    await act(async () => root.unmount());
    container.remove();
  }
});
