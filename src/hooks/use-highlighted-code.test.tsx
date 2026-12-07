import { afterAll, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";

GlobalRegistrator.register();
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
mock.module("@/lib/highlighter", () => ({ loadHighlighter: async () => { throw new Error("grammar failed"); } }));
const { createRoot } = await import("react-dom/client");
const { useHighlightedCode } = await import("./use-highlighted-code");
afterAll(() => GlobalRegistrator.unregister());
test("[ADR-0070.D5] a grammar load failure leaves plain text with a notice", async () => {
  const node = document.createElement("div"); document.body.append(node);
  const root = createRoot(node);
  function Preview() { const { lines, notice } = useHighlightedCode('{"a":1}', "json"); return <div>{notice}<pre>{lines}</pre></div>; }
  await act(async () => { root.render(<Preview />); await Promise.resolve(); });
  expect(node.textContent).toContain("grammar failed");
  expect(node.querySelector("pre")?.textContent).toBe('{"a":1}');
  await act(async () => root.unmount()); node.remove();
});

test("[ADR-0070.D5] very large files remain readable without loading a grammar", async () => {
  const node = document.createElement("div"); document.body.append(node);
  const root = createRoot(node);
  const content = Array.from({ length: 20_001 }, (_, i) => `line ${i}`).join("\n");
  function Preview() { const { lines, notice } = useHighlightedCode(content, "json"); return <div>{notice}<span data-lines={lines.length} /></div>; }
  await act(async () => root.render(<Preview />));
  expect(node.textContent).toContain("over 20,000 lines");
  expect(node.querySelector("span")?.getAttribute("data-lines")).toBe("20001");
  await act(async () => root.unmount()); node.remove();
});
