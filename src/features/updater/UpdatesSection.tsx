import { openUrl } from "@tauri-apps/plugin-opener";
import type { Update } from "@tauri-apps/plugin-updater";
import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import { Progress } from "../../components/ui/progress";
import { Switch } from "../../components/ui/switch";
import { settingsGet, settingsSet } from "../settings/api";
import { checkForUpdate, installUpdate, type DownloadProgress } from "./api";
import { FULL_CHANGELOG_URL } from "./changelog";
import { UpdateNotes } from "./UpdateNotes";

type State =
  | { phase: "idle" }
  | { phase: "checking" }
  | { phase: "current" }
  | { phase: "available"; update: Update }
  | { phase: "installing"; progress: DownloadProgress }
  | { phase: "error"; during: "check" | "install"; message: string };

function formatLastCheck(stored: unknown): string | null {
  if (typeof stored !== "string") return null;
  const at = /^\d+$/.test(stored) ? Number(stored) : Date.parse(stored);
  return Number.isFinite(at) ? new Date(at).toLocaleString() : null;
}

/** @adr ADR-0013.D4 */
export function UpdatesSection() {
  const [state, setState] = useState<State>({ phase: "idle" });
  const [auto, setAuto] = useState(true);
  const [autoError, setAutoError] = useState<string | null>(null);
  const [lastCheck, setLastCheck] = useState<string | null>(null);
  const busy = state.phase === "checking" || state.phase === "installing";

  useEffect(() => {
    let active = true;
    settingsGet("general.auto_check_updates").then((value) => { if (active && value === false) setAuto(false); }).catch(() => {});
    settingsGet("general.update_last_check").then((value) => { if (active) setLastCheck(formatLastCheck(value)); }).catch(() => {});
    return () => { active = false; };
  }, []);

  async function saveAuto(value: boolean) {
    try { await settingsSet("general.auto_check_updates", value); setAuto(value); setAutoError(null); }
    catch (error) { setAutoError(error instanceof Error ? error.message : String(error)); }
  }

  async function handleCheck() {
    setState({ phase: "checking" });
    try {
      const result = await checkForUpdate();
      const now = String(Date.now());
      await settingsSet("general.update_last_check", now).catch(() => {});
      setLastCheck(formatLastCheck(now));
      setState(result.status === "available" ? { phase: "available", update: result.update } : { phase: "current" });
    } catch (error) {
      setState({ phase: "error", during: "check", message: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handleInstall(update: Update) {
    setState({ phase: "installing", progress: { downloaded: 0, total: null } });
    try {
      await installUpdate(update, (progress) => setState({ phase: "installing", progress }));
    } catch (error) {
      setState({ phase: "error", during: "install", message: error instanceof Error ? error.message : String(error) });
    }
  }

  const percent = state.phase === "installing" && state.progress.total ? Math.round((state.progress.downloaded / state.progress.total) * 100) : null;

  return (
    <section aria-label="Updates">
      <h2 className="mb-2 font-medium">App updates</h2>
      <p className="mb-4 text-sm text-muted-foreground">When automatic checks are on, BentoBox checks for updates in the background when it starts and at most once a day, and asks before installing anything. It never installs an update without your consent. Every update is verified against the signing key built into this version before it installs.</p>
      <label className="mb-4 flex items-center justify-between gap-4 text-sm">Check for updates automatically
        <Switch aria-label="Check for updates automatically" checked={auto} onCheckedChange={(value) => void saveAuto(value)} />
      </label>
      {autoError && <p role="alert" className="mb-4 text-sm text-destructive">Could not save the setting: {autoError}</p>}
      <Card className="shadow-none">
        <CardContent className="space-y-3">
          <p>{state.phase === "idle" && "No check has run yet."}
            {state.phase === "checking" && "Checking for updates…"}
            {state.phase === "current" && "BentoBox is up to date."}
            {state.phase === "available" && `Version ${state.update.version} is available (you have ${state.update.currentVersion}).`}
            {state.phase === "installing" && (percent === null ? "Downloading update…" : `Downloading update… ${percent}%`)}
            {state.phase === "error" && (state.during === "check" ? "The update check failed." : "The update did not install.")}</p>
          {lastCheck && <p className="text-xs text-muted-foreground">Last checked: {lastCheck}</p>}
          {state.phase === "available" && (
            <UpdateNotes currentVersion={state.update.currentVersion} version={state.update.version} body={state.update.body} className="max-h-96" />
          )}
          {state.phase === "installing" && percent !== null && <Progress value={percent} aria-label="Update download progress" />}
          {state.phase === "error" && <p role="alert" className="text-sm text-muted-foreground">{state.message}</p>}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void handleCheck()}>Check for updates</Button>
            {state.phase === "available" && <Button size="sm" onClick={() => void handleInstall(state.update)}>Install and restart</Button>}
            {state.phase !== "available" && (
              <Button variant="ghost" size="sm" onClick={() => { void openUrl(FULL_CHANGELOG_URL).catch(() => {}); }}>
                View full changelog
                <ExternalLink className="ml-1 size-3.5" />
              </Button>
            )}
          </div>
          {state.phase === "available" && <p className="text-sm text-muted-foreground">Installing restarts BentoBox. It is refused while agent tasks are running.</p>}
        </CardContent>
      </Card>
    </section>
  );
}
