import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost/" });
import { afterAll, expect, test } from "bun:test";
import { act } from "react";
import { EditorView } from "@codemirror/view";
import { createRoot } from "react-dom/client";
import { PromptEditor } from "./PromptEditor";
import { promptValue, setPrompt } from "../../test-utils/prompt";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0054.D1] live preview hides markdown marks off the caret line and reports edits once", async () => {
  const changes: string[] = [];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (value: string) => act(async () => root.render(<PromptEditor value={value} onChange={(v) => changes.push(v)} onCaret={() => {}} onKey={() => false} />));
  await render("first line\n\n**bold** text");
  const text = () => container.querySelector(".cm-content")!.textContent;
  // Caret starts on the first line, so the marks on the last line are hidden.
  expect(text()).toContain("bold");
  expect(text()).not.toContain("**");
  await act(async () => { setPrompt(container, "plain\n\n**bold**\n\nlast"); });
  expect(promptValue(container)).toBe("plain\n\n**bold**\n\nlast");
  expect(changes).toEqual(["plain\n\n**bold**\n\nlast"]);
  // Prop-driven updates are not echoed back.
  await render("from parent");
  expect(promptValue(container)).toBe("from parent");
  expect(changes).toHaveLength(1);
  await act(async () => root.unmount());
});

test("[ADR-0054.D1] draws its own caret layer so an empty placeholder editor never shows the native caret on the border", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<PromptEditor value="" placeholder="Describe the goal…" onChange={() => {}} onCaret={() => {}} onKey={() => false} />));
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
  await act(async () => { view.focus(); });
  expect(container.querySelector(".cm-selectionLayer")).not.toBeNull();
  expect(container.querySelector(".cm-cursorLayer")).not.toBeNull();
  expect(container.querySelector(".cm-placeholder")).not.toBeNull();
  await act(async () => root.unmount());
});
