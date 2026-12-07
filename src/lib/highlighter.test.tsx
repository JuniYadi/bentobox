import { expect, test } from "bun:test";
import { loadHighlighter } from "./highlighter";

 test("[ADR-0070.D5] JSON produces distinct colored tokens", async () => {
  const highlighter = await loadHighlighter("json");
  expect(highlighter).not.toBeNull();
  const tokens = highlighter!.highlight('{"answer": 42}').lines[0];
  expect(new Set(tokens.map((token) => token.props.style["--shiki-dark"])).size).toBeGreaterThan(1);
});
