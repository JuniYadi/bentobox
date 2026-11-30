import { expect, test } from "bun:test";
import { searchHarnesses } from "./logic";
import type { ModelCatalog } from "../agent/api";

const catalog: ModelCatalog = { status: "ready", note: null, currentModel: "one", models: [{ id: "one", name: "First" }, { id: "two", name: "Second" }], effort: null };

test("[ADR-0032.D1] harness-name search counts only advertised model rows", () => {
  const groups = searchHarnesses([{ id: "alpha", name: "Alpha", catalog }], "ALPHA");
  expect(groups[0].count).toBe(2);
  expect(groups[0].rows.map((row) => row.model)).toEqual(["one", "two"]);
  expect(searchHarnesses([{ id: "alpha", name: "Alpha", catalog }], "default")[0].count).toBe(0);
});
