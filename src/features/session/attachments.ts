import { invoke } from "@tauri-apps/api/core";
import { parsePaste } from "./pastes";

/** Image extensions the composer accepts. @adr ADR-0048.D1 */
export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "tif", "tiff", "heic", "heif", "avif"];

/** Document extensions the composer accepts. @adr ADR-0048.D1 */
export const DOCUMENT_EXTENSIONS = ["pdf", "doc", "docx", "rtf", "odt", "ott", "txt", "md", "xls", "xlsx", "ods", "csv", "tsv", "ppt", "pptx", "odp", "epub"];

/** Code extensions the composer accepts; archives and other binaries stay out. @adr ADR-0048.D1 */
export const CODE_EXTENSIONS = ["ts", "tsx", "js", "jsx", "mjs", "cjs", "json"];

/** Native picker filters: one group so any accepted kind can be selected in the same pass. @adr ADR-0048.D1 */
export const attachmentFilters = [{ name: "Images, documents and code", extensions: [...IMAGE_EXTENSIONS, ...DOCUMENT_EXTENSIONS, ...CODE_EXTENSIONS] }];

/** Largest file a message may carry. @adr ADR-0048.D1 */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/** Most files one message may carry. @adr ADR-0048.D1 */
export const MAX_ATTACHMENTS = 10;

/** Filesystem facts the backend reports for one picked path. @adr ADR-0048.D1 */
export interface AttachmentStat { path: string; size: number | null; file: boolean }

/** What a pick produced: the paths to keep and, per dropped path, why. @adr ADR-0048.D1 */
export interface AttachmentReview { accepted: string[]; rejected: Array<{ path: string; reason: string }> }

const ACCEPTED_EXTENSIONS = new Set([...IMAGE_EXTENSIONS, ...DOCUMENT_EXTENSIONS, ...CODE_EXTENSIONS]);

/** Lowercase text after the last dot of the base name, or null when the name has no extension. @adr ADR-0048.D1 */
export function attachmentExtension(path: string): string | null {
  const name = path.split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : null;
}

/** Whether the path's extension is on the allow-list; the native filter is not trusted. @adr ADR-0048.D1 */
export function isAcceptedAttachment(path: string): boolean {
  const extension = attachmentExtension(path);
  return extension !== null && ACCEPTED_EXTENSIONS.has(extension);
}

/** The base name shown on the attachment chip. @adr ADR-0048.D2 */
export function attachmentLabel(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/**
 * Reviews freshly picked paths against the policy, counting the paths already attached toward the
 * file cap. Returns only the newly accepted paths; a path already attached is skipped quietly.
 * @adr ADR-0048.D1
 */
export function reviewAttachments(paths: string[], stats: AttachmentStat[], attached: string[] = []): AttachmentReview {
  const byPath = new Map(stats.map((stat) => [stat.path, stat]));
  const accepted: string[] = [];
  const rejected: AttachmentReview["rejected"] = [];
  const seen = new Set(attached);
  for (const path of paths) {
    if (!path.trim() || seen.has(path)) continue;
    seen.add(path);
    const stat = byPath.get(path);
    if (attached.length + accepted.length >= MAX_ATTACHMENTS) rejected.push({ path, reason: `over the ${MAX_ATTACHMENTS}-file limit` });
    else if (parsePaste(path)) accepted.push(path);
    else if (!stat) rejected.push({ path, reason: "could not be read" });
    else if (!stat.file) rejected.push({ path, reason: "not a file" });
    else if (!isAcceptedAttachment(path)) rejected.push({ path, reason: "not an image, document or code file" });
    else if (stat.size === null) rejected.push({ path, reason: "could not be read" });
    else if (stat.size > MAX_ATTACHMENT_BYTES) rejected.push({ path, reason: "larger than 10 MB" });
    else accepted.push(path);
  }
  return { accepted, rejected };
}

/** Marker line the composer writes for each attached file; the agent reads the file at that path. @adr ADR-0048.D2 */
export function attachmentLine(path: string): string {
  return `[attached: ${path.replace(/[\r\n]+/g, " ")}]`;
}

/** Append one marker line per attached path to the message text, skipping lines already present. @adr ADR-0048.D2 */
export function appendAttachments(prompt: string, paths: string[]): string {
  const lines = [...new Set(paths.filter((path) => path.trim()).map((path) => parsePaste(path) ? path : attachmentLine(path)))].filter((line) => !prompt.includes(line));
  if (lines.length === 0) return prompt;
  const separator = prompt === "" || prompt.endsWith("\n") ? "" : "\n";
  return `${prompt}${separator}${lines.join("\n")}\n`;
}

/** Whether the path has an accepted image extension. @adr ADR-0048.D1 */
export function isImageAttachment(path: string): boolean {
  const extension = attachmentExtension(path);
  return extension !== null && IMAGE_EXTENSIONS.includes(extension);
}

/** Splits `[attached: <image>]` lines out of a user message so they can render as thumbnails. @adr ADR-0048.D1 */
export function extractAttachedImages(source: string): { text: string; images: string[] } {
  const images: string[] = [];
  const remaining: string[] = [];
  for (const line of source.split(/\r?\n/)) {
    const match = /^\[attached:\s*(.+?)\]\s*$/.exec(line);
    if (match && isImageAttachment(match[1])) {
      if (!images.includes(match[1])) images.push(match[1]);
    } else {
      remaining.push(line);
    }
  }
  return { text: remaining.join("\n").trimEnd(), images };
}

const imageDataUrlCache = new Map<string, Promise<string>>();

/** Reads an attached image from disk as a data URL, caching successful loads in memory. @adr ADR-0048.D1 */
export function attachmentReadImage(path: string): Promise<string> {
  const cached = imageDataUrlCache.get(path);
  if (cached) return cached;
  const request = invoke<string>("attachment_read_image", { path }).catch((error) => {
    imageDataUrlCache.delete(path);
    throw error;
  });
  imageDataUrlCache.set(path, request);
  return request;
}

/** Reads file paths or screenshot images from the OS clipboard (saving images to a temp PNG). @adr ADR-0048.D1 */
export function attachmentReadClipboard(): Promise<string[]> {
  return invoke<string[]>("attachment_read_clipboard");
}

/** True when a paste event carries copied files or image data rather than plain text. @adr ADR-0048.D1 */
export function hasClipboardAttachment(data: DataTransfer | null): boolean {
  if (!data) return false;
  if (data.files && data.files.length > 0) return true;
  const types = Array.from(data.types ?? []);
  if (types.includes("Files") || types.some((type) => type.startsWith("image/"))) return true;
  return Array.from(data.items ?? []).some((item) => item.kind === "file");
}
