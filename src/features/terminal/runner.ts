import type { TerminalRunResult } from "./run";

type TerminalRunHandler = (command: string, cwd?: string) => Promise<TerminalRunResult>;
type TerminalSendHandler = (command: string, cwd?: string) => Promise<void>;

let handler: TerminalRunHandler | null = null;
let sendHandler: TerminalSendHandler | null = null;

/** @adr ADR-0074.D1 */
export function registerTerminalRunHandler(next: TerminalRunHandler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

/** @adr ADR-0074.D1 */
export function runInSidebarTerminal(command: string, cwd?: string): Promise<TerminalRunResult> {
  if (!handler) return Promise.reject(new Error("Terminal panel is unavailable"));
  return handler(command, cwd);
}

/** @adr ADR-0094.D1 */
export function registerTerminalSendHandler(next: TerminalSendHandler): () => void {
  sendHandler = next;
  return () => {
    if (sendHandler === next) sendHandler = null;
  };
}

/** @adr ADR-0094.D1 */
export function sendToSidebarTerminal(command: string, cwd?: string): Promise<void> {
  if (!sendHandler) return Promise.reject(new Error("Terminal panel is unavailable"));
  return sendHandler(command, cwd);
}
