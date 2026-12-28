import { useEffect, useRef, useState, type ComponentProps } from "react";
import { ChevronRightIcon } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Terminal } from "@/components/chat/terminal";
import { openGitHubUrl } from "../../github/api";
import { formatDuration, isShellTool, LABEL_PREVIEW_CHARS, previewRows, stepText, truncateOutput, VISIBLE_PREVIEW_ROWS, VISIBLE_RUNNING_ROWS, type ActivityRow } from "./tools";

/** @adr ADR-0057.D3 */
export interface ToolActivityProps {
  rows: ActivityRow[];
  toolCount: number;
  failed: number;
  countLabel: string;
  inProgress: boolean;
  elapsedSeconds: number | null;
  /** Clock for the duration of steps still running. */
  now?: number;
  /** Shown inside the list while the turn runs. */
  thoughts?: string;
  defaultOpen?: boolean;
  stopping?: boolean;
  onStop?: () => void;
}

// A dot per step on a vertical line that starts at the first dot and ends at the last.
const ITEM = "relative pl-5 before:absolute before:inset-y-0 before:left-[3px] before:w-px before:bg-input first:before:top-3.5 last:before:bottom-auto last:before:h-3.5 only:before:hidden";
const DOT: Record<ActivityRow["status"], string> = { done: "bg-success", error: "bg-danger", running: "bg-warning ring-1 ring-warning ring-offset-2 ring-offset-background" };

function duration(row: ActivityRow, now?: number): string {
  const end = row.status === "running" ? now : row.finishedAt;
  return row.startedAt === undefined || end === undefined ? "" : formatDuration(Math.max(0, Math.floor((end - row.startedAt) / 1000)));
}

function Chevron() {
  return <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 opacity-60 transition-transform group-aria-expanded/step:rotate-90" />;
}

function RowHead({ row, now, expandable = false }: { row: ActivityRow; now?: number; expandable?: boolean }) {
  const { title, strong } = stepText(row);
  const childCount = row.children?.length ?? 0;
  const childFailed = row.children?.filter((child) => child.status === "error").length ?? 0;
  const took = duration(row, now);
  return (
    <span data-activity-row={row.status} className="flex min-h-7 min-w-0 items-center gap-2 text-label text-muted-foreground">
      <span aria-hidden="true" className={`absolute top-[11px] left-0 size-[7px] rounded-full ${DOT[row.status]}`} />
      <span className={`truncate ${row.status === "running" ? "text-foreground" : ""}`}>{title}{strong && <> <span className="font-medium text-foreground">{strong}</span></>}</span>
      {childCount > 0 && <span className="shrink-0">{`· ${childCount} ${childCount === 1 ? "tool" : "tools"}`}</span>}
      {childFailed > 0 && <span className="shrink-0 text-destructive">{`· ${childFailed} failed`}</span>}
      {childCount > 0 && row.status === "running" && <span className="shrink-0">· running</span>}
      {row.status === "error" && <span className="shrink-0 text-destructive"> · failed</span>}
      {expandable && <Chevron />}
      {took && <span className="shrink-0 font-mono text-meta tabular-nums opacity-70">{took}</span>}
    </span>
  );
}

/** @adr ADR-0057.D1 */
function RowDetail({ row }: { row: ActivityRow }) {
  const [full, setFull] = useState(false);
  const output = row.output ? truncateOutput(row.output) : null;
  if (isShellTool(row.tool)) return (
    <div data-activity-detail className="mb-1.5 w-fit max-w-full space-y-1 font-mono text-meta text-muted-foreground">
      <Terminal outputProps={{ "data-activity-output": "" } as ComponentProps<"pre">} command={row.target?.trim() || row.label} output={output ? (full ? row.output ?? "" : output.shown + (output.truncated ? "…" : "")) : ""} running={row.status === "running"} copyText={async (text) => { try { await navigator.clipboard.writeText(row.output ?? text); return true; } catch { return false; } }} />
      {output?.truncated && <button type="button" data-activity-more className="underline hover:text-foreground" onClick={() => setFull(!full)}>{full ? "Show less" : "Show more"}</button>}
    </div>
  );
  return (
    <div data-activity-detail className="mb-1.5 w-fit max-w-full space-y-1 font-mono text-meta text-muted-foreground">
      {row.target && <pre className="whitespace-pre-wrap break-all">{row.target}</pre>}
      {output && <pre data-activity-output className="max-h-48 overflow-auto whitespace-pre-wrap break-all opacity-80">{full ? row.output : output.shown}{!full && output.truncated ? "…" : ""}</pre>}
      {output?.truncated && <button type="button" data-activity-more className="underline hover:text-foreground" onClick={() => setFull(!full)}>{full ? "Show less" : "Show more"}</button>}
    </div>
  );
}

/** @adr ADR-0057.D1 */
export function hasRowDetail(row: ActivityRow): boolean {
  if (row.kind !== "tool") return false;
  if (row.description && row.target) return true;
  const target = row.target?.trim() ?? "";
  const shownTarget = row.label.slice(row.label.indexOf(" ") + 1);
  return Boolean(row.output || (target && target !== shownTarget) || target.includes("\n") || target.length > LABEL_PREVIEW_CHARS);
}

