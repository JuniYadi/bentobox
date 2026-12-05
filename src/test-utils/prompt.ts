import { EditorView } from "@codemirror/view";

/** @adr ADR-0054.D1 */
export const PROMPT_SELECTOR = '[data-feature="PROMPT-EDITOR"] .cm-content';

/** @adr ADR-0054.D1 */
export function promptElement(root: ParentNode = document): HTMLElement | null {
  return root.querySelector<HTMLElement>(PROMPT_SELECTOR);
}

function promptView(root: ParentNode): EditorView {
  const el = promptElement(root);
  const view = el && EditorView.findFromDOM(el.closest(".cm-editor") as HTMLElement);
  if (!view) throw new Error("Prompt editor not mounted");
  return view;
}

/** Current prompt text, or undefined when the editor is not mounted. */
/** @adr ADR-0054.D1 */
export function promptValue(root: ParentNode = document): string | undefined {
  const el = promptElement(root);
  if (!el) return undefined;
  return promptView(root).state.doc.toString();
}

/** Replaces the prompt text through the editor, as typing would. Wrap in act(). */
/** @adr ADR-0054.D1 */
export function setPrompt(root: ParentNode, value: string): void {
  const view = promptView(root);
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, selection: { anchor: value.length } });
}
