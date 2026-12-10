import type { TerminalRunResult } from "./run";

type TerminalRunHandler = (command: string, cwd?: string) => Promise<TerminalRunResult>;

let handler: TerminalRunHandler | null = null;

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
