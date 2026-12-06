import { useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Confirmation, ConfirmationActions, ConfirmationDescription, ConfirmationError, ConfirmationTitle } from "../../components/agents/confirmation";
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
 * @adr ADR-0059.D2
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
      <Confirmation>
        <ConfirmationTitle id="stop-title">Stop this agent?</ConfirmationTitle>
        <ConfirmationDescription>
          Stopping interrupts the current work. Changes already made in the worktree will remain.
        </ConfirmationDescription>
        {error && <ConfirmationError>{error}</ConfirmationError>}
        <ConfirmationActions>
          <Button type="button" variant="outline" size="sm" disabled={inProgress} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" size="sm" disabled={inProgress} onClick={() => void confirm()}>
            {inProgress ? "Stopping…" : "Stop agent"}
          </Button>
        </ConfirmationActions>
      </Confirmation>
    </div>
  );
}
