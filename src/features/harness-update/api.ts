import { invoke } from "@tauri-apps/api/core";

/** @adr ADR-0055.D2 */
export type InstallManager = "npm" | "bun" | "brew" | "native";

/** @adr ADR-0055.D1 */
export interface HarnessUpdateInfo {
  harnessId: string;
  installed: string | null;
  latest: string | null;
  updateAvailable: boolean;
}

/** @adr ADR-0055.D2 */
export interface InstallOption {
  manager: InstallManager;
  /** The exact command the terminal will run, shown before it opens. */
  command: string;
  available: boolean;
  recommended: boolean;
}

/** @adr ADR-0055.D2 */
export interface InstallOptions {
  update: boolean;
  options: InstallOption[];
}

/** Compares installed and latest versions. Makes no request while the update check setting is off. @adr ADR-0055.D1 */
export function harnessCheckUpdates(force = false): Promise<HarnessUpdateInfo[]> {
  return invoke<HarnessUpdateInfo[]>("harness_check_updates", { force });
}

/** Lists the registry commands for a harness; rejects when none is known. @adr ADR-0055.D2 */
export function harnessInstallOptions(harnessId: string): Promise<InstallOptions> {
  return invoke<InstallOptions>("harness_install_options", { harnessId });
}

/** Opens a terminal with the registry command for the chosen manager. @adr ADR-0055.D2 */
export function harnessInstallRun(harnessId: string, manager: InstallManager): Promise<void> {
  return invoke<void>("harness_install_run", { harnessId, manager });
}
