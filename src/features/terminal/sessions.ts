import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { onTerminalExit, onTerminalOutput, terminalClose, terminalOpen, terminalWrite } from "./api";

/** @adr ADR-0074.D3 */
export interface TerminalSession {
  id: string;
  term: Terminal;
  fit: FitAddon;
  host: string | null;
  opened: boolean;
  ready: Promise<void>;
  listeners: Set<(data: string) => void>;
  exitListeners: Set<() => void>;
  stop: () => void;
}

const sessions = new Map<string, TerminalSession>();
const pendingHost = new Map<string, string>();

/** @adr ADR-0074.D2 The SSH host picked for a tab, kept app-wide so it survives a project switch. */
export const chosenHost = (id: string) => pendingHost.get(id) ?? null;
/** @adr ADR-0074.D2 */
export const chooseHost = (id: string, host: string) => { pendingHost.set(id, host); };

/** @adr ADR-0074.D3 Returns the live session for a tab, starting its PTY on first use. Sessions outlive the panel
 * that shows them, so switching project only detaches the view. */
export function getTerminalSession(id: string, cwd: string | undefined, host: string | null): TerminalSession {
  const existing = sessions.get(id);
  if (existing) return existing;
  const term = new Terminal({ cursorBlink: true, fontSize: 12, fontFamily: "ui-monospace, Menlo, monospace", scrollback: 5000 });
  const fit = new FitAddon(); term.loadAddon(fit);
  const unlisten: Array<() => void> = [];
  const listeners = new Set<(data: string) => void>();
  const exitListeners = new Set<() => void>();
  let closed = false;
  let resolveReady!: () => void;
  let rejectReady!: (reason?: unknown) => void;
  const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  ready.catch(() => {});
  const session: TerminalSession = {
    id, term, fit, host, opened: false, ready, listeners, exitListeners,
    stop: () => {
      closed = true;
      unlisten.forEach((fn) => fn());
      for (const listener of exitListeners) listener();
      exitListeners.clear();
      listeners.clear();
      rejectReady(new Error("Terminal closed"));
      terminalClose(id).catch(() => {});
      term.dispose();
      sessions.delete(id);
      pendingHost.delete(id);
    },
  };
  sessions.set(id, session);
  term.onData((data) => { terminalWrite(id, data).catch(() => {}); });
  (async () => {
    const [out, exit] = await Promise.all([
      onTerminalOutput(id, (data) => {
        term.write(data);
        for (const listener of listeners) listener(data);
      }),
      onTerminalExit(id, () => {
        term.write("\r\n[process exited]\r\n");
        for (const listener of exitListeners) listener();
      }),
    ]);
    if (closed) { out(); exit(); return; }
    unlisten.push(out, exit);
    try {
      await terminalOpen(id, cwd, host, term.cols, term.rows);
      if (closed) { terminalClose(id).catch(() => {}); rejectReady(new Error("Terminal closed")); }
      else resolveReady();
    } catch (error) {
      term.write(`\r\n${String(error)}\r\n`);
      rejectReady(error);
    }
  })();
  return session;
}

/** @adr ADR-0074.D3 Kills the shell or ssh process; call only when the user closes the tab. */
export function closeTerminalSession(id: string) {
  const session = sessions.get(id);
  if (session) session.stop(); else { pendingHost.delete(id); terminalClose(id).catch(() => {}); }
}
