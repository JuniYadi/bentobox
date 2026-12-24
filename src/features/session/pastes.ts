import { invoke } from "@tauri-apps/api/core";

/** Thresholds past which a paste becomes a chip, or a file. @adr ADR-0096.D1 */
export const PASTE_LIMITS = { chipLines: 30, chipChars: 2000, fileChars: 20_000, excerptChars: 500 };

/** A paste chip decoded from the message block that stands for it. @adr ADR-0096.D3 */
export interface Paste { kind: "inline" | "file"; text: string; path: string | null; lines: number; chars: number }

const BLOCK = /<pasted-(text|file) id="([a-z0-9]+)" lines="(\d+)" chars="(\d+)">\n([\s\S]*?)\n<\/pasted-\1 id="\2">/g;

const normalize = (text: string) => text.replace(/\r\n?/g, "\n");
const lineCount = (text: string) => text.replace(/\n$/, "").split("\n").length;

/** Whether a pasted text stays in the editor (null), becomes an inline chip, or a file. @adr ADR-0096.D1 */
export function pasteKind(raw: string): Paste["kind"] | null {
  const text = normalize(raw);
  const chars = [...text].length;
  if (chars > PASTE_LIMITS.fileChars) return "file";
  return chars > PASTE_LIMITS.chipChars || lineCount(text) > PASTE_LIMITS.chipLines ? "inline" : null;
}

function block(tag: "text" | "file", source: string, body: string): string {
  let id = "";
  do id = Math.random().toString(36).slice(2, 10); while (!id || body.includes(id));
  return `<pasted-${tag} id="${id}" lines="${lineCount(source)}" chars="${[...source].length}">\n${body}\n</pasted-${tag} id="${id}">`;
}

/** Message block carrying the whole pasted text. @adr ADR-0096.D1 */
export function inlineEntry(raw: string): string {
  const text = normalize(raw);
  return block("text", text, text);
}

/** Message block for a saved paste: path reference plus head and tail cut by characters. @adr ADR-0096.D2 */
export function fileEntry(path: string, raw: string): string {
  const text = normalize(raw);
  const chars = [...text];
  const size = PASTE_LIMITS.excerptChars;
  return block("file", text, `[attached: ${path}]\nFirst ${size} characters:\n${chars.slice(0, size).join("")}\nLast ${size} characters:\n${chars.slice(-size).join("")}`);
}

/** Decodes a composer entry that is a paste block; null for a file path. @adr ADR-0096.D3 */
export function parsePaste(entry: string): Paste | null {
  const match = new RegExp(`^(?:${BLOCK.source})$`).exec(entry);
  if (!match) return null;
  const [, tag, , lines, chars, body] = match;
  const path = tag === "file" ? /^\[attached: (.+)\]$/m.exec(body)?.[1] ?? null : null;
  return { kind: tag === "file" ? "file" : "inline", text: body, path, lines: Number(lines), chars: Number(chars) };
}

/** Takes paste blocks out of a sent message so they render as chips. @adr ADR-0096.D3 */
export function extractPastes(source: string): { text: string; pastes: string[] } {
  const pastes: string[] = [];
  const text = source.replace(BLOCK, (entry) => { pastes.push(entry); return ""; });
  return { text: pastes.length ? text.replace(/\n{3,}/g, "\n\n").trim() : source, pastes };
}

/** Writes a paste into the app data directory and returns its path. @adr ADR-0096.D2 */
export function savePaste(text: string): Promise<string> {
  return invoke<string>("attachment_save_paste", { text: normalize(text) });
}

/** Reads a saved paste back for its preview. @adr ADR-0096.D3 */
export function readPaste(path: string): Promise<string> {
  return invoke<string>("attachment_read_paste", { path });
}
