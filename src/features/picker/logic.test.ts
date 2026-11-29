import { expect, mock, test } from "bun:test";
import type { ModelCatalog } from "../agent/api";
import { commitFavorite, computeFlyoutPosition, effortChoices, favoriteRows, liveFavoriteAdvertised, pickerRows, retainEffort, searchHarnesses } from "./logic";

const catalog: ModelCatalog = { status: "ready", note: null, currentModel: null, models: [{ id: "one", name: "First" }, { id: "two", name: "Second" }], effort: { configId: "thought", kind: "select", current: null, options: [{ id: "minimal", name: "Minimal", description: "Fast" }, { id: "xhigh", name: "Extra high", description: null }] } };
const harnesses = [{ id: "a", name: "Alpha", catalog }, { id: "b", name: "Beta", catalog: { ...catalog, models: [{ id: "three", name: "First other" }] } }];

test("[ADR-0024.D1] searches and groups matches across harnesses", () => {
  const groups = searchHarnesses(harnesses, "first");
  expect(groups.map((group) => [group.harness.id, group.count, group.rows.map((row) => row.model)])).toEqual([["a", 1, ["one"]], ["b", 1, ["three"]]]);
});

test("[ADR-0024.D1] effort choices exactly follow advertised options and retention", () => {
  expect(effortChoices(catalog.effort).map((item) => item.id)).toEqual([null, "minimal", "xhigh"]);
  expect(effortChoices(null)).toEqual([]);
  expect(retainEffort("xhigh", catalog.effort)).toBe("xhigh");
  expect(retainEffort("other", catalog.effort)).toBeNull();
  expect(retainEffort("xhigh", null)).toBeNull();
});

test("[ADR-0022.D1] an effort catalog remains usable when model selection is unadvertised", () => {
  const effortOnly = { ...catalog, status: "unadvertised" as const, models: [] };
  expect(pickerRows({ id: "a", name: "Alpha", catalog: effortOnly }, []).map((row) => row.name)).toEqual(["Default model"]);
  expect(effortChoices(effortOnly.effort).map((option) => option.id)).toEqual([null, "minimal", "xhigh"]);
});

test("[ADR-0024.D2] favorites remain selectable rows when model or effort is stale", () => {
  const favorites = [{ id: 1, harness: "a", model: "old", effort: "minimal", name: "Old" }, { id: 2, harness: "a", model: "one", effort: "old", name: "First" }];
  expect(favoriteRows(harnesses, favorites).map((row) => [row.model, row.effort, row.stale])).toEqual([["old", "minimal", true], ["one", "old", true]]);
  expect(pickerRows(harnesses[0], favorites).map((row) => row.name)).toEqual(["Default model", "Old", "First", "First", "Second"]);
  expect(favoriteRows([{ ...harnesses[0], catalog: { ...catalog, status: "auth_required", models: [] } }], favorites).every((row) => !row.stale)).toBe(true);
});

test("[ADR-0024.D2] a stale live favorite is rejected without changing model or effort", () => {
  const favorite = { id: 1, harness: "a", model: "one", effort: "xhigh", name: "First" };
  expect(liveFavoriteAdvertised(favorite, catalog)).toBe(true);
  expect(liveFavoriteAdvertised({ ...favorite, model: "missing" }, catalog)).toBe(false);
  expect(liveFavoriteAdvertised({ ...favorite, effort: "missing" }, catalog)).toBe(false);
  const commit = mock((_harness: string, _model: string | null, _effort: string | null) => {});
  expect(commitFavorite({ ...favorite, effort: "missing" }, true, "a", catalog, commit)).toBe(false);
  expect(commitFavorite({ ...favorite, model: "missing" }, true, "a", catalog, commit)).toBe(false);
  expect(commit).not.toHaveBeenCalled();
  expect(commitFavorite(favorite, true, "a", catalog, commit)).toBe(true);
  expect(commit).toHaveBeenCalledWith("a", "one", "xhigh");
  expect(commitFavorite({ ...favorite, model: "missing" }, false, "a", catalog, commit)).toBe(true);
});

const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom } as DOMRect);
test("[ADR-0024.D1] flyout follows the row, flips, bottom-aligns and closes outside the list", () => {
  const input = { rowRect: rect(400, 100, 600, 128), listRect: rect(300, 80, 600, 250), popoverRect: rect(200, 50, 600, 300), flyoutSize: { width: 200, height: 150 }, viewport: { width: 1000, height: 300 } };
  expect(computeFlyoutPosition(input)).toEqual({ left: 600, top: 100, flip: false, tickY: 14, visible: true });
  expect(computeFlyoutPosition({ ...input, rowRect: rect(400, 200, 600, 228), viewport: { width: 700, height: 300 } })).toEqual({ left: 0, top: 78, flip: true, tickY: 136, visible: true });
  expect(computeFlyoutPosition({ ...input, rowRect: rect(400, 20, 600, 48) }).visible).toBe(false);
});
