import { AlertCircleIcon, CheckIcon, CircleDashedIcon, Loader2Icon } from "lucide-react";
import { TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";
import type { PlanTask } from "../types";

/** @adr ADR-0057.D2 */
export type TaskState = "pending" | "running" | "done" | "failed";

/** @adr ADR-0057.D2 */
export function taskState(status: PlanTask["status"]): TaskState {
  return status === "running" || status === "review" ? "running" : status === "completed" ? "done" : status === "failed" || status === "cancelled" ? "failed" : "pending";
}

/** @adr ADR-0057.D2 */
export function TaskStatus({ status, number }: { status: PlanTask["status"]; number: number }) {
  const state = taskState(status);
  return (
    <TraceLine status={state === "running" ? "running" : state === "failed" ? "error" : undefined} data-task-state={state} className={state === "done" ? "opacity-60" : undefined}>
      <TraceIcon>
        {state === "running" ? <Loader2Icon className="animate-spin motion-reduce:animate-none" /> : state === "failed" ? <AlertCircleIcon /> : state === "done" ? <CheckIcon /> : <CircleDashedIcon />}
      </TraceIcon>
      <TraceTitle className="text-xs font-medium">{number}</TraceTitle>
      <span className="sr-only">{state}</span>
    </TraceLine>
  );
}
