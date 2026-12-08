import { afterAll, afterEach, beforeEach, describe, expect, jest, mock, setSystemTime, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

GlobalRegistrator.register();
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = await import("react-dom/client");
const { FilesPanel } = await import("./FilesPanel");
const { RightPanel } = await import("../../components/layout/RightPanel");

type Args = Record<string, unknown> | undefined;
let handler: ((command: string, args?: Args) => unknown) | null = null;
let calls: Array<{ command: string; args?: Args }> = [];
// Other test files replace @tauri-apps/api/core process-wide, so route IPC through the same mechanism.
mock.module("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args?: Args) => {
    calls.push({ command, args });
    if (!handler) throw new Error(`unexpected IPC ${command}`);
    return handler(command, args);
  },
}));

const tree: Record<string, { entries: Array<{ name: string; kind: string; size: number; ignored: boolean }>; hiddenCount: number }> = {
  "": { entries: [{ name: "src", kind: "dir", size: 0, ignored: false }, { name: "README.md", kind: "file", size: 12, ignored: false }, { name: "logo.png", kind: "file", size: 4, ignored: false }], hiddenCount: 0 },
  src: { entries: [{ name: "main.ts", kind: "file", size: 20, ignored: false }], hiddenCount: 7 },
};
const previews: Record<string, unknown> = {
  "README.md": { size: 12, binary: false, truncated: false, content: "# Hello\n" },
  "src/main.ts": { size: 20, binary: false, truncated: true, content: "export const a = 1;\n" },
  "logo.png": { size: 4, binary: true, truncated: false, content: "" },
};
let container: HTMLDivElement;
let root: Root;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = () => act(async () => { await flush(); await flush(); });
async function click(element: Element) { await act(async () => { element.dispatchEvent(new MouseEvent("click", { bubbles: true })); await flush(); await flush(); }); }
const row = (path: string) => container.querySelector<HTMLElement>(`[role="treeitem"][data-path="${path}"]`);
const listCalls = () => calls.filter((call) => call.command === "list_dir").map((call) => call.args);

