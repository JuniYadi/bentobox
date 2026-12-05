import { numberDiff } from "../agent-detail/diff";
import { changeTotals, formatLines, type ChangedFile } from "./changes";

/** End-of-turn list of changed files; each file expands to its numbered diff. @adr ADR-0053.D2 */
export function ChangedFiles({ files }: { files: ChangedFile[] }) {
  if (files.length === 0) return null;
  const totals = changeTotals(files);
  return <details data-feature="CHAT2-14" data-chat-role="changes" className="w-fit max-w-full rounded-md border border-border font-mono text-xs text-muted-foreground">
    <summary className="cursor-pointer px-2 py-1">
      Changed {files.length} {files.length === 1 ? "file" : "files"}{formatLines(totals.additions, totals.deletions) && <span className="ml-2 text-foreground">{formatLines(totals.additions, totals.deletions)}</span>}
    </summary>
    <ul className="space-y-1 border-t border-border px-2 py-1.5">
      {files.map((file) => <li key={file.path}>
        <details>
          <summary className="flex cursor-pointer gap-2"><span className="min-w-0 flex-1 truncate" title={file.path}>{file.path}</span><span className="shrink-0">{formatLines(file.additions, file.deletions)}</span></summary>
          {file.diffUnavailable && !file.diff
            ? <p className="italic">Diff unavailable</p>
            : <pre className="mt-1 max-h-64 overflow-auto whitespace-pre text-meta">{file.diff ? numberDiff(file.diff) : "No diff content"}</pre>}
        </details>
      </li>)}
    </ul>
  </details>;
}
