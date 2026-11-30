import type { ModelCatalog } from "../agent/api";
import type { Favorite } from "../favorites/api";
import { favoriteStale } from "./logic";

/** @adr ADR-0032.D1 */
export type ModelTarget = string | null | { kind: "agent-default" };

/** @adr ADR-0032.D1 */
export type FavoriteTarget = { kind: "favorite"; model: string | null; effort: string | null } | { kind: "agent-default"; model: string | null; effort: null };

/** @adr ADR-0032.D1 */
export function favoriteTarget(favorite: Favorite, catalog: ModelCatalog | null): FavoriteTarget {
  return favoriteStale(favorite, catalog) ? { kind: "agent-default", model: catalog?.currentModel ?? null, effort: null } : { kind: "favorite", model: favorite.model, effort: favorite.effort };
}

/** @adr ADR-0024.D1 */
export interface PickerSelection {
  harness: string | null;
  model: ModelTarget;
  effort: string | null;
}

/** @adr ADR-0024.D1 */
export interface PickerSelectionActions {
  setModel: (model: string | null) => Promise<void>;
  setEffort: (effort: string | null) => Promise<void>;
  setLiveModel: (model: string) => Promise<void>;
  resetLiveModel?: () => Promise<void>;
  setLiveEffort: (effort: string | null) => Promise<void>;
}

/** @adr ADR-0024.D1 */
export async function applyPickerSelection(previous: PickerSelection, next: PickerSelection, live: boolean, actions: PickerSelectionActions): Promise<void> {
  const harnessChanged = next.harness !== previous.harness;
  if (harnessChanged) {
    await actions.setModel(null);
    await actions.setEffort(null);
  }
  if (harnessChanged || next.model !== previous.model) {
    if (typeof next.model === "object" && next.model !== null) {
      if (live) {
        if (!actions.resetLiveModel) throw new Error("The running agent cannot reset its model to the default.");
        await actions.resetLiveModel();
      } else {
        await actions.setModel(null);
      }
    } else if (live) {
      if (next.model === null) throw new Error("The running agent cannot reset its model to the default. Stop the task first.");
      await actions.setLiveModel(next.model);
    } else {
      await actions.setModel(next.model);
    }
  }
  if (harnessChanged || next.effort !== previous.effort) {
    if (live) await actions.setLiveEffort(next.effort);
    else await actions.setEffort(next.effort);
  }
}
