import { afterAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";

GlobalRegistrator.register();
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
const { ChangedFiles } = await import("./ChangedFiles");
afterAll(() => GlobalRegistrator.unregister());

test("[ADR-0076.D4] each changed file can be opened as a diff tab", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<ChangedFiles files={[{ path: "src/a.ts", additions: 1, deletions: 0, diff: "", diffUnavailable: true }, { path: "b.md", additions: 0, deletions: 2, diff: "", diffUnavailable: true }]} />));
  const opened: string[] = [];
  window.addEventListener("bentobox-open-diff", (event) => opened.push((event as CustomEvent<string>).detail));
  const buttons = [...container.querySelectorAll("button")].filter((item) => item.textContent === "Open diff in tab");
  expect(buttons).toHaveLength(2);
  await act(async () => buttons[1].click());
  await act(async () => buttons[0].click());
  expect(opened).toEqual(["b.md", "src/a.ts"]);
  await act(async () => root.unmount());
});
