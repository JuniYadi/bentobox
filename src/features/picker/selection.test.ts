import { expect, test } from "bun:test";
import { applyPickerSelection, type PickerSelectionActions } from "./selection";

const previous = { harness: "codex", model: "one", effort: "low" };

test("[ADR-0022.D1] failed live effort is never persisted first", async () => {
  const calls: string[] = [];
  const actions: PickerSelectionActions = {
    setModel: async (value) => { calls.push(`model:${value}`); },
    setEffort: async (value) => { calls.push(`effort:${value}`); },
    setLiveModel: async (value) => { calls.push(`live-model:${value}`); },
    setLiveEffort: async (value) => { calls.push(`live-effort:${value}`); throw new Error("not advertised"); },
  };
  await expect(applyPickerSelection(previous, { ...previous, effort: "invalid" }, true, actions)).rejects.toThrow("not advertised");
  expect(calls).toEqual(["live-effort:invalid"]);
});

test("[ADR-0021.D2] delegates live model persistence to the runner and does not pretend to reset it", async () => {
  const calls: string[] = [];
  const actions: PickerSelectionActions = {
    setModel: async (value) => { calls.push(`model:${value}`); },
    setEffort: async (value) => { calls.push(`effort:${value}`); },
    setLiveModel: async (value) => { calls.push(`live-model:${value}`); },
    setLiveEffort: async (value) => { calls.push(`live-effort:${value}`); },
  };
  await applyPickerSelection(previous, { ...previous, model: "two" }, true, actions);
  expect(calls).toEqual(["live-model:two"]);
  calls.length = 0;
  await expect(applyPickerSelection(previous, { ...previous, model: null }, true, actions)).rejects.toThrow("cannot reset");
  expect(calls).toEqual([]);
});

test("[ADR-0024.D1] changing harness clears the old model and effort before committing the new combination", async () => {
  const calls: string[] = [];
  const actions: PickerSelectionActions = {
    setModel: async (value) => { calls.push(`model:${value}`); },
    setEffort: async (value) => { calls.push(`effort:${value}`); },
    setLiveModel: async (value) => { calls.push(`live-model:${value}`); },
    setLiveEffort: async (value) => { calls.push(`live-effort:${value}`); },
  };
  await applyPickerSelection(previous, { harness: "omp", model: "other", effort: "xhigh" }, false, actions);
  expect(calls).toEqual(["model:null", "effort:null", "model:other", "effort:xhigh"]);
});
