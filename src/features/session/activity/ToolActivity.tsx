import { useState, type ComponentProps } from "react";
import { AlertCircleIcon, CheckIcon, Loader2Icon } from "lucide-react";
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceDescription, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";
import { Terminal } from "@/components/chat/terminal";
import { failuresFirst, isShellTool, LABEL_PREVIEW_CHARS, previewRows, truncateOutput, VISIBLE_PREVIEW_ROWS, windowRows, type ActivityRow } from "./tools";

/** @adr ADR-0057.D1 */
export interface ToolActivityProps {
  rows: ActivityRow[];
  toolCount: number;
  failed: number;
  countLabel: string;
  inProgress: boolean;
  elapsedSeconds: number | null;
  defaultOpen?: boolean;
  stopping?: boolean;
  onStop?: () => void;
}

/** @adr ADR-0057.D1 */
function groupDotClass(status: ActivityRow["status"]): string {
  return status === "running" ? "animate-pulse bg-success" : status === "error" ? "bg-danger" : "bg-success";
}

/** @adr ADR-0057.D1 */
function compactLabel(row: ActivityRow): string {
  if (row.kind !== "tool" || !row.tool) return row.label;
  const prefix = `${row.tool} `;
  if (!row.label.startsWith(prefix)) return row.label;
  const rest = row.label.slice(prefix.length).trim();
  // Shorten bare absolute file paths to their basename; full path stays in expandable detail.
  if (rest.startsWith("/") && !rest.includes(" ")) {
    const base = rest.split("/").filter(Boolean).pop();
    if (base && base !== rest) return `${row.tool} ${base}`;
  }
  return row.label;
}

/** @adr ADR-0057.D1 */
function RowHead({ row }: { row: ActivityRow }) {
  const childCount = row.children?.length ?? 0;
  if (childCount > 0) {
    const childFailed = row.children!.filter((child) => child.status === "error").length;
    return (
      <TraceLine status={row.status === "done" ? undefined : row.status} data-activity-row={row.status}>
        <TraceIcon>
          <span className={`size-2 rounded-full ${groupDotClass(row.status)}`} />
        </TraceIcon>
        <TraceTitle className="font-medium text-foreground">{compactLabel(row)}</TraceTitle>
        <TraceDescription>{` · ${childCount} ${childCount === 1 ? "tool" : "tools"}`}</TraceDescription>
        {childFailed > 0 && <TraceDescription className="text-destructive">{` · ${childFailed} failed`}</TraceDescription>}
        {row.status === "running" && <TraceDescription> · running</TraceDescription>}
      </TraceLine>
    );
  }
  return (
    <TraceLine status={row.status === "done" ? undefined : row.status} data-activity-row={row.status}>
      <TraceIcon>
        {row.status === "running" ? <Loader2Icon className="animate-spin motion-reduce:animate-none" /> : row.status === "error" ? <AlertCircleIcon /> : <CheckIcon className="text-success" />}
      </TraceIcon>
      <TraceTitle>{compactLabel(row)}</TraceTitle>
      {row.detail && row.kind === "tool" && row.status !== "done" && <TraceDescription>{` · ${row.detail}`}</TraceDescription>}
    </TraceLine>
  );
}

/** @adr ADR-0057.D1 */
function RowDetail({ row }: { row: ActivityRow }) {
  const [full, setFull] = useState(false);
  const output = row.output ? truncateOutput(row.output) : null;
  if (isShellTool(row.tool)) return (
    <div data-activity-detail className="space-y-1 font-mono text-meta">
      <Terminal outputProps={{ "data-activity-output": "" } as ComponentProps<"pre">} command={row.target?.trim() || row.label} output={output ? (full ? row.output ?? "" : output.shown + (output.truncated ? "…" : "")) : ""} running={row.status === "running"} copyText={async (text) => { try { await navigator.clipboard.writeText(row.output ?? text); return true; } catch { return false; } }} />
      {output?.truncated && <button type="button" data-activity-more className="underline hover:text-foreground" onClick={() => setFull(!full)}>{full ? "Show less" : "Show more"}</button>}
    </div>
  );
  return (
    <div data-activity-detail className="space-y-1 font-mono text-meta">
      {row.target && <pre className="whitespace-pre-wrap break-all">{row.target}</pre>}
      {output && <pre data-activity-output className="max-h-48 overflow-auto whitespace-pre-wrap break-all opacity-80">{full ? row.output : output.shown}{!full && output.truncated ? "…" : ""}</pre>}
      {output?.truncated && <button type="button" data-activity-more className="underline hover:text-foreground" onClick={() => setFull(!full)}>{full ? "Show less" : "Show more"}</button>}
    </div>
  );
}

