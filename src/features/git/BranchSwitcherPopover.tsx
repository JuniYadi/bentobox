import { useEffect, useMemo, useState } from "react";
import { Check, GitBranch, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  gitCheckoutBranch,
  gitCreateBranch,
  gitListBranches,
  type GitBranchInfo,
} from "./api";

export interface BranchSwitcherPopoverProps {
  repoPath: string;
  dirty: boolean;
  onClose: () => void;
  onSwitched: () => void;
}

/** Branch switcher + creation popover with dirty-tree stash guard. @adr ADR-0078.D3 */
export function BranchSwitcherPopover({
  repoPath,
  dirty,
  onClose,
  onSwitched,
}: BranchSwitcherPopoverProps) {
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingBranch, setPendingBranch] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void gitListBranches(repoPath)
      .then((list) => {
        if (active) setBranches(list);
      })
      .catch((e) => {
        if (active) setError(String(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [repoPath]);

  const trimmed = query.trim();
  const filtered = useMemo(() => {
    const q = trimmed.toLowerCase();
    if (!q) return branches;
    return branches.filter((b) => b.name.toLowerCase().includes(q));
  }, [branches, trimmed]);

  const localBranches = filtered.filter((b) => !b.isRemote);
  const remoteBranches = filtered.filter((b) => b.isRemote);
  const exactExists = branches.some((b) => b.name === trimmed);

  const performCheckout = async (branch: string, stashFirst: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await gitCheckoutBranch(repoPath, branch, stashFirst);
      window.dispatchEvent(new Event("bentobox-branch-changed"));
      onSwitched();
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      setPendingBranch(null);
    }
  };

  const handleSelectBranch = (branch: GitBranchInfo) => {
    if (branch.isCurrent || busy) return;
    if (dirty) {
      setPendingBranch(branch.name);
      return;
    }
    void performCheckout(branch.name, false);
  };

  const handleCreateBranch = async () => {
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      await gitCreateBranch(repoPath, trimmed);
      window.dispatchEvent(new Event("bentobox-branch-changed"));
      onSwitched();
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Switch branch"
      className="w-72 rounded-md border bg-popover p-2 text-popover-foreground shadow-lg"
    >
      <Input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search or create branch..."
        className="h-7 text-xs"
      />

      {error && (
        <p className="mt-1.5 rounded bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
          {error}
        </p>
      )}

      {pendingBranch ? (
        <div className="mt-2 space-y-2 rounded border bg-muted/40 p-2 text-xs">
          <p className="font-medium">
            Uncommitted changes before switching to{" "}
            <span className="font-mono">{pendingBranch}</span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="default"
              className="h-6 px-2 text-[11px]"
              disabled={busy}
              onClick={() => void performCheckout(pendingBranch, true)}
            >
              Stash &amp; Switch
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-6 px-2 text-[11px]"
              disabled={busy}
              onClick={() => void performCheckout(pendingBranch, false)}
            >
              Leave Changes
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-[11px]"
              disabled={busy}
              onClick={() => setPendingBranch(null)}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-2 max-h-64 space-y-2 overflow-y-auto">
          {loading ? (
            <p className="px-2 py-2 text-xs text-muted-foreground">Loading branches...</p>
          ) : (
            <>
              {localBranches.length > 0 && (
                <div>
                  <div className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Local
                  </div>
                  {localBranches.map((b) => (
                    <button
                      key={b.name}
                      type="button"
                      disabled={busy}
                      onClick={() => handleSelectBranch(b)}
                      className="flex w-full items-center justify-between rounded px-1.5 py-1 text-left text-xs hover:bg-accent"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {b.isCurrent ? (
                          <Check className="size-3 shrink-0 text-primary" />
                        ) : (
                          <GitBranch className="size-3 shrink-0 text-muted-foreground" />
                        )}
                        <span className="truncate font-mono">{b.name}</span>
                      </span>
                      {(b.ahead > 0 || b.behind > 0) && (
                        <span className="ml-2 shrink-0 text-[10px] text-muted-foreground">
                          {b.ahead > 0 ? `↑${b.ahead}` : ""}
                          {b.behind > 0 ? ` ↓${b.behind}` : ""}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {remoteBranches.length > 0 && (
                <div>
                  <div className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Remote
                  </div>
                  {remoteBranches.map((b) => (
                    <button
                      key={b.name}
                      type="button"
                      disabled={busy}
                      onClick={() => handleSelectBranch(b)}
                      className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <GitBranch className="size-3 shrink-0" />
                      <span className="truncate font-mono">{b.name}</span>
                    </button>
                  ))}
                </div>
              )}

              {trimmed && !exactExists && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCreateBranch()}
                  className="flex w-full items-center gap-1.5 rounded border border-dashed px-2 py-1.5 text-left text-xs hover:bg-accent"
                >
                  <Plus className="size-3 shrink-0" />
                  <span className="truncate">
                    Create branch <span className="font-mono font-medium">{trimmed}</span> from HEAD
                  </span>
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
