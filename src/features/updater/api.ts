import { invoke } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, Update, type DownloadEvent } from "@tauri-apps/plugin-updater";
import { settingsGet } from "../settings/api";

/** @adr ADR-0013.D4 */
export type UpdateCheck = { status: "current" } | { status: "available"; update: Update };

/** @adr ADR-0013.D4 */
export interface DownloadProgress {
  downloaded: number;
  total: number | null;
}

/** Asks the release-hosted latest.json whether a newer signed build exists, on the selected update channel. Called by the background check (ADR-0013.D6) and by the manual check in Settings. @adr ADR-0013.D4 */
export async function checkForUpdate(): Promise<UpdateCheck> {
  const channel = await settingsGet("general.update_channel");
  const metadata = channel === "beta" ? await invoke<{ rid: number; currentVersion: string; version: string; body?: string; rawJson: Record<string, unknown> } | null>("updater_check_beta") : null;
  const update = channel === "beta" ? (metadata ? new Update(metadata) : null) : await check();
  return update ? { status: "available", update } : { status: "current" };
}

/** @adr ADR-0013.D4 */
export function applyDownloadEvent(progress: DownloadProgress, event: DownloadEvent): DownloadProgress {
  if (event.event === "Started") return { downloaded: 0, total: event.data.contentLength ?? null };
  if (event.event === "Progress") return { ...progress, downloaded: progress.downloaded + event.data.chunkLength };
  return progress;
}

/**
 * Downloads, verifies the signature (done by the updater plugin), installs, then restarts.
 * Refuses while agent tasks are running: on Windows the installer ends the process without
 * running the app's exit handler, which would orphan their processes.
 * @adr ADR-0013.D4
 */
export async function installUpdate(update: Update, onProgress: (progress: DownloadProgress) => void): Promise<void> {
  const running = await invoke<number>("runner_running_count");
  if (running > 0) {
    throw new Error(`${running} agent task${running === 1 ? " is" : "s are"} still running. Stop ${running === 1 ? "it" : "them"} before installing, because the restart would end ${running === 1 ? "it" : "them"}.`);
  }
  let progress: DownloadProgress = { downloaded: 0, total: null };
  await update.downloadAndInstall((event) => {
    progress = applyDownloadEvent(progress, event);
    onProgress(progress);
  });
  await relaunch();
}
