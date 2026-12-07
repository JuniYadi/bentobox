import * as React from "react";
import { ChevronDown, ChevronRight, File, Folder, FolderOpen, Link2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "./context-menu";

/** @adr ADR-0060.D1 */
export interface FileTreeEntry {
  name: string;
  kind: "dir" | "file" | "link";
  ignored?: boolean;
}

/** @adr ADR-0060.D1 */
export interface FileTreeProps {
  /** Entries by folder path ("" is the root). A folder with no key has not been loaded yet. */
  entries: Record<string, FileTreeEntry[] | undefined>;
  expanded: ReadonlySet<string>;
  selected: string | null;
  onToggle: (path: string) => void;
  onSelect: (path: string) => void;
  onOpen?: (path: string) => void;
  /** Right-click actions for a row; no menu is attached when absent or empty. @adr ADR-0067.D1 */
  rowActions?: (path: string, kind: FileTreeEntry["kind"]) => FileTreeAction[];
  className?: string;
}

/** @adr ADR-0067.D1 */
export interface FileTreeAction { label: string; onSelect: () => void; disabled?: boolean }

interface Row { path: string; depth: number; entry: FileTreeEntry }

// Static classes so Tailwind sees them and no inline style is needed; deeper levels share the last step.
const INDENT = ["ps-1", "ps-4", "ps-7", "ps-10", "ps-[52px]", "ps-16", "ps-[76px]", "ps-[88px]"];

function join(parent: string, name: string) { return parent ? `${parent}/${name}` : name; }

function flatten(entries: FileTreeProps["entries"], expanded: ReadonlySet<string>, parent = "", depth = 0): Row[] {
  const rows: Row[] = [];
  for (const entry of entries[parent] ?? []) {
    const path = join(parent, entry.name);
    rows.push({ path, depth, entry });
    if (entry.kind === "dir" && expanded.has(path)) rows.push(...flatten(entries, expanded, path, depth + 1));
  }
  return rows;
}

/**
 * Read-only File Tree recipe: 28px rows, chevrons, arrow-key navigation.
 * Up/Down move, Right expands (or enters), Left collapses (or goes to the parent), Enter opens.
 *
 * @adr ADR-0060.D1
 * @adr ADR-0067.D1
 */
export function FileTree({ entries, expanded, selected, onToggle, onSelect, onOpen, rowActions, className }: FileTreeProps) {
  const clickTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => { if (clickTimer.current) clearTimeout(clickTimer.current); }, []);
  const rows = flatten(entries, expanded);
  const [focused, setFocused] = React.useState<string | null>(null);
  const refs = React.useRef(new Map<string, HTMLDivElement>());
  const active = rows.find((row) => row.path === (focused ?? selected))?.path ?? rows[0]?.path;
  const move = (path: string | undefined) => { if (path === undefined) return; setFocused(path); refs.current.get(path)?.focus(); };
  const onKeyDown = (event: React.KeyboardEvent, row: Row, index: number) => {
    const isDir = row.entry.kind === "dir";
    const open = expanded.has(row.path);
    switch (event.key) {
      case "ArrowDown": move(rows[index + 1]?.path); break;
      case "ArrowUp": move(rows[index - 1]?.path); break;
      case "ArrowRight":
        if (isDir && !open) onToggle(row.path);
        else if (isDir) move(rows[index + 1]?.path);
        break;
      case "ArrowLeft":
        if (isDir && open) onToggle(row.path);
        else if (row.depth > 0) move(row.path.slice(0, row.path.lastIndexOf("/")));
        break;
      case "Enter": case " ": if (isDir) onToggle(row.path); else onSelect(row.path); break;
      default: return;
    }
    event.preventDefault();
  };
  return (
    <div role="tree" aria-label="Project files" data-slot="file-tree" className={cn("text-meta", className)}>
      {rows.map((row, index) => {
        const isDir = row.entry.kind === "dir";
        const open = isDir && expanded.has(row.path);
        const Icon = row.entry.kind === "link" ? Link2 : isDir ? (open ? FolderOpen : Folder) : File;
        const actions = rowActions?.(row.path, row.entry.kind) ?? [];
        const item = (
          <div
            key={row.path}
            ref={(node) => { if (node) refs.current.set(row.path, node); else refs.current.delete(row.path); }}
            role="treeitem"
            aria-level={row.depth + 1}
            aria-expanded={isDir ? open : undefined}
            aria-selected={row.path === selected}
            data-path={row.path}
            tabIndex={row.path === active ? 0 : -1}
            title={row.path}
            className={cn(
              "flex h-7 cursor-pointer items-center gap-1 rounded-sm pe-2 outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring",
              row.path === selected && "bg-accent text-accent-foreground",
              row.entry.ignored && "opacity-50",
              INDENT[Math.min(row.depth, INDENT.length - 1)],
            )}
            onFocus={() => setFocused(row.path)}
            onClick={() => { if (isDir) onToggle(row.path); else if (!onOpen) onSelect(row.path); else { if (clickTimer.current) clearTimeout(clickTimer.current); clickTimer.current = setTimeout(() => { clickTimer.current = null; onSelect(row.path); }, 250); } }}
            onDoubleClick={() => { if (!isDir && onOpen) { if (clickTimer.current) clearTimeout(clickTimer.current); clickTimer.current = null; onOpen(row.path); } }}
            onKeyDown={(event) => onKeyDown(event, row, index)}
          >
            <span className="grid size-4 shrink-0 place-items-center text-muted-foreground">
              {isDir ? (open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />) : null}
            </span>
            <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 truncate">{row.entry.name}</span>
          </div>
        );
        if (!actions.length) return item;
        return (
          <ContextMenu key={row.path}>
            <ContextMenuTrigger asChild>{item}</ContextMenuTrigger>
            <ContextMenuContent>
              {actions.map((action) => <ContextMenuItem key={action.label} disabled={action.disabled} onSelect={action.onSelect}>{action.label}</ContextMenuItem>)}
            </ContextMenuContent>
          </ContextMenu>
        );
      })}
    </div>
  );
}
