import { useState, useEffect, useRef } from "react";
import { SquareCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import type { Plan, PlanTask } from "./types";
import { revisePlan } from "./api";
import { primaryTasks, validateHarnessRoute } from "./composer";
import type { DetectedHarness, ModelCatalog } from "../agent/api";
import type { Team } from "../teams/api";
import type { ProjectSettings } from "../settings/api";

/** @adr ADR-0016.D3 */
export const PLAN_COMPOSER_PLACEHOLDER = "Reply to revise the plan, or approve above…";


/** @adr ADR-0016.D3 */
/** @adr ADR-0038.D4 */
/** @adr ADR-0040.D2 */
export interface PlanCardProps {
  plan: Plan;
  busy?: boolean;
  error?: string;
  onApprove: (revision: number) => void;
  onDismiss?: () => void;
  onPlanChange?: (updatedPlan: Plan) => void;
  harnesses?: DetectedHarness[];
  availableTeams?: Team[];
  tasks?: PlanTask[];
  onTasksChange?: (tasks: PlanTask[]) => void;
  feedback?: string;
  onFeedbackChange?: (feedback: string) => void;
  onRevisionBusyChange?: (busy: boolean) => void;
  pickerCatalogs?: Record<string, ModelCatalog | "loading" | "error">;
  onProbeCatalog?: (harnessId: string, refresh?: boolean) => void;
  defaultHarness?: string;
  defaultTeam?: string;
  taskDefaults?: ProjectSettings;
  taskDefaultsUnavailable?: boolean;
}

/** @adr ADR-0018.D1 */
export function showsPlanCard(plan: Plan | null | undefined): boolean {
  const tasks = primaryTasks(plan);
  return !!plan && (tasks.length > 1 || !!plan.goal && tasks.length === 1) && (plan.phase === "Plan" || plan.phase === "Approve");
}

/** @adr ADR-0016.D3 */
/** @adr ADR-0038.D4 */
/** @adr ADR-0028.D2 */
/** @adr ADR-0028.D3 */
/** @adr ADR-0040.D2 */
export function PlanCard({
  plan,
  busy = false,
  error,
  onApprove,
  onDismiss,
  onPlanChange,
  harnesses = [],
  availableTeams = [],
  tasks: propTasks,
  onTasksChange,
  feedback: propFeedback,
  onFeedbackChange,
  onRevisionBusyChange,
  pickerCatalogs = {},
  onProbeCatalog,
  defaultHarness,
  defaultTeam,
  taskDefaults,
  taskDefaultsUnavailable = false,
}: PlanCardProps) {
  const [internalTasks, setInternalTasks] = useState<PlanTask[]>(plan.tasks);
  const [internalFeedback, setInternalFeedback] = useState<string>("");
  const [reviseLoading, setReviseLoading] = useState(false);
  const [reviseError, setReviseError] = useState<string | null>(null);
  const feedbackTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setInternalTasks(plan.tasks);
  }, [plan.session_id, plan.revision]);

  const tasks = propTasks ?? internalTasks;
  const feedback = propFeedback ?? internalFeedback;

  useEffect(() => {
    if (!onProbeCatalog) return;
    const needed = new Set(tasks.map((task) => task.harness));
    for (const harnessId of needed) {
      if (harnessId && !pickerCatalogs[harnessId] && harnesses.some((h) => h.runnable && h.capabilities.harness_id === harnessId)) {
        onProbeCatalog(harnessId);
      }
    }
  }, [tasks, harnesses, pickerCatalogs, onProbeCatalog]);

  const setTasks = (next: PlanTask[]) => {
    if (onTasksChange) {
      onTasksChange(next);
    } else {
      setInternalTasks(next);
    }
  };

  const setFeedback = (next: string) => {
    if (onFeedbackChange) {
      onFeedbackChange(next);
    } else {
      setInternalFeedback(next);
    }
  };

  const taskIdToNumber = new Map<string, number>();
  tasks.forEach((task, index) => {
    taskIdToNumber.set(task.id, index + 1);
  });

  const canStartApproved = plan.phase === "Approve" && plan.approved && !plan.tasks_started && plan.tasks.length > 0;
  const canApprove = !busy && !reviseLoading && (canStartApproved ||
    (plan.phase === "Plan" && !plan.approved && tasks.length > 0));
  const updateTask = (index: number, partial: Partial<PlanTask>) => {
    const next = tasks.map((t, i) => (i === index ? { ...t, ...partial } : t));
    setTasks(next);
  };

  const removeTask = (index: number) => {
    const removedId = tasks[index].id;
    const next = tasks.filter((_, i) => i !== index).map((task) => ({ ...task, dependencies: task.dependencies.filter((id) => id !== removedId) }));
    setTasks(next);
  };

  const addTask = () => {
    const existingIds = new Set(tasks.map((t) => t.id));
    let counter = tasks.length + 1;
    while (existingIds.has(`task-${counter}`)) {
      counter++;
    }
    const targetTeam = taskDefaults?.team ?? defaultTeam ?? "";
    const targetHarness =
      taskDefaults?.harness ?? defaultHarness ??
      harnesses.find((h) => h.runnable)?.capabilities.harness_id ?? "";
    const newTask: PlanTask = {
      id: `task-${counter}`,
      title: "New task",
      team: targetTeam,
      harness: targetHarness,
      model: taskDefaults?.model ?? null,
      effort: taskDefaults?.effort ?? null,
      worktree: taskDefaults?.worktree ?? false,
      files: [],
      dependencies: [],
      estimated_tokens: null,
      pinned: false,
      status: "queued",
    };
    setTasks([...tasks, newTask]);
  };

  const handleRevise = async () => {
    const trimmed = feedback.trim();
    if (!trimmed) {
      feedbackTextareaRef.current?.focus();
      return;
    }
    setReviseLoading(true);
    onRevisionBusyChange?.(true);
    setReviseError(null);
    try {
      const revised = await revisePlan(plan.session_id, tasks, trimmed, plan.revision);
      onPlanChange?.(revised);
      setFeedback("");
    } catch (e) {
      setReviseError(`Revision failed: ${String(e)}`);
    } finally {
      setReviseLoading(false);
      onRevisionBusyChange?.(false);
    }
  };

  const handleApprove = async () => {
    if (canStartApproved) { onApprove(plan.revision); return; }
    if (tasks.length === 0) return;
    setReviseError(null);
    const tasksDiffer = JSON.stringify(tasks) !== JSON.stringify(plan.tasks);
    if (tasksDiffer) {
      try {
        setReviseLoading(true);
        onRevisionBusyChange?.(true);
        const revised = await revisePlan(plan.session_id, tasks, null, plan.revision);
        onPlanChange?.(revised);
        onApprove(revised.revision);
      } catch (e) {
        setReviseError(`Failed to update plan before approval: ${String(e)}`);
      } finally {
        setReviseLoading(false);
        onRevisionBusyChange?.(false);
      }
    } else {
      onApprove(plan.revision);
    }
  };

  const worktreeCount = tasks.filter((task) => task.worktree).length;

  const estimatesChanged = tasks.length !== plan.tasks.length || tasks.some((task, index) => task.id !== plan.tasks[index]?.id || task.estimated_tokens !== plan.tasks[index]?.estimated_tokens);
  const totalEstimate = tasks.length === 0 || tasks.some((task) => task.estimated_tokens == null)
    ? null
    : estimatesChanged ? tasks.reduce((total, task) => total + (task.estimated_tokens ?? 0), 0) : plan.estimated_tokens;
  const totalTokensText = totalEstimate == null ? "unknown" : totalEstimate.toLocaleString();

  const isReviseDisabled = busy || reviseLoading;

  const harnessList = harnesses;

  return (
    <Card className="gap-0 overflow-hidden py-0 border-border bg-card shadow-xs">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5 text-xs">
        <SquareCheck className="size-4 shrink-0 text-warning" aria-hidden="true" />
        <span className="font-medium text-foreground">Plan</span>
        <Badge variant="outline" className="text-xs font-normal text-muted-foreground">
          Editable tasks
        </Badge>
        <Badge variant="outline" className="text-xs font-normal text-muted-foreground">
          Orchestrator · read-only
        </Badge>
        <span className="flex-1" />
        <span className="text-xs text-muted-foreground">
          {plan.approved ? "Approved" : "Awaiting approval"}
        </span>
      </div>

      <div id="tasks" data-feature="WT-8" className="divide-y divide-border">
        {tasks.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-muted-foreground">
            No tasks in plan. Add at least one task to approve.
          </div>
        ) : (
          tasks.map((task, index) => {
            const taskNumber = index + 1;
            const taskEstimateText =
              task.estimated_tokens === null || task.estimated_tokens === undefined
                ? "unknown"
                : task.estimated_tokens.toLocaleString();

            const currentCatalog = pickerCatalogs[task.harness];
            const canProbeCatalog = !!onProbeCatalog && harnesses.some((h) => h.runnable && h.capabilities.harness_id === task.harness);
            const advertisedModels =
              currentCatalog && typeof currentCatalog === "object" && currentCatalog.status === "ready"
                ? currentCatalog.models
                : [];
            const modelError = task.model ? validateHarnessRoute({ kind: "harness", harness: task.harness, model: task.model, effort: null }, currentCatalog) : null;

            return (
              <div
                key={task.id || index}
                className="grid grid-cols-[20px_1fr_auto] items-center gap-x-2 gap-y-1.5 border-t border-border px-3 py-2.5"
                data-allow="Task number and remove action retain their fixed columns"
              >
                <span className="text-xs font-medium text-muted-foreground">
                  {taskNumber}
                </span>

                <Input
                  type="text"
                  aria-label="Task title"
                  value={task.title}
                  onChange={(e) => updateTask(index, { title: e.target.value })}
                  className="h-8 min-w-0 w-full text-xs font-medium"
                />

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label="Remove task"
                  onClick={() => removeTask(index)}
                  className="h-7 px-2 text-xs text-muted-foreground hover:bg-accent"
                >
                  Remove
                </Button>

                <div className="col-span-2 col-start-2 flex flex-wrap items-center gap-3 pt-1 text-xs">
                  <label className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <span>Harness</span>
                    <select
                      aria-label="Task harness"
                      className="rounded-md border border-input bg-background px-2 py-1 text-xs text-foreground"
                      value={task.harness}
                      onChange={(e) => updateTask(index, { harness: e.target.value, model: null, team: "", pinned: true })}
                    >
                      {harnessList.map((h) => (
                        <option
                          key={h.capabilities.harness_id}
                          value={h.capabilities.harness_id}
                          disabled={!h.runnable}
                        >
                          {h.capabilities.display_name} {!h.runnable ? "(offline)" : ""}
                        </option>
                      ))}
                      {!harnessList.some((h) => h.capabilities.harness_id === task.harness) && (
                        <option value={task.harness} disabled>
                          {task.harness} (offline)
                        </option>
                      )}
                    </select>
                  </label>

                  {currentCatalog === "loading" || (!currentCatalog && task.harness && canProbeCatalog) ? (
                    <span role="status">Loading models for {task.harness}…{task.model && ` Assigned model: ${task.model}.`}</span>
                  ) : currentCatalog === "error" || (currentCatalog && currentCatalog.status !== "ready") || !currentCatalog ? (
                    <span>
                      {task.harness ? `Models unavailable for ${task.harness}` : "Models unavailable: no harness assigned"}{typeof currentCatalog === "object" && currentCatalog.note ? `: ${currentCatalog.note}` : "."}
                      {task.model && ` Assigned model: ${task.model}.`}
                      {onProbeCatalog && currentCatalog && <button type="button" onClick={() => onProbeCatalog(task.harness, true)}> Retry</button>}
                    </span>
                  ) : currentCatalog && (
                    <label className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <span>Model</span>
                      <select
                        aria-label="Task model"
                        className="rounded-md border border-input bg-background px-2 py-1 text-xs text-foreground"
                        value={task.model ?? ""}
                        onChange={(e) => {
                          const model = e.target.value;
                          if (!model || !validateHarnessRoute({ kind: "harness", harness: task.harness, model, effort: null }, currentCatalog)) {
                            updateTask(index, { model: model || null });
                          }
                        }}
                      >
                        <option value="">Default model</option>
                        {task.model && modelError && <option value={task.model} disabled>{task.model} (not advertised)</option>}
                        {advertisedModels.map((m) => (
                          <option key={m.id} value={m.id}>{m.name}</option>
                        ))}
                      </select>
                      {advertisedModels.length === 0 && <span>No models advertised</span>}
                      {modelError && <span role="alert">{modelError}</span>}
                    </label>
                  )}

                  <label className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <span>Team</span>
                    <select
                      aria-label="Task team"
                      className="rounded-md border border-input bg-background px-2 py-1 text-xs text-foreground"
                      value={task.team}
                      onChange={(e) => updateTask(index, { team: e.target.value })}
                    >
                      <option value="">No team</option>
                      {task.team && !availableTeams.some((team) => team.id === task.team) && <option value={task.team} disabled>{task.team} (unavailable)</option>}
                      {availableTeams.map((team) => (
                        <option key={team.id} value={team.id}>{team.name}</option>
                      ))}
                    </select>
                  </label>

                  <label className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Switch
                      aria-label="Task worktree"
                      checked={task.worktree}
                      onCheckedChange={(checked) => updateTask(index, { worktree: checked })}
                    />
                    <span>Worktree</span>
                  </label>

                  {task.files.length > 0 && (
                    <>
                      <span>·</span>
                      <span className="font-mono">{task.files.join(", ")}</span>
                    </>
                  )}

                  <span>·</span>
                  <span>est. {taskEstimateText} tokens</span>

                  {task.dependencies.length > 0 && (
                    <>
                      <span>·</span>
                      <span>
                        {task.dependencies
                          .map((depId) => {
                            const num = taskIdToNumber.get(depId);
                            return `after #${num ?? depId}`;
                          })
                          .join(", ")}
                      </span>
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="border-t border-border px-3 py-2.5" data-feature="WT-9">
        <label className="mb-1.5 block text-xs font-medium" htmlFor="feedback">
          Plan feedback
        </label>
        <Textarea
          ref={feedbackTextareaRef}
          id="feedback"
          rows={2}
          placeholder="What should change in this plan?"
          value={feedback}
          disabled={busy || reviseLoading}
          onChange={(e) => setFeedback(e.target.value)}
          className="w-full resize-y text-xs"
        />
      </div>

      <div className="flex flex-col gap-2 border-t border-border bg-background/50 px-3 py-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            id="add-task"
            data-feature="WT-8"
            variant="outline"
            size="sm"
            disabled={taskDefaultsUnavailable}
            onClick={addTask}
          >
            + Add task
          </Button>

          <div className="text-muted-foreground">
            <span>
              {worktreeCount} {worktreeCount === 1 ? "worktree" : "worktrees"}
            </span>
            <span className="mx-1">·</span>
            <span>
              est. <span className="text-foreground">{totalTokensText}</span> tokens
            </span>
          </div>

          <div className="flex items-center gap-2">
            {((!plan.approved && plan.phase === "Plan") || canStartApproved) && onDismiss && <Button type="button" variant="outline" size="sm" disabled={busy || reviseLoading} onClick={onDismiss}>Dismiss</Button>}
            <Button
              type="button"
              id="revise"
              data-feature="WT-9"
              variant="outline"
              size="sm"
              disabled={isReviseDisabled || reviseLoading}
              onClick={handleRevise}
            >
              {reviseLoading ? "Revising…" : "Edit"}
            </Button>
            <Button
              type="button"
              id="approve"
              data-feature="WT-10"
              variant="default"
              size="sm"
              disabled={!canApprove}
              onClick={handleApprove}
              data-revision={plan.revision}
            >
              Run plan
            </Button>
          </div>
        </div>

      </div>

      {error || reviseError ? (
        <div role="alert" className="border-t border-border px-3 py-2 text-xs text-destructive">
          {error || reviseError}
        </div>
      ) : null}
    </Card>
  );
}
