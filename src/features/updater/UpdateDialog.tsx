import type { Update } from "@tauri-apps/plugin-updater";
import { Markdown } from "../../components/markdown/Markdown";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "../../components/ui/alert-dialog";
import { Button } from "../../components/ui/button";
import { Progress } from "../../components/ui/progress";
import type { DownloadProgress } from "./api";

/** @adr ADR-0013.D6 */
export function UpdateDialog({ update, open, installing, progress, error, onInstall, onLater, onSkip }: {
  update: Update | null;
  open: boolean;
  installing: boolean;
  progress: DownloadProgress | null;
  error: string | null;
  onInstall: () => void;
  onLater: () => void;
  onSkip: () => void;
}) {
  if (!update) return null;
  const percent = installing && progress?.total ? Math.round((progress.downloaded / progress.total) * 100) : null;
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next && !installing) onLater(); }}>
      <AlertDialogContent className="flex max-h-[85vh] max-w-2xl flex-col">
        <AlertDialogHeader>
          <AlertDialogTitle>Update available</AlertDialogTitle>
          <AlertDialogDescription>{`Version ${update.version} is available (you have ${update.currentVersion}).`}</AlertDialogDescription>
        </AlertDialogHeader>
        {update.body && (
          <div className="min-h-0 flex-1 overflow-y-auto rounded-md border bg-muted/30 p-3 text-sm text-foreground">
            <Markdown source={update.body} />
          </div>
        )}
        {installing && <p className="text-sm">{percent === null ? "Downloading update…" : `Downloading update… ${percent}%`}</p>}
        {installing && percent !== null && <Progress value={percent} aria-label="Update download progress" />}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <Button variant="outline" disabled={installing} onClick={onSkip}>Skip this version</Button>
          <Button variant="outline" disabled={installing} onClick={onLater}>Later</Button>
          <Button disabled={installing} onClick={onInstall}>Install and restart</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