/** @adr ADR-0057.D1 */
export function hasRowDetail(row: ActivityRow): boolean {
  if (row.kind !== "tool") return false;
  const target = row.target?.trim() ?? "";
  const shownTarget = row.label.slice(row.label.indexOf(" ") + 1);
  return Boolean(row.output || (target && target !== shownTarget) || target.includes("\n") || target.length > LABEL_PREVIEW_CHARS);
}

/** @adr ADR-0057.D1 */
export function ActivityRowLine({ row, expandable = false }: { row: ActivityRow; expandable?: boolean }) {
  const [open, setOpen] = useState(false);
  const children = row.children;
  if (children?.length) {
    return (
      <TraceCollapsible open={open} onOpenChange={setOpen} data-activity-group data-activity-expandable className="py-0.5">
        <TraceCollapsibleTrigger><RowHead row={row} /></TraceCollapsibleTrigger>
        {open && (
          <TraceCollapsibleContent className="space-y-1.5">
            {hasRowDetail(row) && <RowDetail row={row} />}
            <Trace data-activity-children className="ml-1.5 mt-1 gap-1.5 border-l border-border pl-3.5">
              {children.map((child) => <ActivityRowLine key={child.key} row={child} expandable={expandable} />)}
            </Trace>
          </TraceCollapsibleContent>
        )}
      </TraceCollapsible>
    );
  }
  if (!expandable || !hasRowDetail(row)) return <RowHead row={row} />;
  return (
    <TraceCollapsible open={open} onOpenChange={setOpen} data-activity-expandable>
      <TraceCollapsibleTrigger><RowHead row={row} /></TraceCollapsibleTrigger>
      {open && <TraceCollapsibleContent><RowDetail row={row} /></TraceCollapsibleContent>}
    </TraceCollapsible>
  );
}

/** @adr ADR-0057.D1 */
export function ToolActivity({ rows, toolCount, failed, countLabel, inProgress, elapsedSeconds, defaultOpen = false, stopping = false, onStop }: ToolActivityProps) {
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const [showAll, setShowAll] = useState(false);
  const open = userOpen ?? defaultOpen;
  const elapsed = elapsedSeconds === null ? "" : ` · ${elapsedSeconds}s`;

  if (inProgress) {
    const { visible, earlier } = windowRows(rows);
    return (
      <div data-feature="CHAT2-3" data-activity-state="running" className="space-y-1.5 text-xs">
        <div className="flex w-fit max-w-full items-center gap-2 text-muted-foreground">
          <span data-activity-summary className="tabular-nums shimmer">Working{elapsed}{toolCount > 0 ? ` · ${toolCount} ${toolCount === 1 ? "tool" : "tools"}` : ""}</span>
          {failed > 0 && <span className="text-destructive">· {failed} failed</span>}
          {onStop && <button type="button" aria-label="Stop" disabled={stopping} className="rounded border border-border px-1.5 text-meta uppercase hover:bg-destructive hover:text-white disabled:opacity-60" onClick={onStop}>{stopping ? "Stopping…" : "Stop"}</button>}
        </div>
        <Trace data-activity-list className="ml-1.5 gap-1.5 border-l border-border pl-3.5">
          {earlier > 0 && <span data-activity-earlier className="text-muted-foreground/70">{earlier} earlier {earlier === 1 ? "action" : "actions"}</span>}
          {visible.map((row) => <ActivityRowLine key={row.key} row={row} expandable />)}
        </Trace>
      </div>
    );
  }

  const failedRows = rows.filter((row) => row.status === "error");
  const ordered = failuresFirst(rows);
  const hasMore = ordered.length > VISIBLE_PREVIEW_ROWS;
  const displayed = showAll ? ordered : previewRows(rows, VISIBLE_PREVIEW_ROWS);
  return (
    <TraceCollapsible data-feature="CHAT2-3" data-activity-state="finished" open={open} onOpenChange={setUserOpen} className="text-xs">
      <TraceCollapsibleTrigger>
        <TraceLine>
          <TraceTitle data-activity-summary>{countLabel}{failed > 0 && <span className="text-destructive"> · {failed} failed</span>}{elapsed}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      {!open && failedRows.length > 0 && (
        <Trace data-activity-failed className="ml-1.5 mt-1.5 gap-1.5 border-l border-border pl-3.5">
          {failedRows.map((row) => <ActivityRowLine key={row.key} row={row} expandable />)}
        </Trace>
      )}
      <TraceCollapsibleContent forceMount>
        <Trace data-activity-list className="ml-1.5 mt-1.5 max-h-[60vh] gap-1.5 overflow-auto border-l border-border pl-3.5">
          {displayed.map((row) => <ActivityRowLine key={row.key} row={row} expandable />)}
          {hasMore && (
            <button type="button" data-activity-show-all className="w-fit text-left text-muted-foreground underline hover:text-foreground" onClick={() => setShowAll((current) => !current)}>
              {showAll ? "Show fewer" : `Show all ${ordered.length}`}
            </button>
          )}
        </Trace>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}
