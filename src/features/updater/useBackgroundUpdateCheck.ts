import type { Update } from "@tauri-apps/plugin-updater";
import { useCallback, useEffect, useRef, useState } from "react";
import { settingsGet, settingsSet } from "../settings/api";
import { checkForUpdate, installUpdate, type DownloadProgress } from "./api";

const DAY_MS = 24 * 60 * 60 * 1000;
const LAUNCH_DELAY_MS = 10_000;

function parseCheckTimestamp(stored: unknown): number | null {
  if (typeof stored !== "string") return null;
  const at = /^\d+$/.test(stored) ? Number(stored) : Date.parse(stored);
  return Number.isFinite(at) ? at : null;
}

function remainingCheckDelayMs(stored: unknown): number {
  const at = parseCheckTimestamp(stored);
  if (at === null) return 0;
  return Math.max(0, DAY_MS - (Date.now() - at));
}

export type ManualUpdateCheckResult =
  | { status: "available"; version: string }
  | { status: "current" }
  | { status: "error"; message: string };

/** @adr ADR-0013.D6 */
export interface BackgroundUpdateCheck {
  available: Update | null;
  dialogOpen: boolean;
  openDialog: () => void;
  later: () => void;
  skip: () => void;
  install: () => Promise<void>;
  checkNow: () => Promise<ManualUpdateCheckResult>;
  checking: boolean;
  installing: boolean;
  progress: DownloadProgress | null;
  installError: string | null;
}

/**
 * Checks for updates shortly after launch and then once every 24 hours (including across sleep/wake
 * via window focus/visibility), and offers the result in a dialog.
 * Nothing is downloaded or installed until `install` is called, and a failed background check is silent.
 * @adr ADR-0013.D6
 */
export function useBackgroundUpdateCheck(): BackgroundUpdateCheck {
  const [available, setAvailable] = useState<Update | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const announced = useRef<string | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    let active = true;
    let ready = false;
    let scheduledTimer: ReturnType<typeof setTimeout> | null = null;

    function scheduleNext(delayMs: number) {
      if (!active) return;
      if (scheduledTimer) clearTimeout(scheduledTimer);
      scheduledTimer = setTimeout(() => void run(true), delayMs);
    }

    async function run(skipIfRecent: boolean) {
      if (!active || inFlight.current) return;
      inFlight.current = true;
      try {
        if ((await settingsGet("general.auto_check_updates")) === false) return;
        if (skipIfRecent) {
          const remaining = remainingCheckDelayMs(await settingsGet("general.update_last_check"));
          if (remaining > 0) {
            scheduleNext(remaining);
            return;
          }
        }
        const result = await checkForUpdate();
        if (!active) return;
        await settingsSet("general.update_last_check", String(Date.now()));
        scheduleNext(DAY_MS);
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
      } finally {
        inFlight.current = false;
      }
    }

    const onFocusOrVisible = () => {
      if (!ready || (typeof document !== "undefined" && document.visibilityState === "hidden")) return;
      void run(true);
    };

    const launch = setTimeout(() => {
      ready = true;
      void run(true);
    }, LAUNCH_DELAY_MS);
    const daily = setInterval(() => void run(false), DAY_MS);
    if (typeof window !== "undefined") window.addEventListener("focus", onFocusOrVisible);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onFocusOrVisible);

    return () => {
      active = false;
      clearTimeout(launch);
      clearInterval(daily);
      if (scheduledTimer) clearTimeout(scheduledTimer);
      if (typeof window !== "undefined") window.removeEventListener("focus", onFocusOrVisible);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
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

  const checkNow = useCallback(async (): Promise<ManualUpdateCheckResult> => {
    if (available) {
      setInstallError(null);
      setDialogOpen(true);
      return { status: "available", version: available.version };
    }
    if (inFlight.current) return { status: "current" };
    inFlight.current = true;
    setChecking(true);
    try {
      const result = await checkForUpdate();
      await settingsSet("general.update_last_check", String(Date.now())).catch(() => {});
      if (result.status === "available") {
        setAvailable(result.update);
        announced.current = result.update.version;
        setInstallError(null);
        setDialogOpen(true);
        return { status: "available", version: result.update.version };
      }
      return { status: "current" };
    } catch (error) {
      return { status: "error", message: error instanceof Error ? error.message : String(error) };
    } finally {
      inFlight.current = false;
      setChecking(false);
    }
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

  return { available, dialogOpen, openDialog, later, skip, install, checkNow, checking, installing, progress, installError };
}
