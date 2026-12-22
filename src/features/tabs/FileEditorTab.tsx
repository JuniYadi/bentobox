import * as React from "react";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { json } from "@codemirror/lang-json";
import { rust } from "@codemirror/lang-rust";
import { python } from "@codemirror/lang-python";
import { yaml } from "@codemirror/lang-yaml";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { javascript } from "@codemirror/lang-javascript";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { markdown } from "@codemirror/lang-markdown";
import { MergeView } from "@codemirror/merge";
import { tags } from "@lezer/highlight";
import { readFileEditable, readFileHead, writeFile } from "../files/api";
import { routeFileLink } from "../files/links";
import { useFileWrap } from "../files/useFileWrap";
import { Markdown } from "../../components/markdown/Markdown";

const highlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.definitionKeyword, tags.controlKeyword, tags.moduleKeyword, tags.modifier, tags.self], color: "var(--code-keyword)" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: "var(--muted-foreground)", fontStyle: "italic" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.character, tags.attributeValue], color: "var(--code-string)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.unit], color: "var(--code-number)" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.macroName], color: "var(--code-function)" },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.tagName, tags.standard(tags.tagName)], color: "var(--code-type)" },
  { tag: [tags.propertyName, tags.attributeName, tags.labelName, tags.definition(tags.propertyName)], color: "var(--code-property)" },
  { tag: [tags.operator, tags.punctuation, tags.meta, tags.processingInstruction, tags.angleBracket], color: "var(--code-meta)" },
  { tag: tags.heading, color: "var(--code-function)", fontWeight: "700" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: [tags.link, tags.url], color: "var(--code-function)", textDecoration: "underline" },
  { tag: tags.invalid, color: "var(--destructive, red)" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "transparent", color: "inherit" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)", fontSize: "0.8125rem", lineHeight: "1.55", overflow: "auto" },
  ".cm-content": { caretColor: "currentColor" },
  ".cm-gutters": { backgroundColor: "transparent", color: "var(--muted-foreground)", border: "none" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "transparent" },
  ".cm-mergeView": { height: "100%", overflow: "auto" },
});

const wrap80Theme = EditorView.theme({
  ".cm-line": { maxWidth: "80ch" },
});

/** Language support by file name; unknown types stay plain text. @adr ADR-0076.D7 */
export function languageFor(path: string): Extension[] {
  const name = (path.split("/").pop() ?? "").toLowerCase();
  switch (name.includes(".") ? name.split(".").pop() : name) {
    case "ts": case "tsx": case "mts": case "cts": return [javascript({ jsx: true, typescript: true })];
    case "js": case "jsx": case "mjs": case "cjs": return [javascript({ jsx: true })];
    case "json": case "jsonc": case "webmanifest": return [json()];
    case "css": return [css()];
    case "html": case "htm": case "svg": case "xml": return [html()];
    case "md": case "markdown": case "mdx": return [markdown()];
    case "rs": return [rust()];
    case "py": case "pyi": return [python()];
    case "yml": case "yaml": return [yaml()];
    case "toml": case "lock": return name.endsWith("bun.lock") ? [json()] : [StreamLanguage.define(toml)];
    case "sh": case "bash": case "zsh": case "bashrc": case "zshrc": return [StreamLanguage.define(shell)];
    default: return [];
  }
}

/** True for Markdown files that support rendered preview in the editor tab. @adr ADR-0076.D3 */
export function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown|mdx)$/i.test(path);
}

type Load = { status: "loading" } | { status: "error"; message: string } | { status: "binary" } | { status: "large" } | { status: "ready" };
type Mode = "preview" | "edit" | "diff";

export interface FileEditorTabProps {
  root: string;
  path: string;
  /** Called when the file has (or no longer has) unsaved changes. */
  onDirtyChange?: (dirty: boolean) => void;
  /** Increases to ask the tab to show the diff against HEAD. */
  diffRequest?: number;
}

/**
 * A center-pane file tab: edit and save a text file, or compare it with HEAD.
 * @adr ADR-0076.D3
 * @adr ADR-0076.D4
 */
