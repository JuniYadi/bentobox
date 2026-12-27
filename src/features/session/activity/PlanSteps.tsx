import { CheckIcon } from "lucide-react";
import type { DbEvent } from "../../../../src-tauri/src/db/api";

/** @adr ADR-0057.D4 */
export interface PlanEntry {
  content: string;
  status: string;
}

/** Entries of the turn's latest ACP plan; empty when the agent published none or cleared it. @adr ADR-0057.D4 */
export function planEntries(turnEvents: DbEvent[]): PlanEntry[] {
  const latest = [...turnEvents].reverse().find((event) => event.kind === "plan_update")?.payload;
  const entries = latest && typeof latest === "object" && !Array.isArray(latest) ? latest.entries : null;
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry) => entry && typeof entry === "object" && !Array.isArray(entry) && typeof entry.content === "string" ? [{ content: entry.content, status: typeof entry.status === "string" ? entry.status : "pending" }] : []);
}

function StepCircle({ status, running }: { status: string; running: boolean }) {
  if (status === "completed") return <span className="relative grid size-[15px] shrink-0 place-items-center rounded-full bg-success"><CheckIcon aria-hidden="true" className="size-2.5 stroke-[4] text-background" /></span>;
  if (status === "in_progress") return <span className={`relative size-[15px] shrink-0 rounded-full border-2 border-border border-t-warning border-r-warning bg-background ${running ? "animate-spin motion-reduce:animate-none" : ""}`} />;
  return <span className="relative size-[15px] shrink-0 rounded-full border-[1.5px] border-dashed border-muted-foreground bg-background" />;
}

/** @adr ADR-0057.D4 */
export function PlanSteps({ entries, running }: { entries: PlanEntry[]; running: boolean }) {
  if (entries.length === 0) return null;
  const done = entries.filter((entry) => entry.status === "completed").length;
  return (
    <div data-plan-steps className="w-fit max-w-full text-label">
      <p className="pb-1 font-medium text-foreground">Steps <span className="font-normal text-muted-foreground tabular-nums">{done}/{entries.length}</span></p>
      <ol>
        {entries.map((entry, index) => (
          <li key={index} data-plan-step={entry.status} className="relative flex min-h-[30px] items-center gap-3 before:absolute before:-top-2 before:left-[7px] before:h-4 before:w-px before:bg-input first:before:hidden">
            <StepCircle status={entry.status} running={running} />
            <span className={entry.status === "in_progress" ? "font-medium text-foreground" : "text-muted-foreground"}>{entry.content}</span>
            <span className="sr-only">{entry.status === "completed" ? "done" : entry.status === "in_progress" ? "running" : "not started"}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
