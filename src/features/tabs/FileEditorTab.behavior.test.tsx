import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";

GlobalRegistrator.register();
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = await import("react-dom/client");
const { EditorView } = await import("@codemirror/view");
const { FileEditorTab, isMarkdownPath, languageFor } = await import("./FileEditorTab");

type Args = Record<string, unknown> | undefined;
let handler: (command: string, args?: Args) => unknown;
let calls: Array<{ command: string; args?: Args }> = [];
mock.module("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args?: Args) => { calls.push({ command, args }); return handler(command, args); },
}));

let container: HTMLDivElement;
let root: Root;
let dirtyStates: boolean[] = [];
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const button = (name: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === name) as HTMLButtonElement;
async function click(element: Element) { await act(async () => { element.dispatchEvent(new MouseEvent("click", { bubbles: true })); await flush(); await flush(); }); }
const view = () => EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
async function type(text: string) { await act(async () => { view().dispatch({ changes: { from: 0, insert: text } }); await flush(); }); }

async function mount(props: Partial<React.ComponentProps<typeof FileEditorTab>> = {}) {
  await act(async () => { root.render(<FileEditorTab root="/p" path="src/a.ts" onDirtyChange={(value) => dirtyStates.push(value)} {...props} />); await flush(); await flush(); });
}

