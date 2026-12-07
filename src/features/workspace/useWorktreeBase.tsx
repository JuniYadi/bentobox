import { useCallback, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { worktreeSourcePreview, type SourceBase } from "./api";

function plural(count: number): string {
  return `${count} uncommitted file${count === 1 ? "" : "s"}`;
}

/**
 * Before a worktree-isolated send: resolve the base, ask once when the main checkout is dirty,
 * and report the base in a toast. Never blocks on a failed preview; the runner reports real errors.
 * @adr ADR-0065.D2
 */
export function useWorktreeBase(): { confirmBase: (projectId: number) => Promise<boolean>; dialog: ReactNode } {
  const [pending, setPending] = useState<SourceBase | null>(null);
  const answer = useRef<((proceed: boolean) => void) | null>(null);

  const settle = useCallback((proceed: boolean) => {
    answer.current?.(proceed);
    answer.current = null;
    setPending(null);
  }, []);

  const confirmBase = useCallback(async (projectId: number): Promise<boolean> => {
    let base: SourceBase;
    try { base = await worktreeSourcePreview(projectId); } catch (reason) {
      toast.error(`Could not resolve the worktree base: ${String(reason)}`);
      return true;
    }
    if (base.dirtyFiles > 0) {
      const proceed = await new Promise<boolean>((resolve) => { answer.current = resolve; setPending(base); });
      if (!proceed) return false;
    }
    const left = base.dirtyFiles > 0 ? ` ${plural(base.dirtyFiles)} not included.` : "";
    const message = `Worktree from ${base.reference} @ ${base.commit.slice(0, 7)}.${left}`;
    if (base.warning || base.dirtyFiles > 0) toast.warning(message, { description: base.warning ?? undefined, duration: 10000 });
    else toast.success(message);
    return true;
  }, []);

  const dialog = (
    <AlertDialog open={pending !== null} onOpenChange={(open) => { if (!open) settle(false); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Uncommitted changes will not be included</AlertDialogTitle>
          <AlertDialogDescription>
            {pending ? `The worktree starts from ${pending.reference} @ ${pending.commit.slice(0, 7)}. ${plural(pending.dirtyFiles)} in your main checkout won't be visible to the agent.` : ""}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => settle(false)}>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => settle(true)}>Continue</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { confirmBase, dialog };
}
