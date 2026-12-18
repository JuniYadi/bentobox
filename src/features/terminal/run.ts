import { terminalWrite } from "./api";
import type { TerminalSession } from "./sessions";

/** @adr ADR-0074.D1 */
export interface TerminalRunResult {
  output: string;
  exitCode: number;
}

const MAX_CAPTURE_CHARS = 32_000;
const SHELL_FENCE_RE = /```(?:sh|bash|zsh|shell|fish|console|terminal)\r?\n([\s\S]*?)```/i;

/** @adr ADR-0074.D1 */
export function extractFirstShellCommand(markdown: string): string | null {
  const match = SHELL_FENCE_RE.exec(markdown);
  if (!match) return null;
  const firstLine = match[1].trim().split(/\r?\n/)[0]?.trim() ?? "";
  return firstLine ? (firstLine.length > 120 ? `${firstLine.slice(0, 117)}...` : firstLine) : null;
}

/** @adr ADR-0074.D1 */
export function stripAnsi(input: string): string {
  return input
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[@-Z\\-_]/g, "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function truncateOutput(text: string): string {
  if (text.length <= MAX_CAPTURE_CHARS) return text;
  const head = text.slice(0, 8_000);
  const tail = text.slice(-(MAX_CAPTURE_CHARS - 8_000));
  return `${head}\n\n[...output truncated...]\n\n${tail}`;
}

function formatCommandScript(command: string, cwd?: string): string {
  const cdPart = cwd ? `cd -- ${shellQuote(cwd)} && ` : "";
  const trimmed = command.replace(/\r\n/g, "\n").replace(/\n+$/, "");
  return `${cdPart}{\n${trimmed}\n}`;
}

/** Sends a command to the terminal PTY without waiting for exit or capturing output. @adr ADR-0094.D1 */
export async function sendCommandToSession(
  session: Pick<TerminalSession, "id" | "ready">,
  command: string,
  options?: { cwd?: string; write?: (id: string, data: string) => Promise<void> },
): Promise<void> {
  await session.ready;
  const write = options?.write ?? terminalWrite;
  await write(session.id, `${formatCommandScript(command, options?.cwd)}\n`);
}

/** @adr ADR-0074.D1 */
export async function runCommandInSession(
  session: Pick<TerminalSession, "id" | "ready" | "listeners" | "exitListeners">,
  command: string,
  options?: { cwd?: string; write?: (id: string, data: string) => Promise<void> },
): Promise<TerminalRunResult> {
  await session.ready;

  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const startMarker = `__BENTOBOX_START_${token}__`;
  const endRegex = new RegExp(`(?:^|\\n)__BENTOBOX_END_${token}__:(\\d+)(?:\\n|$)`);
  const write = options?.write ?? terminalWrite;

  return new Promise<TerminalRunResult>((resolve, reject) => {
    let buffer = "";
    let settled = false;

    const cleanup = () => {
      session.listeners.delete(onData);
      session.exitListeners.delete(onExit);
    };

    const onData = (chunk: string) => {
      if (settled) return;
      buffer += stripAnsi(chunk);
      const startIndex = buffer.indexOf(startMarker);
      if (startIndex === -1) return;
      const afterStart = buffer.slice(startIndex + startMarker.length);
      const endMatch = endRegex.exec(afterStart);
      if (!endMatch) return;

      settled = true;
      cleanup();
      const captured = afterStart.slice(0, endMatch.index).replace(/^\n+|\n+$/g, "");
      resolve({ output: truncateOutput(captured), exitCode: Number(endMatch[1]) });
    };

    const onExit = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Terminal closed before command finished"));
    };

    session.listeners.add(onData);
    session.exitListeners.add(onExit);

    const script = `printf '\\n__BENTOBOX_START_%s__\\n' '${token}'; ${formatCommandScript(command, options?.cwd)}; printf '\\n__BENTOBOX_END_%s__:%d\\n' '${token}' $?\n`;

    write(session.id, script).catch((error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    });
  });
}
