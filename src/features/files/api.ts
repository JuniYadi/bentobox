import { invoke } from "@tauri-apps/api/core";

/** @adr ADR-0060.D1 */
export interface FileEntry {
  name: string;
  kind: "dir" | "file" | "link";
  size: number;
  ignored: boolean;
}

/** @adr ADR-0060.D1 */
export interface DirListing {
  entries: FileEntry[];
  hiddenCount: number;
}

/** @adr ADR-0060.D1 */
export interface FilePreview {
  size: number;
  binary: boolean;
  truncated: boolean;
  content: string;
}

/** @adr ADR-0060.D1 */
export function listDir(root: string, relPath: string, showIgnored: boolean): Promise<DirListing> {
  return invoke<DirListing>("list_dir", { root, relPath, showIgnored });
}

/** @adr ADR-0060.D1 */
export function readFilePreview(root: string, relPath: string): Promise<FilePreview> {
  return invoke<FilePreview>("read_file_preview", { root, relPath });
}

/** Files under `root` matching an `@` query, best matches first. @adr ADR-0067.D3 */
export function searchFiles(root: string, query: string, limit = 20): Promise<string[]> {
  return invoke<string[]>("search_files", { root, query, limit });
}

/** @adr ADR-0076.D3 */
export interface EditableFile {
  content: string;
  modifiedMs: number;
  binary: boolean;
  tooLarge: boolean;
}

/** A whole text file for editing; binary and very large files come back flagged with no content. @adr ADR-0076.D3 */
export function readFileEditable(root: string, relPath: string): Promise<EditableFile> {
  return invoke<EditableFile>("read_file_editable", { root, relPath });
}

/**
 * Save an existing file; resolves to its new modification time. With `expectedModifiedMs` a file that changed on disk
 * is not overwritten and the rejection message starts with `conflict:`. @adr ADR-0076.D3
 */
export function writeFile(root: string, relPath: string, content: string, expectedModifiedMs: number | null): Promise<number> {
  return invoke<number>("write_file", { root, relPath, content, expectedModifiedMs });
}

/** The committed (HEAD) text of a file, or null when it has none. @adr ADR-0076.D4 */
export function readFileHead(root: string, relPath: string): Promise<string | null> {
  return invoke<string | null>("read_file_head", { root, relPath });
}
