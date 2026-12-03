import type { Update } from "@tauri-apps/plugin-updater";
import { useCallback, useEffect, useRef, useState } from "react";
import { settingsGet, settingsSet } from "../settings/api";
import { checkForUpdate, installUpdate, type DownloadProgress } from "./api";

const DAY_MS = 24 * 60 * 60 * 1000;
const LAUNCH_DELAY_MS = 10_000;

function checkedRecently(stored: unknown): boolean {
  if (typeof stored !== "string") return false;
  const at = /^\d+$/.test(stored) ? Number(stored) : Date.parse(stored);
  return Number.isFinite(at) && Date.now() - at < DAY_MS;
}

/** @adr ADR-0013.D6 */
export interface BackgroundUpdateCheck {
  available: Update | null;
  dialogOpen: boolean;
  openDialog: () => void;
  later: () => void;
  skip: () => void;
  install: () => Promise<void>;
  installing: boolean;
  progress: DownloadProgress | null;
  installError: string | null;
}

/**
 * Checks for updates shortly after launch and then once a day while the app stays open, and offers the result in a dialog.
 * Nothing is downloaded or installed until `install` is called, and a failed background check is silent.
 * @adr ADR-0013.D6
 */
export function useBackgroundUpdateCheck(): BackgroundUpdateCheck {
  const [available, setAvailable] = useState<Update | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const announced = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    async function run(skipIfRecent: boolean) {
      try {
        if ((await settingsGet("general.auto_check_updates")) === false) return;
        if (skipIfRecent && checkedRecently(await settingsGet("general.update_last_check"))) return;
        const result = await checkForUpdate();
        if (!active) return;
        await settingsSet("general.update_last_check", String(Date.now()));
        if (result.status !== "available") return;
        const skipped = await settingsGet("general.update_skipped_version");
        if (!active || result.update.version === skipped) return;
        setAvailable(result.update);
        if (announced.current !== result.update.version) {
          announced.current = result.update.version;
          setDialogOpen(true);
        }
      } catch {
        // A background check never interrupts the user; the manual check in Settings reports errors.
      }
    }
    const launch = setTimeout(() => void run(true), LAUNCH_DELAY_MS);
    const daily = setInterval(() => void run(false), DAY_MS);
    return () => { active = false; clearTimeout(launch); clearInterval(daily); };
  }, []);

  const openDialog = useCallback(() => { setInstallError(null); setDialogOpen(true); }, []);
  const later = useCallback(() => setDialogOpen(false), []);
  const skip = useCallback(() => {
    if (!available) return;
    const version = available.version;
    setAvailable(null);
    setDialogOpen(false);
    settingsSet("general.update_skipped_version", version).catch(() => {});
  }, [available]);
  const install = useCallback(async () => {
    if (!available) return;
    setInstalling(true);
    setInstallError(null);
    setProgress({ downloaded: 0, total: null });
    try {
      await installUpdate(available, setProgress);
    } catch (error) {
      setInstallError(error instanceof Error ? error.message : String(error));
    } finally {
      setInstalling(false);
    }
  }, [available]);

  return { available, dialogOpen, openDialog, later, skip, install, installing, progress, installError };
}