export function FileEditorTab({ root, path, onDirtyChange, diffRequest = 0 }: FileEditorTabProps) {
  const host = React.useRef<HTMLDivElement>(null);
  const editor = React.useRef<EditorView | null>(null);
  const merge = React.useRef<MergeView | null>(null);
  const text = React.useRef("");
  const saved = React.useRef({ content: "", modifiedMs: 0 });
  const isMarkdown = isMarkdownPath(path);
  const [load, setLoad] = React.useState<Load>({ status: "loading" });
  const [mode, setMode] = React.useState<Mode>(() => (isMarkdown ? "preview" : "edit"));
  const [head, setHead] = React.useState<{ status: "loading" } | { status: "ready"; text: string | null } | { status: "error"; message: string }>({ status: "loading" });
  const [dirty, setDirty] = React.useState(false);
  const [conflict, setConflict] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const fileWrap = useFileWrap();
  const dirtyCallback = React.useRef(onDirtyChange);
  dirtyCallback.current = onDirtyChange;
  const generation = React.useRef(0);

  const setDirtyState = React.useCallback((value: boolean) => { setDirty(value); dirtyCallback.current?.(value); }, []);
  const track = React.useCallback((doc: string) => { text.current = doc; setDirtyState(doc !== saved.current.content); }, [setDirtyState]);

  const reload = React.useCallback(async () => {
    const mine = ++generation.current;
    setLoad({ status: "loading" }); setConflict(false); setNotice(null);
    try {
      const file = await readFileEditable(root, path);
      if (mine !== generation.current) return;
      if (file.binary) { setLoad({ status: "binary" }); return; }
      if (file.tooLarge) { setLoad({ status: "large" }); return; }
      saved.current = { content: file.content, modifiedMs: file.modifiedMs };
      text.current = file.content;
      setDirtyState(false);
      setLoad({ status: "ready" });
    } catch (reason) {
      if (mine === generation.current) setLoad({ status: "error", message: String(reason) });
    }
  }, [root, path, setDirtyState]);

  React.useEffect(() => { void reload(); return () => { generation.current++; }; }, [reload]);

  const save = React.useCallback(async (force = false) => {
    if (text.current === saved.current.content && !force) return;
    const content = text.current;
    setSaving(true); setNotice(null);
    try {
      const modifiedMs = await writeFile(root, path, content, force ? null : saved.current.modifiedMs);
      saved.current = { content, modifiedMs };
      setConflict(false);
      setDirtyState(text.current !== content);
      window.dispatchEvent(new CustomEvent("bentobox-refresh-file-previews", { detail: root }));
    } catch (reason) {
      const message = String(reason);
      if (message.replace(/^Error: /, "").startsWith("conflict:")) setConflict(true);
      else setNotice(`Could not save: ${message}`);
    } finally { setSaving(false); }
  }, [root, path, setDirtyState]);
  const saveRef = React.useRef(save);
  saveRef.current = save;

  // Ask for the diff (e.g. from an agent's changed-files list).
  React.useEffect(() => { if (diffRequest > 0) setMode("diff"); }, [diffRequest]);

  // The committed version is fetched whenever the diff is shown.
  React.useEffect(() => {
    if (mode !== "diff" || load.status !== "ready") return;
    let current = true;
    setHead({ status: "loading" });
    readFileHead(root, path).then((value) => { if (current) setHead({ status: "ready", text: value }); }, (reason) => { if (current) setHead({ status: "error", message: String(reason) }); });
    return () => { current = false; };
  }, [mode, load.status, root, path]);

  React.useEffect(() => {
    const parent = host.current;
    if (!parent || load.status !== "ready" || mode === "preview") return;
    const wrapExtensions: Extension[] = fileWrap ? [EditorView.lineWrapping, wrap80Theme] : [];
    const shared: Extension[] = [
      lineNumbers(), history(), syntaxHighlighting(highlight), theme, ...wrapExtensions, ...languageFor(path),
      keymap.of([{ key: "Mod-s", run: () => { void saveRef.current(); return true; } }, indentWithTab, ...defaultKeymap, ...historyKeymap]),
      EditorView.updateListener.of((update) => { if (update.docChanged) track(update.state.doc.toString()); }),
    ];
    if (mode === "edit") {
      const view = new EditorView({ parent, state: EditorState.create({ doc: text.current, extensions: shared }) });
      editor.current = view;
      return () => { view.destroy(); editor.current = null; };
    }
    if (head.status !== "ready") return;
    const readOnly = [EditorState.readOnly.of(true), EditorView.editable.of(false), theme, ...wrapExtensions, ...languageFor(path), syntaxHighlighting(highlight)];
    const view = new MergeView({ parent, a: { doc: head.text ?? "", extensions: readOnly }, b: { doc: text.current, extensions: shared }, highlightChanges: true, gutter: true });
    merge.current = view;
    return () => { view.destroy(); merge.current = null; };
  }, [load.status, mode, head, path, track, fileWrap]);

  const toggle = (next: Mode) => {
    if (next === mode) return;
    if (editor.current) text.current = editor.current.state.doc.toString();
    if (merge.current) text.current = merge.current.b.state.doc.toString();
    setMode(next);
  };

  const resolveRelativeLink = React.useCallback((href: string) => {
    if (/^(?:[a-z]+:|\/|#)/i.test(href)) return false;
    const parts = path.split("/").slice(0, -1);
    for (const part of href.split(/[?#]/)[0].split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (!parts.length) return true;
        parts.pop();
      } else {
        parts.push(part);
      }
    }
    return routeFileLink(parts.join("/"));
  }, [path]);

  const name = path.split("/").pop() ?? path;
  const showPreview = load.status === "ready" && mode === "preview";
  const body = load.status === "loading" ? <p role="status" className="p-4 text-sm text-muted-foreground">Loading {name}…</p>
    : load.status === "error" ? <p role="alert" className="p-4 text-sm text-destructive">Could not open {path}: {load.message}</p>
    : load.status === "binary" ? <p className="p-4 text-sm text-muted-foreground">{name} is a binary or non-UTF-8 file and cannot be edited here.</p>
    : load.status === "large" ? <p className="p-4 text-sm text-muted-foreground">{name} is larger than 2 MiB and cannot be edited here.</p>
    : mode === "diff" && head.status === "loading" ? <p role="status" className="p-4 text-sm text-muted-foreground">Loading the committed version…</p>
    : mode === "diff" && head.status === "error" ? <p role="alert" className="p-4 text-sm text-destructive">Could not read the committed version: {head.message}</p>
    : null;

  return <section aria-label={`File ${path}`} className="flex min-h-0 min-w-0 flex-1 flex-col">
    <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs">
      <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground" title={path}>{path}{dirty && <span role="status" className="ml-2 rounded bg-warning/20 px-1.5 py-0.5 font-sans text-foreground">Unsaved changes</span>}</span>
      {load.status === "ready" && <>
        <div role="group" aria-label="File view" className="flex overflow-hidden rounded border">
          {isMarkdown && <button type="button" aria-pressed={mode === "preview"} className={`px-2 py-0.5 ${mode === "preview" ? "bg-accent text-accent-foreground" : "text-muted-foreground"}`} onClick={() => toggle("preview")}>Preview</button>}
          <button type="button" aria-pressed={mode === "edit"} className={`px-2 py-0.5 ${mode === "edit" ? "bg-accent text-accent-foreground" : "text-muted-foreground"}`} onClick={() => toggle("edit")}>Edit</button>
          <button type="button" aria-pressed={mode === "diff"} className={`px-2 py-0.5 ${mode === "diff" ? "bg-accent text-accent-foreground" : "text-muted-foreground"}`} onClick={() => toggle("diff")}>Diff</button>
        </div>
        <button type="button" disabled={!dirty || saving} className="rounded border px-2 py-0.5 disabled:opacity-50" onClick={() => void save()}>{saving ? "Saving…" : "Save"}</button>
      </>}
    </div>
    {conflict && <div role="alert" className="flex items-center gap-2 border-b bg-muted/60 px-3 py-1.5 text-xs">
      <span className="flex-1">This file changed on disk since you opened it.</span>
      <button type="button" className="rounded border px-2 py-0.5" onClick={() => void save(true)}>Overwrite</button>
      <button type="button" className="rounded border px-2 py-0.5" onClick={() => void reload()}>Discard mine and reload</button>
    </div>}
    {notice && <p role="alert" className="border-b px-3 py-1.5 text-xs text-destructive">{notice}</p>}
    {body}
    {showPreview && (
      <div data-testid="file-markdown-preview" className="min-h-0 flex-1 overflow-auto px-6 py-4">
        <Markdown source={text.current} onOpenLink={resolveRelativeLink} />
      </div>
    )}
    <div ref={host} data-testid="file-editor-host" className={`min-h-0 flex-1 overflow-hidden ${load.status === "ready" && !body && !showPreview ? "" : "hidden"}`} />
  </section>;
}
