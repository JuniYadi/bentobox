import { invoke } from "@tauri-apps/api/core";

/** @adr ADR-0025.D1 */
export type HarnessPathKind = "executable" | "launcher";

/** @adr ADR-0025.D1 */
export interface PathField {
  effective: string | null;
  auto: string | null;
  override: string | null;
}

/** @adr ADR-0025.D1 */
export interface HarnessSettingsEntry {
  harnessId: string;
  displayName: string;
  transport: "acp" | "native_process";
  detected: boolean;
  runnable: boolean;
  version: string | null;
  launchNote: string | null;
  executable: PathField;
  launcher: PathField | null;
}

/** @adr ADR-0025.D1 */
export function harnessSettingsList(): Promise<HarnessSettingsEntry[]> {
  return invoke("harness_settings_list");
}

/** @adr ADR-0025.D1 */
export function harnessPathSet(harnessId: string, kind: HarnessPathKind, path: string): Promise<HarnessSettingsEntry> {
  return invoke("harness_path_set", { harnessId, kind, path });
}

/** @adr ADR-0025.D1 */
export function harnessPathClear(harnessId: string, kind: HarnessPathKind): Promise<HarnessSettingsEntry> {
  return invoke("harness_path_clear", { harnessId, kind });
}
