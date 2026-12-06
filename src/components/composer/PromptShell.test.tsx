import { afterAll, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { renderToStaticMarkup } from "react-dom/server";
import type { PromptShell as ShellType } from "./PromptShell";

let PromptShell: typeof ShellType;
beforeAll(async () => { GlobalRegistrator.register({ url: "http://localhost/" }); ({ PromptShell } = await import("./PromptShell")); });
afterAll(async () => { await GlobalRegistrator.unregister(); });

test("[ADR-0058.D2] PromptShell renders every provided slot in its region", () => {
  const html = renderToStaticMarkup(<PromptShell editor={<i>ed</i>} attachments={<i>att</i>} notices={<i>note</i>} toolbar={<i>tool</i>} submit={<i>go</i>} />);
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const [slot, text] of [["editor", "ed"], ["attachments", "att"], ["notices", "note"], ["tools", "tool"], ["submit", "go"]]) expect(doc.querySelector(`[data-slot="prompt-input-${slot}"]`)?.textContent).toBe(text);
});

test("[ADR-0058.D2] PromptShell omits empty optional regions", () => {
  const doc = new DOMParser().parseFromString(renderToStaticMarkup(<PromptShell editor={<i>ed</i>} />), "text/html");
  expect(doc.querySelector('[data-slot="prompt-input-editor"]')).not.toBeNull();
  for (const slot of ["attachments", "notices", "toolbar", "submit"]) expect(doc.querySelector(`[data-slot="prompt-input-${slot}"]`)).toBeNull();
});

test("[ADR-0058.D2] PromptShell renders the toolbar without a submit slot", () => {
  const doc = new DOMParser().parseFromString(renderToStaticMarkup(<PromptShell editor={null} toolbar={<i>t</i>} />), "text/html");
  expect(doc.querySelector('[data-slot="prompt-input-tools"]')?.textContent).toBe("t");
  expect(doc.querySelector('[data-slot="prompt-input-submit"]')).toBeNull();
});
