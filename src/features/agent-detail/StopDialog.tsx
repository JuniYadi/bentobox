import { useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { useModalTrap } from "./useModalTrap";

/** @adr ADR-0035.D4 */
export interface StopDialogProps {
  /** Performs the stop. A rejection is shown in the dialog and the stop can be retried. */
  onConfirm: () => Promise<void>;
  /** Called after cancel, Escape or a successful stop. */
  onClose: () => void;
}

/**
 * Confirmation shown before any agent is stopped. Confirm is single-flight.
 *
 * @adr ADR-0035.D4
 */
export function StopDialog({ onConfirm, onClose }: StopDialogProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const pending = useRef(false);
  const [inProgress, setInProgress] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useModalTrap(ref, true, () => {
    if (!pending.current) onClose();
  });

  async function confirm() {
    if (pending.current) return;
    pending.current = true;
    setInProgress(true);
    setError(null);
    try {
      await onConfirm();
      pending.current = false;
      onClose();
    } catch (reason) {
      pending.current = false;
      setInProgress(false);
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-labelledby="stop-title"
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="w-full max-w-sm rounded-lg border border-border bg-card p-5 text-card-foreground shadow-lg">
        <h2 id="stop-title" className="mb-2 text-sm font-medium">
          Stop this agent?
        </h2>
        <p className="mb-4 text-xs text-muted-foreground">
          Stopping interrupts the current work. Changes already made in the worktree will remain.
        </p>
        {error && (
          <p role="alert" className="mb-3 flex items-center gap-1.5 text-xs text-foreground">
            <span className="size-2 shrink-0 rounded-full bg-danger" />
            <span>{error}</span>
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" disabled={inProgress} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" size="sm" disabled={inProgress} onClick={() => void confirm()}>
            {inProgress ? "Stopping…" : "Stop agent"}
          </Button>
        </div>
      </div>
    </div>
  );
}
