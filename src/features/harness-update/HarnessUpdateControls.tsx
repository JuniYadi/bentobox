import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import {
  harnessInstallOptions,
  harnessInstallRun,
  type HarnessUpdateInfo,
  type InstallManager,
  type InstallOptions,
} from "./api";

interface Props {
  harnessId: string;
  displayName: string;
  detected: boolean;
  info?: HarnessUpdateInfo;
  /** Called when the window regains focus after a terminal was opened, so detection can re-run. */
  onLaunched: () => void;
}

/** Update for an installed harness that has a newer release, or Install for one that was not found. @adr ADR-0055.D2 */
export function HarnessUpdateControls({ harnessId, displayName, detected, info, onLaunched }: Props) {
  const updating = detected && info?.updateAvailable === true;
  const visible = updating || !detected;
  const [plan, setPlan] = useState<InstallOptions | null>(null);
  const [chosen, setChosen] = useState<InstallManager | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    setPlan(null); setMessage(null);
    if (visible) {
      harnessInstallOptions(harnessId)
        .then((result) => { if (active) { setPlan(result); setChosen(result.options.find((o) => o.recommended)?.manager ?? null); } })
        // A harness with no known command simply has no Install or Update control.
        .catch(() => { if (active) setPlan(null); });
    }
    return () => { active = false; };
  }, [harnessId, visible, info?.latest]);

  if (!visible || !plan || plan.options.length === 0) return null;

  // An installed harness is updated only by the manager that installed it. Unknown manager: Copy only.
  const copyOnly = plan.update && !plan.options.some((o) => o.recommended);
  const shown = plan.update && !copyOnly ? plan.options.filter((o) => o.recommended) : plan.options;
  const selected = shown.find((o) => o.manager === chosen) ?? shown[0];
  const verb = plan.update ? "Update" : "Install";

  async function run() {
    if (!selected) return;
    try {
      await harnessInstallRun(harnessId, selected.manager);
      setMessage("Terminal opened. Detection re-runs when you return, or press Re-check.");
      window.addEventListener("focus", onLaunched, { once: true });
    } catch (cause) { setMessage(String(cause)); }
  }

  async function copy() {
    if (!selected) return;
    try { await navigator.clipboard.writeText(selected.command); setCopied(true); } catch { setMessage("Could not copy the command."); }
  }

  return (
    <div className="grid gap-2 rounded-md border border-border px-3 py-2 text-xs" aria-label={`${verb} ${displayName}`}>
      {plan.update && info?.latest && <div>Update available: v{info.installed} → v{info.latest}</div>}
      {!plan.update && <div>Not found. Install with:</div>}
      {shown.length > 1 && (
        <div className="flex gap-3" role="radiogroup" aria-label={`Install method for ${displayName}`}>
          {shown.map((option) => (
            <label key={option.manager} className={option.available ? "" : "text-muted-foreground"}>
              <input type="radio" name={`manager-${harnessId}`} disabled={!option.available} checked={selected?.manager === option.manager} onChange={() => { setChosen(option.manager); setCopied(false); }} /> {option.manager}
            </label>
          ))}
        </div>
      )}
      {selected && (
        <div>
          <span className="text-muted-foreground">{copyOnly ? "Run this yourself:" : "Opens a terminal and runs:"}</span>{" "}
          <code className="rounded bg-secondary px-1 py-0.5">{selected.command}</code>
        </div>
      )}
      <div className="flex items-center gap-2">
        {!copyOnly && <Button type="button" size="sm" disabled={!selected?.available} onClick={() => void run()}>{verb}</Button>}
        <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</Button>
      </div>
      {message && <div role="status">{message}</div>}
    </div>
  );
}
