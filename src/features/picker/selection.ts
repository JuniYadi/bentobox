/** @adr ADR-0024.D1 */
export interface PickerSelection {
  harness: string | null;
  model: string | null;
  effort: string | null;
}

/** @adr ADR-0024.D1 */
export interface PickerSelectionActions {
  setModel: (model: string | null) => Promise<void>;
  setEffort: (effort: string | null) => Promise<void>;
  setLiveModel: (model: string) => Promise<void>;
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
    if (live) {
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
