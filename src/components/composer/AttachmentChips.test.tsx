import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { AttachmentChips as ChipsType } from "./AttachmentChips";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let AttachmentChips: typeof ChipsType;
let createRoot: typeof import("react-dom/client").createRoot;
beforeAll(async () => { GlobalRegistrator.register({ url: "http://localhost/" }); ({ createRoot } = await import("react-dom/client")); ({ AttachmentChips } = await import("./AttachmentChips")); });
afterAll(async () => { await GlobalRegistrator.unregister(); });

async function render(element: React.ReactElement) {
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  return { container, unmount: () => act(async () => root.unmount()) };
}

test("[ADR-0058.D2] AttachmentChips renders nothing without paths", async () => {
  const view = await render(<AttachmentChips paths={[]} />);
  expect(view.container.innerHTML).toBe("");
  await view.unmount();
});

test("[ADR-0058.D2] AttachmentChips labels each chip by base name with the full path as title", async () => {
  const view = await render(<AttachmentChips paths={["/a/b/report.pdf", "C:\\x\\pic.png"]} />);
  const group = view.container.querySelector('[aria-label="Attachments"]');
  expect(group?.getAttribute("data-feature")).toBe("CHAT-ATTACH");
  expect(Array.from(view.container.querySelectorAll('[data-slot="attachment-title"]')).map((n) => n.textContent)).toEqual(["report.pdf", "pic.png"]);
  expect(view.container.querySelector('[title="/a/b/report.pdf"]')).not.toBeNull();
  expect(view.container.querySelectorAll('[role="listitem"]')).toHaveLength(2);
  await view.unmount();
});

test("[ADR-0058.D2] AttachmentChips remove button is named and reports the path", async () => {
  const onRemove = mock((_path: string) => {});
  const view = await render(<AttachmentChips paths={["/a/one.ts", "/a/two.md"]} onRemove={onRemove} />);
  const button = view.container.querySelector<HTMLButtonElement>('button[aria-label="Remove two.md"]')!;
  expect(button.type).toBe("button");
  await act(async () => button.click());
  expect(onRemove).toHaveBeenCalledWith("/a/two.md");
  expect(onRemove).toHaveBeenCalledTimes(1);
  await view.unmount();
});

test("[ADR-0096.D3] [UC-CHAT-11.S3] a paste chip opens its text and can return it to the editor", async () => {
  const { inlineEntry } = await import("../../features/session/pastes");
  const entry = inlineEntry("first\nsecond");
  const onEdit = mock((_entry: string, _text: string) => {});
  const view = await render(<AttachmentChips paths={[entry]} onEditPaste={onEdit} />);
  await act(async () => view.container.querySelector<HTMLButtonElement>("button")!.click());
  const dialog = document.querySelector('[aria-label="Pasted text preview"]')!;
  expect(dialog.querySelector("pre")?.textContent).toBe("first\nsecond");
  await act(async () => Array.from(dialog.querySelectorAll("button")).find((b) => b.textContent === "Edit as text")!.click());
  expect(onEdit).toHaveBeenCalledWith(entry, "first\nsecond");
  await view.unmount();
});
