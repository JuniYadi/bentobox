import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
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
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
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

  test("[ADR-0060.D1] the tab refreshes the root and expanded folders when it becomes active", async () => {
    localStorage.setItem("bentobox:files:/repo:1:expanded", JSON.stringify(["src"]));
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} active={false} />); });
    await settle();
    const before = listCalls().length;
    await act(async () => { root.render(<FilesPanel projectPath="/repo" sessionId={1} active />); });
    await settle();
    expect(listCalls().slice(before).map((args) => args?.relPath).sort()).toEqual(["", "src"]);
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
  test("[ADR-0060.D1] switches between GitHub and Files and keeps both mounted", async () => {
    await act(async () => { root.render(<RightPanel projectPath="/repo" sessionId={1} />); });
    await settle();
    const nav = container.querySelector('nav[aria-label="Right panel"]')!;
    const button = (label: string) => Array.from(nav.querySelectorAll("button")).find((b) => b.textContent === label)!;
    expect(button("GitHub").getAttribute("aria-current")).toBe("page");
    expect(container.querySelector('[data-feature="FILES-PANEL"]')).toBeNull();
    expect(calls.some((call) => call.command === "list_dir")).toBe(false);
    await click(button("Files"));
    expect(button("Files").getAttribute("aria-current")).toBe("page");
    expect(container.querySelector('[data-feature="FILES-PANEL"]')?.parentElement?.hidden).toBe(false);
    expect(container.querySelector('button[aria-label="New GitHub tab"]')?.closest("[hidden]")).not.toBeNull();
    await click(button("GitHub"));
    expect(container.querySelector('[data-feature="FILES-PANEL"]')?.parentElement?.hidden).toBe(true);
    expect(container.querySelector('button[aria-label="New GitHub tab"]')?.closest("[hidden]")).toBeNull();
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
