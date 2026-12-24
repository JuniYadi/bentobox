import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ClipboardList, X } from "lucide-react";
import { parsePaste, readPaste, type Paste } from "../../features/session/pastes";
import { copyText } from "../../features/session/replies";

const count = (value: number, unit: string) => `${value.toLocaleString("en-US")} ${unit}${value === 1 ? "" : "s"}`;
const summary = (paste: Paste) => `Pasted text · ${count(paste.lines, "line")} · ${count(paste.chars, "char")} · ${paste.kind === "file" ? "sent as file" : "sent inline"}`;

function PastePreview({ paste, onClose, onEdit }: { paste: Paste; onClose: () => void; onEdit?: () => void }) {
  const [text, setText] = useState<string | null>(paste.path ? null : paste.text);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (!paste.path) return;
    let active = true;
    readPaste(paste.path).then((value) => { if (active) setText(value); }).catch((reason) => { if (active) setError(String(reason)); });
    return () => { active = false; };
  }, [paste.path]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  const action = "rounded-md border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50";
  return createPortal(<div role="dialog" aria-modal="true" aria-label="Pasted text preview" className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={onClose}>
    <div className="flex max-h-[92vh] w-[60rem] max-w-[92vw] flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl" onClick={(event) => event.stopPropagation()}>
      <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{summary(paste)}</p>
          {paste.path && <p className="truncate font-mono text-xs text-muted-foreground" title={paste.path}>{paste.path}</p>}
        </div>
        {onEdit && <button type="button" className={action} onClick={onEdit}>Edit as text</button>}
        <button type="button" className={action} disabled={text === null} onClick={async () => setCopied(await copyText(text ?? ""))}>{copied === null ? "Copy" : copied ? "Copied" : "Copy unavailable"}</button>
        <button type="button" aria-label="Close pasted text preview" className={action} onClick={onClose}><X className="size-4" aria-hidden="true" /></button>
      </div>
      {error ? <p role="alert" className="p-4 text-sm text-destructive">Could not read the pasted file: {error}</p>
        : text === null ? <p role="status" className="p-4 text-sm text-muted-foreground">Loading…</p>
        : <pre className="min-h-0 overflow-auto whitespace-pre-wrap break-all p-4 font-mono text-xs">{text}</pre>}
    </div>
  </div>, document.body);
}

/** Chip for one long paste, in the composer or a sent message; click to preview. @adr ADR-0096.D3 */
export function PasteChip({ entry, onRemove, onEdit }: { entry: string; onRemove?: () => void; onEdit?: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const paste = parsePaste(entry);
  if (!paste) return null;
  return <span className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-muted/60 px-2 py-1 font-mono text-xs">
    <button type="button" className="inline-flex min-w-0 items-center gap-1.5 hover:underline" onClick={() => setOpen(true)}><ClipboardList className="size-3.5 shrink-0" aria-hidden="true" /><span className="truncate">{summary(paste)}</span></button>
    {onRemove && <button type="button" aria-label="Remove pasted text" onClick={onRemove}><X className="size-3.5" aria-hidden="true" /></button>}
    {open && <PastePreview paste={paste} onClose={() => setOpen(false)} onEdit={onEdit && paste.kind === "inline" ? () => { setOpen(false); onEdit(paste.text); } : undefined} />}
  </span>;
}