beforeEach(() => {
  calls = []; dirtyStates = [];
  handler = (command) => {
    if (command === "read_file_editable") return { content: "const a = 1;\n", modifiedMs: 100, binary: false, tooLarge: false };
    if (command === "write_file") return 200;
    if (command === "read_file_head") return "const a = 0;\n";
    throw new Error(`unexpected ${command}`);
  };
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
afterAll(() => GlobalRegistrator.unregister());

describe("[ADR-0076.D3] editable file tab", () => {
  test("loads the file, marks edits as unsaved, and saves with the modification time it read", async () => {
    await mount();
    expect(view().state.doc.toString()).toBe("const a = 1;\n");
    expect(button("Save").disabled).toBe(true);
    await type("// hi\n");
    expect([...container.querySelectorAll('[role="status"]')].find((node) => node.textContent === "Unsaved changes")).toBeDefined();
    expect(dirtyStates[dirtyStates.length - 1]).toBe(true);
    await click(button("Save"));
    expect(calls.find((call) => call.command === "write_file")?.args).toEqual({ root: "/p", relPath: "src/a.ts", content: "// hi\nconst a = 1;\n", expectedModifiedMs: 100 });
    expect([...container.querySelectorAll('[role="status"]')].find((node) => node.textContent === "Unsaved changes")).toBeUndefined();
    expect(dirtyStates[dirtyStates.length - 1]).toBe(false);
    // A second save uses the time returned by the first one.
    await type("x");
    await click(button("Save"));
    expect(calls.filter((call) => call.command === "write_file")[1].args?.expectedModifiedMs).toBe(200);
  });

  test("a conflict asks before overwriting and does not write until the user chooses", async () => {
    handler = (command, args) => {
      if (command === "write_file") { if (args?.expectedModifiedMs !== null) throw new Error("conflict: the file changed on disk"); return 300; }
      if (command === "read_file_editable") return { content: "const a = 1;\n", modifiedMs: 100, binary: false, tooLarge: false };
      throw new Error(`unexpected ${command}`);
    };
    await mount();
    await type("mine ");
    await click(button("Save"));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("changed on disk");
    expect(dirtyStates[dirtyStates.length - 1]).toBe(true);
    await click(button("Overwrite"));
    expect(calls.filter((call) => call.command === "write_file").map((call) => call.args?.expectedModifiedMs)).toEqual([100, null]);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(dirtyStates[dirtyStates.length - 1]).toBe(false);
  });

  test("a failed save keeps the edits and says so", async () => {
    handler = (command) => { if (command === "write_file") throw new Error("permission denied"); return { content: "x", modifiedMs: 1, binary: false, tooLarge: false }; };
    await mount();
    await type("y");
    await click(button("Save"));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("permission denied");
    expect(view().state.doc.toString()).toBe("yx");
    expect(dirtyStates[dirtyStates.length - 1]).toBe(true);
  });

  test("binary and oversized files explain why they cannot be edited", async () => {
    handler = () => ({ content: "", modifiedMs: 1, binary: true, tooLarge: false });
    await mount();
    expect(container.textContent).toContain("binary");
    expect(container.querySelector(".cm-editor")).toBeNull();
    handler = () => ({ content: "", modifiedMs: 1, binary: false, tooLarge: true });
    await act(async () => { root.render(<FileEditorTab root="/p" path="src/b.ts" />); await flush(); await flush(); });
    expect(container.textContent).toContain("2 MiB");
  });

  test("an unreadable file shows the error", async () => {
    handler = () => { throw new Error("cannot open path"); };
    await mount();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("cannot open path");
  });
});

describe("[ADR-0076.D4] diff against HEAD", () => {
  test("the Diff toggle shows HEAD beside the working copy and keeps unsaved edits", async () => {
    await mount();
    await type("// edit\n");
    await click(button("Diff"));
    expect(calls.some((call) => call.command === "read_file_head" && call.args?.relPath === "src/a.ts")).toBe(true);
    const merge = container.querySelector(".cm-mergeView");
    expect(merge).not.toBeNull();
    const editors = container.querySelectorAll(".cm-editor");
    expect(editors).toHaveLength(2);
    const [a, b] = [...editors].map((node) => EditorView.findFromDOM(node as HTMLElement)!.state.doc.toString());
    expect(a).toBe("const a = 0;\n");
    expect(b).toBe("// edit\nconst a = 1;\n");
    await click(button("Edit"));
    expect(container.querySelector(".cm-mergeView")).toBeNull();
    expect(view().state.doc.toString()).toBe("// edit\nconst a = 1;\n");
  });

  test("an untracked file diffs against an empty committed version", async () => {
    handler = (command) => command === "read_file_head" ? null : { content: "new\n", modifiedMs: 1, binary: false, tooLarge: false };
    await mount();
    await click(button("Diff"));
    expect(EditorView.findFromDOM(container.querySelectorAll<HTMLElement>(".cm-editor")[0])!.state.doc.toString()).toBe("");
  });

  test("a diff request from outside opens the diff view", async () => {
    await mount({ diffRequest: 1 });
    expect(container.querySelector(".cm-mergeView")).not.toBeNull();
    expect(button("Diff").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("[ADR-0076.D7] syntax highlighting", () => {
  const spans = () => container.querySelectorAll(".cm-content .cm-line span").length;
  test("code files are tokenized into highlighted spans and plain text is not", async () => {
    handler = (command) => command === "read_file_editable" ? { content: "const a = 1; // note\nlet s = \"x\";\n", modifiedMs: 1, binary: false, tooLarge: false } : null;
    await mount();
    expect(spans()).toBeGreaterThanOrEqual(5);
    const classes = new Set([...container.querySelectorAll(".cm-content .cm-line span")].map((node) => node.className));
    expect(classes.size).toBeGreaterThanOrEqual(3);
    await act(async () => { root.render(<FileEditorTab root="/p" path="notes.txt" />); await flush(); await flush(); });
    expect(spans()).toBe(0);
  });

  test("known extensions get a language and unknown ones stay plain", () => {
    for (const path of ["a.ts", "a.tsx", "a.js", "a.json", "a.css", "a.html", "a.md", "a.rs", "a.py", "a.yml", "a.yaml", "Cargo.toml", "Cargo.lock", "bun.lock", "run.sh", ".zshrc"]) expect(languageFor(path).length, path).toBeGreaterThan(0);
    for (const path of ["a.txt", "LICENSE", "a.unknown"]) expect(languageFor(path), path).toEqual([]);
  });
});

describe("markdown preview", () => {
  test("detects markdown extensions", () => {
    for (const path of ["README.md", "docs/guide.markdown", "page.mdx", "NOTES.MD"]) expect(isMarkdownPath(path), path).toBe(true);
    for (const path of ["src/a.ts", "notes.txt", "README.md.bak"]) expect(isMarkdownPath(path), path).toBe(false);
  });

  test("opens markdown files in preview mode by default and toggles with Edit preserving unsaved changes", async () => {
    handler = (command) => {
      if (command === "read_file_editable") return { content: "# Hello\n\nSome **bold** text.\n", modifiedMs: 10, binary: false, tooLarge: false };
      if (command === "read_file_head") return "# Old\n";
      throw new Error(`unexpected ${command}`);
    };
    await mount({ path: "README.md" });
    expect(button("Preview").getAttribute("aria-pressed")).toBe("true");
    const preview = container.querySelector('[data-testid="file-markdown-preview"]');
    expect(preview).not.toBeNull();
    expect(preview?.querySelector("h1")?.textContent).toBe("Hello");
    expect(preview?.querySelector("strong")?.textContent).toBe("bold");
    expect(container.querySelector(".cm-editor")).toBeNull();

    await click(button("Edit"));
    expect(button("Edit").getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector('[data-testid="file-markdown-preview"]')).toBeNull();
    expect(view().state.doc.toString()).toBe("# Hello\n\nSome **bold** text.\n");

    await type("## Sub\n");
    await click(button("Preview"));
    expect(container.querySelector('[data-testid="file-markdown-preview"] h2')?.textContent).toBe("Sub");
    expect(dirtyStates[dirtyStates.length - 1]).toBe(true);
  });

  test("does not show Preview button for non-markdown files", async () => {
    await mount({ path: "src/a.ts" });
    expect(button("Preview")).toBeUndefined();
    expect(button("Edit").getAttribute("aria-pressed")).toBe("true");
  });
});
