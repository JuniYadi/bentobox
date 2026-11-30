import type { EffortCatalog, ModelCatalog } from "../agent/api";
import type { Favorite } from "../favorites/api";

/** @adr ADR-0024.D1 */
export interface PickerHarness { id: string; name: string; catalog: ModelCatalog | null }
/** @adr ADR-0024.D1 */
export interface PickerRow { harness: string; model: string | null; effort: string | null; name: string; favorite?: Favorite; stale: boolean }

/** @adr ADR-0024.D1 */
export interface FlyoutPosition { left: number; top: number; flip: boolean; tickY: number; visible: boolean }

/** @adr ADR-0024.D1 */
export function effortAdvertised(effort: string | null, catalog: EffortCatalog | null | undefined): boolean {
  return effort === null || !!catalog && (catalog.kind === "boolean" ? effort === "true" || effort === "false" : catalog.options.some((option) => option.id === effort));
}

/** @adr ADR-0024.D1 */
export function retainEffort(effort: string | null, catalog: EffortCatalog | null | undefined): string | null {
  return effortAdvertised(effort, catalog) ? effort : null;
}

/** @adr ADR-0024.D1 */
export function effortChoices(catalog: EffortCatalog | null | undefined) {
  return catalog?.kind === "select" ? [{ id: null, name: "Default", description: null }, ...catalog.options] : [];
}

/** @adr ADR-0024.D2 */
export function favoriteStale(favorite: Favorite, catalog: ModelCatalog | null): boolean {
  return !!catalog && (catalog.status === "ready" || catalog.status === "unadvertised") && (favorite.model !== null && !catalog.models.some((model) => model.id === favorite.model) || !effortAdvertised(favorite.effort, catalog.effort));
}

/** @adr ADR-0024.D2 */
export function liveFavoriteAdvertised(favorite: Favorite, catalog: ModelCatalog | null): boolean {
  return !!catalog && (favorite.model === null || catalog.models.some((option) => option.id === favorite.model)) && effortAdvertised(favorite.effort, catalog.effort);
}

/** @adr ADR-0024.D2 */
export function commitFavorite(favorite: Favorite, live: boolean, selectedHarness: string | null, catalog: ModelCatalog | null, commit: (harness: string, model: string | null, effort: string | null) => void): boolean {
  if (live && (favorite.harness !== selectedHarness || !liveFavoriteAdvertised(favorite, catalog))) return false;
  commit(favorite.harness, favorite.model, favorite.effort);
  return true;
}

/** @adr ADR-0024.D1 */
export function pickerRows(harness: PickerHarness, favorites: Favorite[]): PickerRow[] {
  const favoriteRows = favorites.filter((favorite) => favorite.harness === harness.id).map((favorite) => ({ ...favorite, favorite, stale: favoriteStale(favorite, harness.catalog) }));
  const rows = [{ harness: harness.id, model: null, effort: null, name: "Default model", stale: false }, ...(harness.catalog?.models ?? []).map((model) => ({ harness: harness.id, model: model.id, effort: null, name: model.name, stale: false }))];
  return [rows[0], ...favoriteRows, ...rows.slice(1)];
}

/** @adr ADR-0024.D2 */
export function favoriteRows(harnesses: PickerHarness[], favorites: Favorite[]): PickerRow[] {
  return favorites.map((favorite) => ({ ...favorite, favorite, stale: favoriteStale(favorite, harnesses.find((harness) => harness.id === favorite.harness)?.catalog ?? null) }));
}

/** @adr ADR-0024.D1 */
export function searchHarnesses(harnesses: PickerHarness[], query: string): { harness: PickerHarness; rows: PickerRow[]; count: number }[] {
  const needle = query.trim().toLowerCase();
  return harnesses.map((harness) => {
    const rows = pickerRows(harness, []).filter((row) => row.model !== null && `${harness.name} ${harness.id} ${row.name} ${row.model}`.toLowerCase().includes(needle));
    return { harness, rows, count: rows.length };
  });
}

/** @adr ADR-0024.D1 */
export function computeFlyoutPosition({ rowRect, listRect, popoverRect, flyoutSize, viewport }: { rowRect: DOMRect; listRect: DOMRect; popoverRect: DOMRect; flyoutSize: { width: number; height: number }; viewport: { width: number; height: number } }): FlyoutPosition {
  const flip = popoverRect.right + flyoutSize.width > viewport.width;
  const left = flip ? popoverRect.left - flyoutSize.width : popoverRect.right;
  const top = rowRect.top + flyoutSize.height > viewport.height ? rowRect.bottom - flyoutSize.height : rowRect.top;
  return { left, top, flip, tickY: (rowRect.top + rowRect.bottom) / 2 - top, visible: rowRect.bottom > listRect.top && rowRect.top < listRect.bottom };
}
