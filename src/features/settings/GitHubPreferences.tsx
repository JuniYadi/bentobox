import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { settingsGetAll, settingsSet } from "./api";

/** @adr ADR-0030.D4 */
export function GitHubPreferences({ onRecheck, available, statusLoading }: { onRecheck: () => Promise<void>; available: boolean; statusLoading: boolean }) {
  const [state, setState] = useState("open");
  const [assigned, setAssigned] = useState(false);
  const [autoArchiveOnMerge, setAutoArchiveOnMerge] = useState(false);
  const [repository, setRepository] = useState("");
  const [savedRepository, setSavedRepository] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setBusy(true);
    settingsGetAll().then((values) => {
      if (!active) return;
      if (typeof values["github.default_state"] === "string") setState(values["github.default_state"]);
      setAssigned(values["github.assigned_to_me"] === true);
      setAutoArchiveOnMerge(values["github.auto_archive_on_merge"] === true);
      if (typeof values["github.default_repository"] === "string") { setRepository(values["github.default_repository"]); setSavedRepository(values["github.default_repository"]); }
      setLoaded(true); setError(null);
    }).catch((cause) => { if (active) setError(String(cause)); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [retry]);
  async function save(key: string, value: string | boolean) {
    setBusy(true);
    try {
      await settingsSet(key, value);
      if (key === "github.default_state") setState(value as string);
      else if (key === "github.auto_archive_on_merge") setAutoArchiveOnMerge(value as boolean);
      else setAssigned(value as boolean);
      setError(null);
    } catch (cause) { setError(String(cause)); }
    finally { setBusy(false); }
  }
  async function saveRepository() {
    if (!available || busy || !loaded) return;
    const value = repository.trim();
    if (value === savedRepository) { setRepository(value); return; }
    setBusy(true);
    try { await settingsSet("github.default_repository", value); setRepository(value); setSavedRepository(value); setError(null); }
    catch (cause) { setError(String(cause)); }
    finally { setBusy(false); }
  }
  return <div className="mt-4 space-y-4">
    {error && <p role="alert">{error}</p>}
    {!loaded && busy && <p role="status">Loading GitHub settings…</p>}
    {!loaded && !busy && <Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>Retry loading settings</Button>}
    <Button variant="outline" disabled={busy || statusLoading} onClick={() => { setBusy(true); void onRecheck().finally(() => setBusy(false)); }}>Re-check GitHub CLI</Button>
    <label className="block">Default repository <Input aria-label="Default repository" value={repository} disabled={busy || !loaded || !available} placeholder="owner/repository (current repository if empty)" onChange={(event) => setRepository(event.target.value)} onBlur={() => void saveRepository()} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} /></label>
    <label className="block">Default state <select disabled={busy || !loaded || !available} value={state} onChange={(event) => void save("github.default_state", event.target.value)} className="rounded border bg-background px-2 py-1"><option value="open">Open</option><option value="closed">Closed</option><option value="all">All</option></select></label>
    <label className="block"><input type="checkbox" disabled={busy || !loaded || !available} checked={assigned} onChange={(event) => void save("github.assigned_to_me", event.target.checked)} /> Assigned to me by default</label>
    <label className="block"><input type="checkbox" disabled={busy || !loaded || !available} checked={autoArchiveOnMerge} onChange={(event) => void save("github.auto_archive_on_merge", event.target.checked)} /> Auto-archive session when PR is merged</label>
  </div>;
}
