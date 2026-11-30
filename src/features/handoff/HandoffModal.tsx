import { useState, useEffect } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { renderHandoff, type Handoff } from "./api";
import type { PlanTask } from "@/features/session/types";

/** @adr ADR-0038.D5 */
export interface HandoffModalProps {
  task: PlanTask;
  isOpen: boolean;
  onClose: () => void;
  workspaceRoot?: string;
  sessionTitle?: string;
  availableSessions?: string[];
  availableHarnesses?: string[];
  onSubmit?: (handoffData: Handoff) => void;
}

/** @adr ADR-0038.D5 */
export function HandoffModal({
  task,
  isOpen,
  onClose,
  workspaceRoot,
  availableSessions = [],
  availableHarnesses = [],
  onSubmit,
}: HandoffModalProps) {
  const sessions = availableSessions;
  const [targetSession, setTargetSession] = useState(sessions[0] ?? "");
  const [targetHarness, setTargetHarness] = useState(availableHarnesses[0] ?? "");
  const [includedFiles, setIncludedFiles] = useState<string[]>(task.files);
  const [constraints, setConstraints] = useState("");
  const [acceptance, setAcceptance] = useState("");
  const [previewText, setPreviewText] = useState("");

  const allAvailableFiles = task.files;

  useEffect(() => {
    if (!isOpen) return;
    if (!workspaceRoot) { setPreviewText("Workspace path is unavailable."); return; }
    let active = true;
    renderHandoff(workspaceRoot, {
      goal: `Continue from completed task: ${task.title}`,
      non_goals: [],
      files: includedFiles.map((path) => ({ path, lines: null })),
      constraints: constraints.trim() ? [constraints.trim()] : [],
      acceptance_commands: acceptance.trim() ? [acceptance.trim()] : [],
      worktree_path: ".",
    }).then((rendered) => { if (active) setPreviewText(rendered); })
      .catch((error) => { if (active) setPreviewText(`Could not render handoff: ${String(error)}`); });
    return () => { active = false; };
  }, [isOpen, includedFiles, constraints, acceptance, task, workspaceRoot]);

  // Handle escape
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const toggleFile = (filePath: string) => {
    if (includedFiles.includes(filePath)) {
      setIncludedFiles(includedFiles.filter((f) => f !== filePath));
    } else {
      setIncludedFiles([...includedFiles, filePath]);
    }
  };

  const handleCreateHandoff = () => {
    if (!onSubmit) { setPreviewText("Handoff submission is unavailable."); return; }
    onSubmit({
      goal: `Continue from completed task: ${task.title}`,
      non_goals: [],
      files: includedFiles.map((path) => ({ path, lines: null })),
      constraints: constraints.trim() ? [constraints.trim()] : [],
      acceptance_commands: acceptance.trim() ? [acceptance.trim()] : [],
      worktree_path: ".",
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="handoff-title"
      id="handoff-dialog"
      data-feature="WT-11"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="flex max-h-[90vh] w-[620px] max-w-full flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3.5">
          <div>
            <h2 className="text-sm font-semibold" id="handoff-title">
              Hand off completed task
            </h2>
            <p className="text-xs text-muted-foreground">
              {task.title} · choose context for the next agent
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            data-dialog-close
            aria-label="Close handoff"
            onClick={onClose}
            className="h-7 w-7"
          >
            <X className="size-4" />
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1 text-xs">
              <span>Target session</span>
              <select
                id="target-session"
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                value={targetSession}
                onChange={(e) => setTargetSession(e.target.value)}
              >
                {sessions.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>

            <label className="grid gap-1 text-xs">
              <span>Target harness</span>
              <select
                id="target-harness"
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                value={targetHarness}
                onChange={(e) => setTargetHarness(e.target.value)}
              >
                {availableHarnesses.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <fieldset className="rounded-md border border-border p-3">
            <legend className="px-1 text-xs font-medium">Changed files to include</legend>
            <div className="grid gap-2" id="files-list">
              {allAvailableFiles.map((file) => (
                <label
                  key={file}
                  className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer"
                >
                  <input
                    type="checkbox"
                    value={file}
                    checked={includedFiles.includes(file)}
                    onChange={() => toggleFile(file)}
                  />
                  <span className="font-mono text-foreground">{file}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <label className="grid gap-1 text-xs">
            <span>Constraints</span>
            <Textarea
              id="constraints"
              rows={2}
              value={constraints}
              placeholder="e.g. Preserve existing event handling; keep changes focused."
              onChange={(e) => setConstraints(e.target.value)}
              className="text-xs resize-y"
            />
          </label>

          <label className="grid gap-1 text-xs">
            <span>Acceptance command</span>
            <Input
              id="acceptance"
              type="text"
              value={acceptance}
              placeholder="e.g. cargo test or npm test"
              onChange={(e) => setAcceptance(e.target.value)}
              className="h-8 text-xs font-mono"
            />
          </label>

          <div className="grid gap-1 text-xs">
            <span className="font-medium">Rendered handoff prompt</span>
            <div
              id="preview"
              className="whitespace-pre-wrap rounded-md border border-border bg-background p-3 font-mono text-xs text-foreground"
            >
              {previewText}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
          <Button variant="outline" size="sm" data-dialog-close onClick={onClose}>
            Cancel
          </Button>
          <Button
            id="handoff-submit"
            size="sm"
            onClick={handleCreateHandoff}
          >
            Create handoff
          </Button>
        </div>
      </div>
    </div>
  );
}