beforeEach(() => {
  localStorage.clear();
  calls = [];
  handler = (command, args) => {
    if (command === "list_dir") return tree[args?.relPath as string] ?? (() => { throw new Error("not a directory"); })();
    if (command === "read_file_preview") return previews[args?.relPath as string];
    if (command === "list_session_worktrees") return [];
    return undefined;
  };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => { jest.useRealTimers(); setSystemTime(); await act(async () => root.unmount()); container.remove(); });
afterAll(() => GlobalRegistrator.unregister());

describe("FilesPanel", () => {
  test("[ADR-0060.D1] lists only the root level until a folder is opened, then loads that folder", async () => {
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} />); });
    await settle();
    expect(listCalls()).toEqual([{ root: "/repo", relPath: "", showIgnored: true }]);
    expect(row("src")).not.toBeNull();
    expect(row("src/main.ts")).toBeNull();
    await click(row("src")!);
    expect(listCalls().slice(-1)[0]).toEqual({ root: "/repo", relPath: "src", showIgnored: true });
    expect(row("src/main.ts")).not.toBeNull();
    expect(container.textContent).toContain("7 more not shown in src");
  });

  test("[ADR-0060.D1] selecting a file shows a read-only preview, a truncation notice, and a binary placeholder", async () => {
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} />); });
    await settle();
    await click(row("README.md")!);
    expect(container.querySelector('section[aria-label="File preview"]')?.textContent).toContain("Hello");
    expect(container.querySelector("textarea, [contenteditable='true']")).toBeNull();
    await click(row("src")!);
    await click(row("src/main.ts")!);
    expect(container.textContent).toContain("Preview truncated at 256 KiB.");
    await click(row("logo.png")!);
    expect(container.textContent).toContain("Binary file, 4 B. No preview.");
  });

  test("[ADR-0060.D1] Use as prompt reference inserts @path through the existing prompt hook", async () => {
    const used: string[] = [];
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} onUseAsPrompt={(text) => used.push(text)} />); });
    await settle();
    await click(row("src")!);
    await click(row("src/main.ts")!);
    await click(Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Use as prompt reference")!);
    expect(used).toEqual(["@src/main.ts"]);
  });

  test("[ADR-0060.D1] expanded folders persist per session and the show-ignored toggle re-lists with the flag", async () => {
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} />); });
    await settle();
    await click(row("src")!);
    expect(JSON.parse(localStorage.getItem("bentobox:files:/repo:1:expanded")!)).toEqual(["src"]);
    await act(async () => { root.unmount(); });
    root = createRoot(container);
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} />); });
    await settle();
    expect(row("src/main.ts")).not.toBeNull();
    await click(container.querySelector('input[type="checkbox"]')!);
    expect(listCalls().slice(-1)[0]).toEqual({ root: "/repo", relPath: "src", showIgnored: false });
    expect(localStorage.getItem("bentobox:files:showIgnored")).toBe("false");
    await act(async () => { root.unmount(); });
    root = createRoot(container);
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} />); });
    await settle();
    expect((container.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(false);
  });

  test("[ADR-0060.D3] with worktree isolation the tree reads the session's worktree, not the main checkout", async () => {
    const base = handler!;
    handler = (command, args) => command === "list_session_worktrees" ? [{ path: "/repo/.worktrees/task-1", branch: "b" }] : base(command, args);
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} />); });
    await settle();
    expect(listCalls().slice(-1)[0]).toEqual({ root: "/repo/.worktrees/task-1", relPath: "", showIgnored: true });
  });

  test("[ADR-0060.D1] a failing root listing is shown as an alert, and no project shows guidance", async () => {
    handler = (command) => { if (command === "list_dir") throw new Error("path is not a registered project root or a managed worktree"); return []; };
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} />); });
    await settle();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("not a registered project root");
    await act(async () => { root.render(<FilesPanel />); });
    expect(container.textContent).toContain("Open a project to browse its files.");
  });

  test("[ADR-0068.D7] activation refreshes only stale root and expanded folders", async () => {
    localStorage.setItem("bentobox:files:/repo:1:expanded", JSON.stringify(["src"]));
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} active={false} />); });
    await settle();
    const before = listCalls().length;
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} active />); });
    await settle();
    expect(listCalls().slice(before)).toEqual([]);
    setSystemTime(Date.now() + 60_001);
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} active={false} />); });
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} active />); });
    await settle();
    expect(listCalls().slice(before).map((args) => args?.relPath).sort()).toEqual(["", "src"]);
  });

  test("[ADR-0068.D7] file changes debounce and refresh the open preview and containing folder", async () => {
    const events: import("../../../src-tauri/src/db/api").DbEvent[] = [];
    const renderEvents = (next: typeof events) => root.render(<FilesPanel projectPath="/repo" sessionId={1} events={next} />);
    await act(async () => { renderEvents(events); }); await settle();
    await click(row("src")!); await click(row("src/main.ts")!);
    const before = calls.length;
    jest.useFakeTimers();
    const event = (id: number) => ({ id, session_id: 1, task_id: null, kind: "file_changed", payload: { path: "src/main.ts" }, created_at: "" });
    await act(async () => { renderEvents([event(1)]); });
    await act(async () => { jest.advanceTimersByTime(300); renderEvents([event(1), event(2)]); });
    await act(async () => { jest.advanceTimersByTime(499); await Promise.resolve(); });
    expect(calls.slice(before)).toHaveLength(0);
    await act(async () => { jest.advanceTimersByTime(1); for (let i = 0; i < 10; i++) await Promise.resolve(); });
    expect(calls.slice(before).filter((call) => call.command === "read_file_preview")).toHaveLength(1);
    expect(calls.slice(before).filter((call) => call.command === "list_dir").map((call) => call.args?.relPath)).toEqual(["src"]);
  });

  test("[ADR-0068.D7] turn end and tree refresh reload the preview; deleted files can be closed", async () => {
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} turnRunning />); }); await settle();
    await click(row("README.md")!);
    const reads = () => calls.filter((call) => call.command === "read_file_preview").length;
    expect(reads()).toBe(1);
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} turnRunning={false} />); }); await settle();
    expect(reads()).toBe(2);
    await click(container.querySelector('button[aria-label="Refresh files"]')!);
    expect(reads()).toBe(3);
    const base = handler!;
    handler = (command, args) => command === "read_file_preview" ? Promise.reject(new Error("No such file or directory")) : base(command, args);
    await click(container.querySelector('button[aria-label="Refresh preview"]')!);
    expect(container.textContent).toContain("File no longer exists");
    await click([...container.querySelectorAll("button")].find((item) => item.textContent === "Close")!);
    expect(container.querySelector('section[aria-label="File preview"]')).toBeNull();
  });

  test("[ADR-0068.D7] Command-R keeps scroll and protects an unsaved preview until Reload", async () => {
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} previewHasUnsavedChanges />); }); await settle();
    await click(row("README.md")!);
    const scroll = container.querySelector<HTMLElement>('section[aria-label="File preview"] .overflow-auto')!;
    scroll.scrollTop = 24;
    const base = handler!;
    handler = (command, args) => command === "read_file_preview" ? { size: 10, binary: false, truncated: false, content: "New content" } : base(command, args);
    const event = new KeyboardEvent("keydown", { key: "r", metaKey: true, bubbles: true, cancelable: true });
    await act(async () => { container.querySelector('button[aria-label="Refresh preview"]')!.dispatchEvent(event); await flush(); });
    expect(event.defaultPrevented).toBe(true);
    expect(container.textContent).toContain("File changed on disk");
    expect(container.textContent).toContain("Hello");
    expect(container.textContent).not.toContain("New content");
    expect(scroll.scrollTop).toBe(24);
    await click([...container.querySelectorAll("button")].find((item) => item.textContent === "Reload")!);
    expect(container.textContent).toContain("New content");
    expect(scroll.scrollTop).toBe(24);
  });

  test("[ADR-0068.D7] focus refreshes stale tree and preview and reflects created and deleted files", async () => {
    let entries = [...tree[""].entries];
    const base = handler!;
    handler = (command, args) => command === "list_dir" && args?.relPath === "" ? { entries, hiddenCount: 0 } : base(command, args);
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} />); }); await settle();
    await click(row("README.md")!);
    const before = calls.length;
    await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle();
    expect(calls.slice(before)).toHaveLength(0);
    entries = [{ name: "new.txt", kind: "file", size: 0, ignored: false }];
    setSystemTime(Date.now() + 60_001);
    await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle();
    expect(row("new.txt")).not.toBeNull();
    expect(row("README.md")).toBeNull();
    expect(calls.slice(before).filter((call) => call.command === "read_file_preview")).toHaveLength(1);
  });

  test("[ADR-0060.D1] arrow keys move, expand and collapse; Enter opens a file", async () => {
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} />); });
    await settle();
    const key = async (element: Element, name: string) => { await act(async () => { element.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); await flush(); await flush(); }); };
    await act(async () => { row("src")!.focus(); });
    await key(row("src")!, "ArrowRight");
    expect(row("src")!.getAttribute("aria-expanded")).toBe("true");
    await key(row("src")!, "ArrowDown");
    expect(document.activeElement).toBe(row("src/main.ts"));
    await key(row("src/main.ts")!, "ArrowLeft");
    expect(document.activeElement).toBe(row("src"));
    await key(row("src")!, "ArrowLeft");
    expect(row("src")!.getAttribute("aria-expanded")).toBe("false");
    await key(row("src")!, "ArrowDown");
    await key(row("README.md")!, "Enter");
    expect(row("README.md")!.getAttribute("aria-selected")).toBe("true");
  });
});

