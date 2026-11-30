import { expect, test } from "bun:test";
import { favoriteRows } from "./logic";
import { favoriteTarget } from "./selection";
import type { ModelCatalog } from "../agent/api";

const unadvertised: ModelCatalog = { status: "unadvertised", note: null, currentModel: null, models: [], effort: null };
const favorite = { id: 1, harness: "a", model: "removed", effort: null, name: "Removed" };

test("[ADR-0032.D3] a favorite is stale and falls back when model selection is unadvertised", () => {
  expect(favoriteRows([{ id: "a", name: "Alpha", catalog: unadvertised }], [favorite])[0].stale).toBe(true);
  expect(favoriteTarget(favorite, unadvertised).kind).toBe("agent-default");
  expect(favoriteRows([{ id: "a", name: "Alpha", catalog: { ...unadvertised, status: "auth_required" } }], [favorite])[0].stale).toBe(false);
  const effortOnly: ModelCatalog = { ...unadvertised, effort: { configId: "thought", kind: "select", current: "minimal", options: [{ id: "minimal", name: "Minimal", description: null }] } };
  const validDefault = { ...favorite, model: null, effort: "minimal" };
  expect(favoriteRows([{ id: "a", name: "Alpha", catalog: effortOnly }], [validDefault])[0].stale).toBe(false);
  expect(favoriteTarget(validDefault, effortOnly).kind).toBe("favorite");
});
