import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { settingsGetAll, settingsSet } from "./api";

/** @adr ADR-0030.D4 */
export function RoutingSection() {
  const [effort, setEffort] = useState("medium");
  const [unavailable, setUnavailable] = useState("ask");
  const [autoApprove, setAutoApprove] = useState(false);
  const [maxTasks, setMaxTasks] = useState("3");
  const [maxFiles, setMaxFiles] = useState("10");
  const [busy, setBusy] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setBusy(true);
    settingsGetAll().then((values) => {
      if (!active) return;
      if (typeof values["routing.default_effort"] === "string") setEffort(values["routing.default_effort"]);
      if (typeof values["routing.unavailable_action"] === "string") setUnavailable(values["routing.unavailable_action"]);
      setAutoApprove(values["routing.auto_approve"] === true);
      if (typeof values["routing.auto_approve_max_tasks"] === "string") setMaxTasks(values["routing.auto_approve_max_tasks"]);
      if (typeof values["routing.auto_approve_max_files"] === "string") setMaxFiles(values["routing.auto_approve_max_files"]);
      setLoaded(true); setError(null);
    }).catch((cause) => { if (active) setError(String(cause)); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [retry]);
  async function save(key: string, value: string) {
    setBusy(true);
    try { await settingsSet(key, value); if (key === "routing.default_effort") setEffort(value); else setUnavailable(value); setError(null); }
    catch (cause) { setError(String(cause)); }
    finally { setBusy(false); }
  }
  async function saveApproval(enabled: boolean, tasks = maxTasks, files = maxFiles) {
    if (enabled && (![tasks, files].every((value) => /^[1-9]\d*$/.test(value) && Number(value) <= 4294967295))) { setError("Both approval limits must be positive integers."); return; }
    setBusy(true);
    try {
      if (enabled) { await settingsSet("routing.auto_approve_max_tasks", tasks); await settingsSet("routing.auto_approve_max_files", files); }
      await settingsSet("routing.auto_approve", enabled);
      setAutoApprove(enabled); setError(null);
    } catch (cause) { setError(String(cause)); }
    finally { setBusy(false); }
  }
  return <section className="space-y-4" aria-label="Routing and approvals">
    {error && <p role="alert">{error}</p>}
    {!loaded && !busy && <Button type="button" variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>Retry loading settings</Button>}
    <label className="block">Default effort <select disabled={busy || !loaded} value={effort} onChange={(event) => void save("routing.default_effort", event.target.value)} className="rounded border bg-background px-2 py-1"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
    <label className="block">When a route is unavailable <select disabled={busy || !loaded} value={unavailable} onChange={(event) => void save("routing.unavailable_action", event.target.value)} className="rounded border bg-background px-2 py-1"><option value="ask">Ask</option><option value="fallback">Try fallback</option></select></label>
    <label className="block"><input type="checkbox" checked={autoApprove} disabled={busy || !loaded} onChange={(event) => void saveApproval(event.target.checked)} /> Auto-approve small plans</label>
    <label className="block">Maximum tasks <input type="number" min="1" disabled={busy || !loaded || !autoApprove} value={maxTasks} onChange={(event) => setMaxTasks(event.target.value)} onBlur={() => void saveApproval(true)} className="rounded border bg-background px-2 py-1" /></label>
    <label className="block">Maximum files <input type="number" min="1" disabled={busy || !loaded || !autoApprove} value={maxFiles} onChange={(event) => setMaxFiles(event.target.value)} onBlur={() => void saveApproval(true)} className="rounded border bg-background px-2 py-1" /></label>
    <p className="text-sm text-muted-foreground">Plans with unspecified files still require approval. Tool permissions always require an explicit decision. Role defaults are configured in Teams.</p>
    <div><h2 className="font-medium">Permission requests require approval</h2><ul className="list-inside list-disc text-sm text-muted-foreground"><li>File writes outside the worktree</li><li>Shell commands</li><li>Network access</li><li>Git push</li></ul></div>
  </section>;
}
