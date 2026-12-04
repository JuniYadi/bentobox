import type { DbEvent } from "../../../src-tauri/src/db/api";
import { taskEvents } from "../agent-detail/timeline";
import type { PlanTask } from "./types";

/** @adr ADR-0044.D1 */
export function agentElapsed(events: DbEvent[], tasks: PlanTask[], now: number): string {
  const starts = tasks.flatMap((task) => {
    const own = taskEvents(events, task).filter((event) => !(event.payload && typeof event.payload === "object" && !Array.isArray(event.payload) && event.payload.synthetic === true));
    const messages = own.filter((event) => event.kind === "user_message").map((event) => Date.parse(event.created_at)).filter(Number.isFinite);
    const times = own.map((event) => Date.parse(event.created_at)).filter(Number.isFinite);
    return messages.length ? [Math.max(...messages)] : times.length ? [Math.min(...times)] : [];
  });
  const seconds = starts.length ? Math.max(0, Math.floor((now - Math.min(...starts)) / 1000)) : 0;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** @adr ADR-0044.D1 */
export function AgentRail({ main, running, previous, events, now, onOpenAgent, onStop }: {
  main: PlanTask[];
  running: PlanTask[];
  previous: PlanTask[];
  events: DbEvent[];
  now: number;
  onOpenAgent: (id: string) => void;
  onStop?: (id: string) => void;
}) {
  const row = (task: PlanTask, active: boolean) => <div key={task.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface-elevated">
    <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${active || task.status === "running" || task.status === "queued" ? "bg-warning" : task.status === "failed" || task.status === "cancelled" ? "bg-danger" : task.status === "completed" || task.status === "review" ? "bg-success" : "bg-muted-foreground"} ${active ? "animate-pulse" : ""}`} />
    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpenAgent(task.id)}>
      <span className="block truncate text-xs font-medium">{task.title}</span>
      <span className="block truncate text-meta text-muted-foreground">{task.harness}{task.model ? `/${task.model}` : ""}</span>
    </button>
    {active && <time className="text-meta text-muted-foreground">{agentElapsed(events, [task], now)}</time>}
    {active && <button type="button" className="rounded border px-1.5 text-meta" onClick={() => onStop?.(task.id)}>Stop</button>}
  </div>;
  return <aside aria-label="Agents" data-feature="CHAT-RAIL" className="m-3 ml-0 w-[296px] shrink-0 flex flex-col rounded-lg border bg-surface">
    <div className="border-b px-3 py-2 text-xs font-medium">Agents</div>
    <div className="min-h-0 overflow-y-auto p-1.5">
      <div className="px-2 pt-2 text-meta text-muted-foreground">Running</div>
      {running.map((task) => row(task, true))}
      <div className="px-2 pt-2 text-meta text-muted-foreground">Main</div>
      {main.map((task) => row(task, false))}
      <details>
        <summary className="cursor-pointer px-2 pt-2 text-meta text-muted-foreground">Previous · {previous.length}</summary>
        {previous.map((task) => row(task, false))}
      </details>
    </div>
  </aside>;
}
