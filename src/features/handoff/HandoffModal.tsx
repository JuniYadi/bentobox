import { useState, useEffect, useRef } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { handoffChangedFiles, type Handoff } from "./api";
import { handoffPreview } from "@/features/session/api";
import type { PlanTask } from "@/features/session/types";
import type { DetectedHarness, ModelCatalog } from "@/features/agent/api";
import { useModalTrap } from "../agent-detail/useModalTrap";

/** @adr ADR-0038.D5 */
export interface HandoffSelection {
  targetSessionId: number | null;
  harness: string;
  model: string | null;
  handoff: Handoff;
}

/** @adr ADR-0038.D5 */
export interface HandoffModalProps {
  task: PlanTask;
  sourceSessionId?: number;
  isOpen: boolean;
  onClose: () => void;
  sessions?: { id: number; title: string }[];
  harnesses?: DetectedHarness[];
  catalogs?: Record<string, ModelCatalog | "loading" | "error">;
  onProbe?: (harness: string) => void;
  onSubmit?: (selection: HandoffSelection) => Promise<void>;
}

/** @adr ADR-0038.D5 */
export function HandoffModal(props: HandoffModalProps) {
  return props.isOpen ? <HandoffModalContent {...props} /> : null;
}

function HandoffModalContent({ task, sourceSessionId, isOpen, onClose, sessions = [], harnesses = [], catalogs = {}, onProbe, onSubmit }: HandoffModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const [availableFiles, setAvailableFiles] = useState<string[]>([]);
  const [includedFiles, setIncludedFiles] = useState<string[]>([]);
  const [filesLoading, setFilesLoading] = useState(true);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [nonGoals, setNonGoals] = useState("");
  const [constraints, setConstraints] = useState("");
  const [acceptance, setAcceptance] = useState("");
  const [target, setTarget] = useState("");
  const [harness, setHarness] = useState(() => harnesses.find((h) => h.runnable && h.capabilities.harness_id === task.harness)?.capabilities.harness_id ?? harnesses.find((h) => h.runnable)?.capabilities.harness_id ?? "");
  const [model, setModel] = useState("");
  const [previewText, setPreviewText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => { if (previousFocus?.isConnected) previousFocus.focus(); };
  }, []);
  useModalTrap(dialogRef, true, () => { if (!submitting) onClose(); });
  const handoff: Handoff = {
    goal: `Continue from completed task: ${task.title}`,
    non_goals: nonGoals.split("\n").map((s) => s.trim()).filter(Boolean),
    files: includedFiles.map((path) => ({ path, lines: null })),
    constraints: constraints.split("\n").map((s) => s.trim()).filter(Boolean),
    acceptance_commands: acceptance.split("\n").map((s) => s.trim()).filter(Boolean),
    worktree_path: ".",
  };
  useEffect(() => {
    setAvailableFiles([]);
    setIncludedFiles([]);
    setFilesLoading(true);
    setFilesError(null);
    if (!isOpen) return;
    if (sourceSessionId == null) {
      setFilesLoading(false);
      setFilesError("Source session is unavailable.");
      return;
    }
    let active = true;
    handoffChangedFiles(sourceSessionId, task.id).then((files) => {
      if (active) { setAvailableFiles(files); setIncludedFiles(files); setFilesLoading(false); }
    }).catch((reason) => {
      if (active) { setFilesError(`Could not load changed files: ${String(reason)}`); setFilesLoading(false); }
    });
    return () => { active = false; };
  }, [isOpen, sourceSessionId, task.id]);
  useEffect(() => {
    if (!isOpen || sourceSessionId == null) return;
    let active = true;
    const input: Handoff = { goal: `Continue from completed task: ${task.title}`, non_goals: nonGoals.split("\n").map((s) => s.trim()).filter(Boolean), files: includedFiles.map((path) => ({ path, lines: null })), constraints: constraints.split("\n").map((s) => s.trim()).filter(Boolean), acceptance_commands: acceptance.split("\n").map((s) => s.trim()).filter(Boolean), worktree_path: "." };
    handoffPreview(sourceSessionId, task.id, input).then((text) => { if (active) setPreviewText(text); }).catch((reason) => { if (active) setPreviewText(`Could not render handoff: ${String(reason)}`); });
    return () => { active = false; };
  }, [isOpen, sourceSessionId, task.id, task.title, includedFiles, nonGoals, constraints, acceptance]);
  useEffect(() => { if (isOpen && harness) onProbe?.(harness); }, [isOpen, harness]);
  if (!isOpen) return null;
  const catalog = catalogs[harness];
  const models = catalog && typeof catalog === "object" ? catalog.models : [];
  const submit = async () => {
    if (!onSubmit || submitting || filesLoading || filesError || includedFiles.length === 0) return;
    setSubmitting(true); setError(null);
    try { await onSubmit({ targetSessionId: target ? Number(target) : null, harness, model: model || null, handoff }); if (mounted.current) onClose(); }
    catch (reason) { if (mounted.current) setError(String(reason)); }
    finally { if (mounted.current) setSubmitting(false); }
  };
  return <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="handoff-title" tabIndex={-1} data-state="open" id="handoff-dialog" data-feature="WT-11" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
    <div className="flex max-h-[90vh] w-[620px] max-w-full flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3.5"><div><h2 className="text-sm font-semibold" id="handoff-title">Hand off completed task</h2><p className="text-xs text-muted-foreground">{task.title}</p></div><Button variant="ghost" size="icon" aria-label="Close handoff" disabled={submitting} onClick={onClose}><X className="size-4" /></Button></div>
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
        <label className="grid gap-1 text-xs">Target session<select aria-label="Target session" value={target} onChange={(e) => setTarget(e.target.value)}><option value="">New session</option>{sessions.filter((s) => s.id !== sourceSessionId).map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</select></label>
        <label className="grid gap-1 text-xs">Harness<select aria-label="Handoff harness" value={harness} onChange={(e) => { setHarness(e.target.value); setModel(""); }}><option value="" disabled>Select harness</option>{harnesses.map((h) => <option key={h.capabilities.harness_id} value={h.capabilities.harness_id} disabled={!h.runnable}>{h.capabilities.display_name}{!h.runnable ? " (offline)" : ""}</option>)}</select></label>
        <label className="grid gap-1 text-xs">Model<select aria-label="Handoff model" value={model} onChange={(e) => setModel(e.target.value)}><option value="">Default model</option>{models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
        <fieldset className="rounded-md border border-border p-3"><legend className="px-1 text-xs font-medium">Changed files to include</legend>{filesLoading && <p role="status">Loading changed files…</p>}{filesError && <p role="alert" className="text-xs text-destructive">{filesError}</p>}{!filesLoading && !filesError && availableFiles.length === 0 && <p className="text-xs text-muted-foreground">No changed files available.</p>}<div className="grid gap-2" id="files-list">{availableFiles.map((file) => <label key={file} className="inline-flex items-center gap-2 text-xs"><input type="checkbox" checked={includedFiles.includes(file)} onChange={() => setIncludedFiles((current) => current.includes(file) ? current.filter((f) => f !== file) : [...current, file])} /><span className="font-mono">{file}</span></label>)}</div></fieldset>
        <label className="grid gap-1 text-xs">Non-goals<Textarea value={nonGoals} onChange={(e) => setNonGoals(e.target.value)} /></label>
        <label className="grid gap-1 text-xs">Constraints<Textarea id="constraints" value={constraints} onChange={(e) => setConstraints(e.target.value)} /></label>
        <label className="grid gap-1 text-xs">Acceptance command<Input id="acceptance" value={acceptance} onChange={(e) => setAcceptance(e.target.value)} /></label>
        <div className="grid gap-1 text-xs"><span className="font-medium">Rendered handoff prompt</span><div id="preview" className="whitespace-pre-wrap rounded-md border border-border bg-background p-3 font-mono text-xs">{previewText}</div></div>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
      <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3"><Button variant="outline" size="sm" disabled={submitting} onClick={onClose}>Cancel</Button><Button id="handoff-submit" size="sm" disabled={!onSubmit || submitting || filesLoading || !!filesError || !harness || !includedFiles.length || !nonGoals.trim() || !constraints.trim() || !acceptance.trim()} onClick={() => void submit()}>{submitting ? "Creating…" : "Create handoff"}</Button></div>
    </div>
  </div>;
}
