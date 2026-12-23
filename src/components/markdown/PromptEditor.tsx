import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Annotation, EditorState, Prec, RangeSetBuilder } from "@codemirror/state";
import { Decoration, EditorView, drawSelection, ViewPlugin, keymap, placeholder as placeholderExt, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { tags } from "@lezer/highlight";

/** Markdown marker nodes that are hidden unless the caret is on the same line (live preview). */
const HIDDEN_MARKS = new Set(["EmphasisMark", "StrongEmphasisMark", "StrikethroughMark", "CodeMark", "HeaderMark", "QuoteMark"]);
const hidden = Decoration.replace({});
/** Marks transactions that mirror the `value` prop so they are not echoed back through onChange. */
const external = Annotation.define<boolean>();

function hideMarks(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { state } = view;
  const active = new Set<number>();
  for (const range of state.selection.ranges) {
    for (let n = state.doc.lineAt(range.from).number; n <= state.doc.lineAt(range.to).number; n++) active.add(n);
  }
  const ranges: [number, number][] = [];
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from, to,
      enter: (node) => {
        if (!HIDDEN_MARKS.has(node.name) || node.from === node.to) return;
        const first = state.doc.lineAt(node.from).number;
        const last = state.doc.lineAt(node.to).number;
        for (let n = first; n <= last; n++) if (active.has(n)) return;
        // Keep fenced code fences visible so blocks stay editable.
        if (node.name === "CodeMark" && state.doc.sliceString(node.from, node.to).startsWith("`") && node.to - node.from >= 3) return;
        // Header marks are followed by a space; hide it too.
        const end = node.name === "HeaderMark" || node.name === "QuoteMark" ? Math.min(node.to + 1, state.doc.length) : node.to;
        ranges.push([node.from, end]);
      },
    });
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let prev = -1;
  for (const [from, to] of ranges) {
    if (from < prev) continue;
    builder.add(from, to, hidden);
    prev = to;
  }
  return builder.finish();
}

const livePreview = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = hideMarks(view); }
  update(update: ViewUpdate) {
    if (update.docChanged || update.selectionSet || update.viewportChanged) this.decorations = hideMarks(update.view);
  }
}, { decorations: (plugin) => plugin.decorations });

const highlight = HighlightStyle.define([
  { tag: tags.strong, fontWeight: "600" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.heading1, fontWeight: "700", fontSize: "1.25em" },
  { tag: tags.heading2, fontWeight: "700", fontSize: "1.15em" },
  { tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6], fontWeight: "600" },
  { tag: tags.monospace, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", backgroundColor: "color-mix(in srgb, currentColor 12%, transparent)", borderRadius: "3px" },
  { tag: tags.link, textDecoration: "underline" },
  { tag: tags.url, opacity: "0.6" },
  { tag: tags.quote, opacity: "0.7" },
]);

const theme = EditorView.theme({
  "&": { backgroundColor: "transparent", fontSize: "0.875rem", maxHeight: "16rem" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "1.5", overflow: "auto" },
  ".cm-content": { minHeight: "4rem", padding: "0.5rem 0.75rem", caretColor: "currentColor" },
  ".cm-line": { padding: "0" },
  ".cm-placeholder": { opacity: "0.6" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "currentColor" },
});

export interface PromptEditorHandle {
  focus(): void;
  setSelection(position: number): void;
}

export interface PromptEditorProps {
  value: string;
  onChange: (value: string, caret: number) => void;
  onCaret: (caret: number) => void;
  /** Return true when the key was handled (Enter/Tab/Escape/arrows). Not called while composing. */
  onKey: (key: "Enter" | "Tab" | "Escape" | "ArrowUp" | "ArrowDown") => boolean;
  /** Return true when the paste event was handled (e.g. files/images) to skip default text paste. */
  onPaste?: (event: ClipboardEvent) => boolean;
  placeholder?: string;
  ariaLabel?: string;
}

/** @adr ADR-0054.D1 — single seamless Markdown surface (CodeMirror 6 live preview), replacing Write/Preview tabs. */
export const PromptEditor = forwardRef<PromptEditorHandle, PromptEditorProps>(function PromptEditor(props, ref) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef(props);
  latest.current = props;

  useImperativeHandle(ref, () => ({
    focus: () => view.current?.focus(),
    setSelection: (position) => view.current?.dispatch({ selection: { anchor: Math.min(position, view.current.state.doc.length) } }),
  }), []);

  useEffect(() => {
    const KEYS = ["Enter", "Tab", "Escape", "ArrowUp", "ArrowDown"] as const;
    // domEventHandlers (not keymap) so WebKit IME confirmation (keyCode 229) and composition never trigger send/autocomplete.
    const keyHandler = EditorView.domEventHandlers({
      keydown(event, editor) {
        const name = KEYS.find((candidate) => candidate === event.key);
        if (!name || event.isComposing || event.keyCode === 229 || editor.composing) return false;
        if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
        if (!latest.current.onKey(name)) return false;
        event.preventDefault();
        return true;
      },
      paste(event) {
        if (!latest.current.onPaste?.(event)) return false;
        event.preventDefault();
        return true;
      },
    });
    const state = EditorState.create({
      doc: latest.current.value,
      extensions: [
        history(),
        markdown({ base: markdownLanguage }),
        syntaxHighlighting(highlight),
        livePreview,
        drawSelection(),
        EditorView.lineWrapping,
        theme,
        placeholderExt(latest.current.placeholder ?? ""),
        EditorView.contentAttributes.of({ "aria-label": latest.current.ariaLabel ?? "Prompt", "aria-multiline": "true", role: "textbox", tabindex: "0" }),
        Prec.highest(keyHandler),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of((update) => {
          const caret = update.state.selection.main.head;
          if (update.transactions.some((tr) => tr.annotation(external))) return;
          if (update.docChanged) latest.current.onChange(update.state.doc.toString(), caret);
          else if (update.selectionSet) latest.current.onCaret(caret);
        }),
      ],
    });
    const editor = new EditorView({ state, parent: host.current! });
    view.current = editor;
    return () => { editor.destroy(); view.current = null; };
  }, []);

  // Sync external value changes (draft switch, route removal, autocomplete) without echoing back.
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const current = editor.state.doc.toString();
    if (current !== props.value) {
      editor.dispatch({ changes: { from: 0, to: current.length, insert: props.value }, selection: { anchor: props.value.length }, annotations: external.of(true) });
    }
  }, [props.value]);

  return <div ref={host} data-feature="PROMPT-EDITOR" data-placeholder={props.placeholder} />;
});
