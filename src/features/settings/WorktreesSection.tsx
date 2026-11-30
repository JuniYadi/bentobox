import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "../../components/ui/alert-dialog";
import { Button } from "../../components/ui/button";
import { projectList, type Project } from "../project/api";
import { listWorktrees, pruneCandidates, pruneWorktrees, type PruneResult, type Worktree } from "../workspace/api";
import { settingsGetAll, settingsSet } from "./api";

/** @adr ADR-0030.D4 */
export function WorktreesSection() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [repo, setRepo] = useState("");
  const [worktrees, setWorktrees] = useState<Worktree[]>([]);
  const [eligibleCount, setEligibleCount] = useState(0);
  const [enabled, setEnabled] = useState(false);
  const [baseDirectory, setBaseDirectory] = useState("");
  const [maxParallel, setMaxParallel] = useState("3");
  const [busy, setBusy] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [retry, setRetry] = useState(0);
  const [inventoryLoading, setInventoryLoading] = useState(false);
  const [inventoryError, setInventoryError] = useState(false);
  const [inventoryRetry, setInventoryRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PruneResult | null>(null);

  useEffect(() => {
    let active = true;
    setBusy(true);
    Promise.all([projectList(), settingsGetAll()]).then(([items, values]) => {
      if (!active) return;
      const gitProjects = items.filter((item) => item.isGit);
      setProjects(gitProjects);
      setRepo(gitProjects[0]?.rootPath ?? "");
      setEnabled(values["worktrees.default_opt_in"] === true);
      if (typeof values["worktrees.base_directory"] === "string") setBaseDirectory(values["worktrees.base_directory"]);
      if (typeof values["worktrees.max_parallel"] === "string") setMaxParallel(values["worktrees.max_parallel"]);
      setLoaded(true); setError(null);
    }).catch((cause) => { if (active) setError(String(cause)); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [retry]);

  useEffect(() => {
    let active = true;
    if (!repo) { setWorktrees([]); setEligibleCount(0); setInventoryLoading(false); setInventoryError(false); return; }
    setInventoryLoading(true); setInventoryError(false); setWorktrees([]); setEligibleCount(0);
    Promise.all([listWorktrees(repo, true), pruneCandidates(repo)]).then(([items, eligible]) => { if (active) { setWorktrees(items); setEligibleCount(eligible.length); setError(null); } }).catch((cause) => { if (active) { setError(String(cause)); setInventoryError(true); } }).finally(() => { if (active) setInventoryLoading(false); });
    return () => { active = false; };
  }, [repo, inventoryRetry]);

  async function changeDefault(value: boolean) {
    try { await settingsSet("worktrees.default_opt_in", value); setEnabled(value); setError(null); }
    catch (cause) { setError(String(cause)); }
  }
  async function changeBaseDirectory() {
    try {
      const path = await open({ directory: true, multiple: false, ...(baseDirectory ? { defaultPath: baseDirectory } : {}) });
      if (path !== null) { await settingsSet("worktrees.base_directory", path); setBaseDirectory(path); setError(null); }
    } catch (cause) { setError(String(cause)); }
  }
  async function resetBaseDirectory() {
    try { await settingsSet("worktrees.base_directory", ""); setBaseDirectory(""); setError(null); }
    catch (cause) { setError(String(cause)); }
  }
  async function saveMaxParallel() {
    if (!/^[1-9]\d*$/.test(maxParallel) || Number(maxParallel) > 4294967295) { setError("Maximum parallel worktrees must be a positive integer."); return; }
    try { await settingsSet("worktrees.max_parallel", maxParallel); setError(null); }
    catch (cause) { setError(String(cause)); }
  }
  async function prune() {
    setBusy(true); setResult(null);
    try {
      const pruned = await pruneWorktrees(repo);
      setResult(pruned); setError(null);
      const [remaining, eligible] = await Promise.all([listWorktrees(repo, true), pruneCandidates(repo)]);
      setWorktrees(remaining); setEligibleCount(eligible.length);
    } catch (cause) { setError(String(cause)); setInventoryError(true); }
    finally { setBusy(false); }
  }

  return <section className="space-y-4" aria-label="Worktree settings">
    {error && <p role="alert">{error}</p>}
    {!loaded && !busy && <Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>Retry loading worktree settings</Button>}
    {loaded && inventoryError && !inventoryLoading && <Button variant="outline" size="sm" onClick={() => setInventoryRetry((value) => value + 1)}>Retry worktree inventory</Button>}
    <label><input type="checkbox" checked={enabled} disabled={busy || !loaded} onChange={(event) => void changeDefault(event.target.checked)} /> Use worktrees by default for new Git sessions</label>
    <div>Worktree base directory: {baseDirectory || "Default alongside each project"} <Button variant="outline" disabled={busy || !loaded} onClick={() => void changeBaseDirectory()}>Browse</Button> <Button variant="ghost" disabled={busy || !loaded || !baseDirectory} onClick={() => void resetBaseDirectory()}>Reset</Button></div>
    <label className="block">Maximum parallel worktrees <input type="number" min="1" disabled={busy || !loaded} value={maxParallel} onChange={(event) => setMaxParallel(event.target.value)} onBlur={() => void saveMaxParallel()} className="rounded border bg-background px-2 py-1" /></label>
    <label className="block">Project <select aria-label="Worktree project" value={repo} onChange={(event) => setRepo(event.target.value)} disabled={busy || !loaded || projects.length === 0} className="rounded border bg-background px-2 py-1">{projects.map((project) => <option key={project.id} value={project.rootPath}>{project.name}</option>)}</select></label>
    {busy || inventoryLoading ? <p>Loading worktrees…</p> : !loaded || inventoryError ? null : worktrees.length === 0 ? <p>No managed worktrees.</p> : <ul>{worktrees.map((item) => <li key={item.path}>{item.branch ?? item.path}</li>)}</ul>}
    <AlertDialog><AlertDialogTrigger asChild><Button disabled={busy || !loaded || inventoryLoading || inventoryError || !repo || eligibleCount === 0} title={inventoryError ? "Worktree inventory unavailable" : inventoryLoading ? "Loading worktrees" : eligibleCount === 0 ? "No inactive worktrees to prune" : undefined}>Prune inactive worktrees</Button></AlertDialogTrigger><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Prune inactive worktrees?</AlertDialogTitle><AlertDialogDescription>Running and review tasks are kept. Uncommitted changes are backed up before removal.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => void prune()}>Prune</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    {result && <div role="status"><p>Pruned {result.removed.length} worktree{result.removed.length === 1 ? "" : "s"}.</p>{result.removed.length > 0 && <ul>{result.removed.map((path) => <li key={path}>Removed {path}</li>)}</ul>}</div>}
    {result && result.failures.length > 0 && <div role="alert"><p>{result.failures.length} worktree{result.failures.length === 1 ? " was" : "s were"} not pruned.</p><ul>{result.failures.map((failure) => <li key={failure.path}>{failure.path}: {failure.error}</li>)}</ul></div>}
  </section>;
}