/** @adr ADR-0057.D3 */
export function ActivityRowLine({ row, expandable = false, now }: { row: ActivityRow; expandable?: boolean; now?: number }) {
  const [open, setOpen] = useState(false);
  const children = row.children;
  const canOpen = Boolean(children?.length) || (expandable && hasRowDetail(row));
  const link = row.pullRequest;
  const pullRequest = link && <button type="button" data-activity-pr className="shrink-0 text-label text-foreground underline" onClick={() => { void openGitHubUrl(link.url); }}>PR #{link.number}</button>;
  if (!canOpen) return <div className={ITEM}><div className="flex items-center gap-2"><RowHead row={row} now={now} />{pullRequest}</div></div>;
  return (
    <Collapsible open={open} onOpenChange={setOpen} data-activity-expandable data-activity-group={children?.length ? true : undefined} className={ITEM}>
      <div className="flex items-center gap-2">
        <CollapsibleTrigger className="group/step min-w-0 cursor-pointer rounded-md text-left hover:text-foreground"><RowHead row={row} now={now} expandable /></CollapsibleTrigger>
        {pullRequest}
      </div>
      <CollapsibleContent>
        {hasRowDetail(row) && <RowDetail row={row} />}
        {children && children.length > 0 && <div data-activity-children>{children.map((child) => <ActivityRowLine key={child.key} row={child} expandable={expandable} now={now} />)}</div>}
      </CollapsibleContent>
    </Collapsible>
  );
}

function runningRow(rows: ActivityRow[]): ActivityRow | undefined {
  for (const row of [...rows].reverse()) {
    const found = runningRow(row.children ?? []) ?? (row.status === "running" && row.kind === "tool" ? row : undefined);
    if (found) return found;
  }
  return undefined;
}

/** @adr ADR-0057.D3 */
export function ToolActivity({ rows, toolCount, failed, countLabel, inProgress, elapsedSeconds, now, thoughts, defaultOpen = false, stopping = false, onStop }: ToolActivityProps) {
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = userOpen ?? defaultOpen;
  const [showAll, setShowAll] = useState(false);
  const hasMore = !inProgress && rows.length > VISIBLE_PREVIEW_ROWS;
  const earlier = inProgress ? Math.max(0, rows.length - VISIBLE_RUNNING_ROWS) : 0;
  const displayed = inProgress ? rows.slice(earlier) : showAll ? rows : previewRows(rows);
  const clock = inProgress ? now : undefined;
  const list = useRef<HTMLDivElement>(null);
  // While running, the newest step stays in view inside the capped list.
  useEffect(() => { if (inProgress && list.current) list.current.scrollTop = list.current.scrollHeight; }, [inProgress, open, rows.length]);
  const elapsed = elapsedSeconds === null ? "" : formatDuration(elapsedSeconds);
  const current = runningRow(rows);
  const label = current ? current.description ?? `Running ${current.tool}...` : "Thinking...";
  const failedRows = rows.filter((row) => row.status === "error" || row.children?.some((child) => child.status === "error"));

  return (
    <Collapsible data-feature="CHAT2-3" data-activity-state={inProgress ? "running" : "finished"} open={open} onOpenChange={setUserOpen} className="w-fit max-w-full text-label text-muted-foreground">
      <div className="flex max-w-full items-center gap-3">
        <CollapsibleTrigger className="group/step flex min-w-0 cursor-pointer items-center gap-2 rounded-md py-0.5 text-left hover:text-foreground">
          {inProgress && <span aria-hidden="true" className="flex shrink-0 gap-0.5">{[0, 150, 300].map((delay) => <span key={delay} className="size-1 animate-pulse rounded-full bg-warning motion-reduce:animate-none" style={{ animationDelay: `${delay}ms` }} />)}</span>}
          <span data-activity-summary className="min-w-0 truncate tabular-nums">
            {inProgress ? <span role="status">{label}</span> : countLabel}
            {failed > 0 && <span className="text-destructive"> · {failed} failed</span>}
            {elapsed && <span> · {elapsed}</span>}
          </span>
          <Chevron />
        </CollapsibleTrigger>
        {inProgress && onStop && <button type="button" aria-label="Stop" disabled={stopping} className="shrink-0 rounded text-meta uppercase hover:text-destructive disabled:opacity-60" onClick={onStop}>{stopping ? "Stopping…" : "Stop"}</button>}
      </div>
      {!open && failedRows.length > 0 && (
        <div data-activity-failed className="mt-1">
          {failedRows.map((row) => <ActivityRowLine key={row.key} row={row} expandable now={clock} />)}
        </div>
      )}
      <CollapsibleContent>
        <div ref={list} data-activity-list={toolCount} className="mt-1 max-h-[60vh] overflow-auto pl-px">
          {inProgress && thoughts && <p data-activity-thoughts className="mb-1 max-h-48 max-w-xl overflow-auto whitespace-pre-wrap text-xs leading-relaxed">{thoughts}</p>}
          {earlier > 0 && <p data-activity-earlier className="opacity-70">{earlier} earlier {earlier === 1 ? "action" : "actions"}</p>}
          {/* Wrapped so the timeline line starts and ends at the first and last step. */}
          <div>{displayed.map((row) => <ActivityRowLine key={row.key} row={row} expandable now={clock} />)}</div>
          {hasMore && <button type="button" data-activity-show-all className="underline hover:text-foreground" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${rows.length}`}</button>}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
