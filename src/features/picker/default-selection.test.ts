import { expect, mock, test } from "bun:test";
import { applyPickerSelection } from "./selection";

test("[ADR-0032.D3] a stale favorite resets the running model instead of sending an unadvertised ID", async () => {
  const resetLiveModel = mock(async () => {});
  const setLiveModel = mock(async (_model: string) => {});
  const setModel = mock(async (_model: string | null) => {});
  const setEffort = mock(async (_effort: string | null) => {});
  const setLiveEffort = mock(async (_effort: string | null) => {});
  await applyPickerSelection(
    { harness: "a", model: "current", effort: "high" },
    { harness: "a", model: { kind: "agent-default" }, effort: null },
    true,
    { resetLiveModel, setLiveModel, setModel, setEffort, setLiveEffort },
  );
  expect(resetLiveModel).toHaveBeenCalledTimes(1);
  expect(setLiveModel).not.toHaveBeenCalled();
  expect(setModel).not.toHaveBeenCalled();
  expect(setLiveEffort).toHaveBeenCalledWith(null);
});
