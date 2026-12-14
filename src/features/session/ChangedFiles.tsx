import { DiffBlock } from "../../components/agents/diff-block";
import { routeFileLink } from "../files/links";
import { numberDiff } from "../agent-detail/diff";
import { changeTotals, type ChangedFile } from "./changes";

/** Colored "+A −D" counts for changed-file summaries. @adr ADR-0053.D2 */
export function LineCounts({ additions, deletions }: { additions: number | null; deletions: number | null }) {
  if (additions === null || deletions === null) return null;
  return (
    <span className="tabular-nums">
      <span className="text-success">+{additions}</span>{" "}
      <span className="text-danger">−{deletions}</span>
    </span>
  );
}

/**
 * End-of-turn list of changed files in a File Tree style: one 28px row per path with +A −D, each expanding to its numbered diff.
 * @adr ADR-0053.D2
 * @adr ADR-0059.D2
 * @adr ADR-0076.D4
 */
export function ChangedFiles({ files }: { files: ChangedFile[] }) {
  if (files.length === 0) return null;
  const totals = changeTotals(files);
  return <details data-feature="CHAT2-14" data-chat-role="changes" className="w-fit max-w-full rounded-md border border-border font-mono text-xs text-muted-foreground">
    <summary className="flex min-h-7 cursor-pointer items-center px-2">
      Changed {files.length} {files.length === 1 ? "file" : "files"}{totals.additions !== null && totals.deletions !== null && <span className="ml-2"><LineCounts additions={totals.additions} deletions={totals.deletions} /></span>}
    </summary>
    <ul aria-label="Changed files" className="border-t border-border px-1 py-1">
      {files.map((file) => <li key={file.path}>
        <details>
          <summary className="flex min-h-7 cursor-pointer items-center gap-2 rounded px-1 hover:bg-surface-elevated"><span className="min-w-0 flex-1 truncate" title={file.path}>{file.path}</span><span className="shrink-0"><LineCounts additions={file.additions} deletions={file.deletions} /></span></summary>
          <div className="ml-1 flex items-center gap-1.5">
            <button type="button" className="rounded border px-1.5 py-0.5 text-[11px] hover:bg-surface-elevated" onClick={() => routeFileLink(file.path)}>Open file</button>
            <button type="button" className="rounded border px-1.5 py-0.5 text-[11px] hover:bg-surface-elevated" onClick={() => window.dispatchEvent(new CustomEvent("bentobox-open-diff", { detail: file.path }))}>Open diff in tab</button>
          </div>
          {file.diffUnavailable && !file.diff
            ? <p className="px-1 italic">Diff unavailable</p>
            : file.diff
              ? <DiffBlock diff={file.diff} display={numberDiff(file.diff)} className="my-1 max-h-64" />
              : <p className="px-1">No diff content</p>}
        </details>
      </li>)}
    </ul>
  </details>;
}