describe("RightPanel", () => {
  test("[ADR-0076.D2] with a center-pane opener, the Files tab hands files over instead of opening right-panel tabs", async () => {
    const opened: string[] = [];
    await act(async () => { root.render(<RightPanel projectPath="/repo" sessionId={1} onOpenFile={(path) => opened.push(path)} />); }); await settle();
    const button = (text: string) => [...container.querySelectorAll("button")].find((entry) => entry.textContent === text)!;
    await click(container.querySelector('button[aria-label="New tab"]')!); await click(button("Files"));
    await click(row("README.md")!); await act(async () => { await new Promise((resolve) => setTimeout(resolve, 275)); }); await settle();
    expect(opened).toEqual(["README.md"]);
    expect([...container.querySelectorAll('[role="tab"]')].some((tab) => tab.textContent === "README.md")).toBe(false);
  });

  test("[ADR-0068.D1] [ADR-0068.D2] [ADR-0068.D6] picker opens files, previews replace and pinned tabs persist", async () => {
    const base = handler!;
    handler = (command, args) => command === "read_file_preview" && args?.relPath === "README.md" ? { size: 30, binary: false, truncated: false, content: "# Hello\n<script>bad()</script>" } : base(command, args);
    await act(async () => { root.render(<RightPanel projectPath="/repo" sessionId={1} />); }); await settle();
    const button = (text: string) => [...container.querySelectorAll("button")].find((entry) => entry.textContent === text)!;
    await click(container.querySelector('button[aria-label="New tab"]')!); await click(button("Files"));
    await click(row("README.md")!); await act(async () => { await new Promise((resolve) => setTimeout(resolve, 275)); }); await settle();
    const readme = button("README.md");
    expect(readme.className).toContain("italic");
    expect(container.querySelector("article h1")?.textContent).toBe("Hello");
    expect(container.querySelector("article script")).toBeNull();
    expect(container.querySelector('button[aria-label="Show raw"]')?.getAttribute("aria-pressed")).toBe("false");
    await click(container.querySelector('button[aria-label="Show raw"]')!);
    expect(container.querySelector('button[aria-label="Show preview"]')?.getAttribute("aria-pressed")).toBe("true");
    await click(button("Files")); await click(row("logo.png")!); await act(async () => { await new Promise((resolve) => setTimeout(resolve, 275)); }); await settle();
    expect([...container.querySelectorAll('[role="tab"]')].some((tab) => tab.textContent === "README.md")).toBe(false);
    expect(container.querySelector('button[aria-label="Show raw"], button[aria-label="Show preview"]')).toBeNull();
    await click(button("Files"));
    await act(async () => { row("README.md")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); await flush(); }); await settle();
    expect(button("README.md").className).not.toContain("italic");
    expect(container.querySelector('button[aria-label="Show preview"]')).not.toBeNull();
    await click(button("Files")); await click(row("logo.png")!); await act(async () => { await new Promise((resolve) => setTimeout(resolve, 275)); }); await settle();
    expect(button("README.md")).toBeTruthy();
  });
  test("[ADR-0068.D1] [ADR-0068.D2] singleton picker, keyboard reorder and close persist", async () => {
    await act(async () => { root.render(<RightPanel projectPath="/repo" sessionId={1} />); }); await settle();
    const byText = (text: string) => [...container.querySelectorAll("button")].find((entry) => entry.textContent === text)!;
    await click(container.querySelector('button[aria-label="New tab"]')!); await click(byText("Files"));
    await click(container.querySelector('button[aria-label="New tab"]')!);
    const fileButtons = [...container.querySelectorAll("button")].filter((entry) => entry.textContent === "Files");
    const pickerFiles = fileButtons[fileButtons.length - 1]!;
    await click(pickerFiles);
    expect([...container.querySelectorAll('[role="tab"]')].map((item) => item.textContent)).toEqual(["GitHub", "Files"]);
    await act(async () => { byText("Files").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true, cancelable: true })); await flush(); });
    expect([...container.querySelectorAll('[role="tab"]')].map((item) => item.textContent)).toEqual(["Files", "GitHub"]);
    const saved = JSON.parse(localStorage.getItem("bentobox:rightpanel:tabs:/repo")!);
    expect(saved.tabs.map((tab: { id: string }) => tab.id)).toEqual(["files", "list"]);
    const from = byText("GitHub").parentElement!;
    const to = byText("Files").parentElement!;
    await act(async () => { from.dispatchEvent(new Event("dragstart", { bubbles: true })); to.dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true })); });
    expect(to.className).toContain("border-primary");
    await act(async () => { to.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true })); await flush(); });
    expect([...container.querySelectorAll('[role="tab"]')].map((item) => item.textContent)).toEqual(["GitHub", "Files"]);
    expect(JSON.parse(localStorage.getItem("bentobox:rightpanel:tabs:/repo")!).tabs.map((tab: { id: string }) => tab.id)).toEqual(["list", "files"]);
    const event = new KeyboardEvent("keydown", { key: "w", metaKey: true, bubbles: true, cancelable: true });
    await act(async () => { byText("Files").dispatchEvent(event); await flush(); });
    expect(event.defaultPrevented).toBe(true);
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(1);
  });
  test("[ADR-0068.D6] relative Markdown links open file tabs", async () => {
    const base = handler!;
    handler = (command, args) => command === "read_file_preview" && args?.relPath === "README.md" ? { size: 30, binary: false, truncated: false, content: "[Open source](src/main.ts)" } : base(command, args);
    await act(async () => { root.render(<RightPanel projectPath="/repo" sessionId={1} />); }); await settle();
    await click(container.querySelector('button[aria-label="New tab"]')!);
    await click([...container.querySelectorAll("button")].find((entry) => entry.textContent === "Files")!);
    await click(row("README.md")!); await act(async () => { await new Promise((resolve) => setTimeout(resolve, 275)); }); await settle();
    await click(container.querySelector("article a")!);
    expect([...container.querySelectorAll('[role="tab"]')].some((tab) => tab.textContent === "main.ts")).toBe(true);
  });
  test("[ADR-0068.D3] switching sessions keeps the active GitHub content mounted without reads", async () => {
    const base = handler!;
    handler = (command, args) => {
      if (command === "gh_check_status") return { installed: true, authenticated: true };
      if (command === "settings_get_all") return {};
      if (command === "gh_list_issues") return [{ number: 17, title: "Shared issue", state: "OPEN", url: "https://github.com/a/b/issues/17" }];
      if (command === "gh_get_detail") return { number: 17, title: "Shared issue", state: "OPEN", url: "https://github.com/a/b/issues/17", body: "Shared body" };
      return base(command, args);
    };
    await act(async () => { root.render(<RightPanel projectPath="/repo" sessionId={1} />); }); await settle();
    await click([...container.querySelectorAll("button")].find((item) => item.textContent?.includes("Shared issue"))!);
    const reads = () => calls.filter((call) => ["gh_get_detail", "gh_list_issues", "gh_check_status"].includes(call.command)).length;
    const before = reads();
    await act(async () => { root.render(<RightPanel projectPath="/repo" sessionId={2} />); }); await settle();
    expect(reads()).toBe(before);
    expect(container.textContent).toContain("Shared body");
  });
  test("[ADR-0068.D1] saved order and overflow menu restore, middle-click closes", async () => {
    localStorage.setItem("bentobox:rightpanel:migrated:/repo", "1");
    localStorage.setItem("bentobox:rightpanel:tabs:/repo", JSON.stringify({ tabs: [{ id: "files", type: "files", params: {} }, { id: "list", type: "github-list", params: {} }], activeId: "files" }));
    await act(async () => { root.render(<RightPanel projectPath="/repo" sessionId={1} />); }); await settle();
    const tabs = () => [...container.querySelectorAll('[role="tab"]')];
    expect(tabs().map((item) => item.textContent)).toEqual(["Files", "GitHub"]);
    await click(container.querySelector('button[aria-label="List tabs"]')!);
    expect([...container.querySelectorAll("button")].filter((item) => item.textContent === "GitHub")).toHaveLength(2);
    const github = tabs()[1];
    await act(async () => { github.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true })); });
    expect(tabs().map((item) => item.textContent)).toEqual(["Files"]);
  });
  test("[ADR-0060.D1] switches between GitHub and Files and keeps both mounted", async () => {
    await act(async () => { root.render(<RightPanel projectPath="/repo" sessionId={1} />); });
    await settle();
    const button = (label: string) => Array.from(container.querySelectorAll("button")).find((b) => b.textContent === label)!;
    expect(button("GitHub").getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector('[data-feature="FILES-PANEL"]')).toBeNull();
    expect(calls.some((call) => call.command === "list_dir")).toBe(false);
    await click(container.querySelector('button[aria-label="New tab"]')!);
    await click(button("Files"));
    expect(button("Files").getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector('[data-feature="FILES-PANEL"]')?.parentElement?.hidden).toBe(false);
    expect(container.querySelector('input[aria-label="Search issues and pull requests"]')?.closest("[hidden]")).not.toBeNull();
    await click(button("GitHub"));
    expect(container.querySelector('[data-feature="FILES-PANEL"]')?.parentElement?.hidden).toBe(true);
    expect(container.querySelector('input[aria-label="Search issues and pull requests"]')?.closest("[hidden]")).toBeNull();
  });

  const contextMenu = async (element: Element) => { await act(async () => { element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })); await flush(); }); };
  const menuItem = (label: string) => Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((item) => item.textContent === label);
  const written: string[] = [];
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { written.push(text); } }, configurable: true });

  test("[ADR-0067.D1] right-click Add to chat context inserts @path for a file and @dir/ for a folder", async () => {
    const used: string[] = [];
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} onUseAsPrompt={(text) => used.push(text)} />); });
    await settle();
    await contextMenu(row("README.md")!);
    await click(menuItem("Add to chat context")!);
    await contextMenu(row("src")!);
    await click(menuItem("Add to chat context")!);
    expect(used).toEqual(["@README.md ", "@src/ "]);
  });

  test("[ADR-0067.D2] right-click copies the absolute path and the relative path", async () => {
    written.length = 0;
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} />); });
    await settle();
    await click(row("src")!);
    await contextMenu(row("src/main.ts")!);
    expect(menuItem("Add to chat context")).toBeUndefined();
    await click(menuItem("Copy path")!);
    await contextMenu(row("src/main.ts")!);
    await click(menuItem("Copy relative path")!);
    expect(written).toEqual(["/repo/src/main.ts", "src/main.ts"]);
  });

  test("[ADR-0067.D4] the preview shows line numbers", async () => {
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} />); });
    await settle();
    await click(row("README.md")!);
    await settle();
    expect(container.querySelector('section[aria-label="File preview"] [data-numbered]')).not.toBeNull();
  });

  test("[ADR-0067.D5] the preview is tall by default and Expand preview hides the tree until collapsed", async () => {
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} />); });
    await settle();
    await click(row("README.md")!);
    const section = container.querySelector('section[aria-label="File preview"]')!;
    expect(section.className).toContain("h-[60%]");
    await click(container.querySelector('button[aria-label="Expand preview"]')!);
    expect(container.querySelector('[role="tree"]')!.parentElement!.className).toContain("hidden");
    expect(section.className).toContain("flex-1");
    await click(container.querySelector('button[aria-label="Collapse preview"]')!);
    expect(container.querySelector('[role="tree"]')!.parentElement!.className).not.toContain("hidden");
  });
});

test("[ADR-0070.D5] JSON preview renders colored tokens", async () => {
  previews["settings.json"] = { size: 18, binary: false, truncated: false, content: '{"enabled": true}' };
  await act(async () => { root.render(<FilesPanel projectPath="/repo" filePath="settings.json" />); });
  for (let i = 0; i < 15 && !container.querySelector('[style*="--shiki-dark"]'); i++) await settle();
  const tokens = [...container.querySelectorAll<HTMLElement>('[style*="--shiki-dark"]')];
  expect(tokens.length).toBeGreaterThan(1);
  expect(new Set(tokens.map((token) => token.style.getPropertyValue("--shiki-dark"))).size).toBeGreaterThan(1);
});
