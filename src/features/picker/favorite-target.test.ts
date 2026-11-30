import { expect, test } from "bun:test";
import { favoriteTarget } from "./selection";
import type { ModelCatalog } from "../agent/api";

const catalog: ModelCatalog = { status: "ready", note: null, currentModel: "agent-default", models: [{ id: "agent-default", name: "Default" }], effort: { configId: "effort", kind: "select", current: null, options: [{ id: "low", name: "Low", description: null }] } };

test("[ADR-0032.D3] stale favorites resolve to an explicit agent-default target", () => {
  const favorite = { id: 1, harness: "a", model: "removed", effort: "low", name: "Removed" };
  expect(favoriteTarget(favorite, catalog)).toEqual({ kind: "agent-default", model: "agent-default", effort: null });
  expect(favoriteTarget({ ...favorite, model: "agent-default", effort: "removed" }, catalog)).toEqual({ kind: "agent-default", model: "agent-default", effort: null });
  expect(favoriteTarget({ ...favorite, model: "agent-default" }, catalog)).toEqual({ kind: "favorite", model: "agent-default", effort: "low" });
});
