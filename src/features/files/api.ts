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
