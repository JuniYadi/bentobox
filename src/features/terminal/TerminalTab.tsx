import * as React from "react";
import "@xterm/xterm/css/xterm.css";
import { terminalResize, terminalSshHosts } from "./api";
import { chooseHost, chosenHost, getTerminalSession } from "./sessions";

/** @adr ADR-0074.D1 @adr ADR-0074.D2 @adr ADR-0074.D3 */
export function TerminalTab({ id, projectPath, ssh, active }: { id: string; projectPath?: string; ssh: boolean; active: boolean }) {
  const [host, setHost] = React.useState<string | null>(() => chosenHost(id));
  if (ssh && host === null) return <HostPicker onPick={(picked) => { chooseHost(id, picked); setHost(picked); }} />;
  return <TerminalView id={id} cwd={projectPath} host={ssh ? host : null} active={active} />;
}

function HostPicker({ onPick }: { onPick: (host: string) => void }) {
  const [hosts, setHosts] = React.useState<string[] | null>(null);
  const [custom, setCustom] = React.useState("");
  React.useEffect(() => { terminalSshHosts().then(setHosts, () => setHosts([])); }, []);
  return <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3 text-xs">
    <div className="font-medium">Connect over SSH</div>
    {hosts === null ? <div className="text-muted-foreground">Loading ~/.ssh/config…</div> : hosts.length === 0 ? <div className="text-muted-foreground">No hosts in ~/.ssh/config.</div> : hosts.map((host) => <button key={host} type="button" className="rounded border px-2 py-1 text-left hover:bg-accent" onClick={() => onPick(host)}>{host}</button>)}
    <form className="flex gap-1" onSubmit={(event) => { event.preventDefault(); if (custom.trim()) onPick(custom.trim()); }}>
      <input aria-label="SSH host" className="min-w-0 flex-1 rounded border bg-transparent px-2 py-1" placeholder="user@host" value={custom} onChange={(event) => setCustom(event.target.value)} />
      <button type="submit" className="rounded border px-2 py-1">Connect</button>
    </form>
  </div>;
}

function TerminalView({ id, cwd, host, active }: { id: string; cwd?: string; host: string | null; active: boolean }) {
  const container = React.useRef<HTMLDivElement>(null);
  const sessionRef = React.useRef<ReturnType<typeof getTerminalSession> | null>(null);
  React.useEffect(() => {
    const el = container.current; if (!el) return;
    const session = getTerminalSession(id, cwd, host); sessionRef.current = session;
    // Re-attach the live xterm to this container; it keeps its scrollback and process.
    if (session.opened) el.appendChild(session.term.element!); else { session.term.open(el); session.opened = true; }
    const fit = () => { try { if (el.offsetParent) { session.fit.fit(); terminalResize(id, session.term.cols, session.term.rows).catch(() => {}); } } catch { /* hidden */ } };
    fit();
    const observer = new ResizeObserver(fit); observer.observe(el);
    return () => { observer.disconnect(); sessionRef.current = null; };
  }, [id, cwd, host]);
  React.useEffect(() => { if (active) requestAnimationFrame(() => { try { sessionRef.current?.fit.fit(); } catch { /* ignore */ } }); }, [active]);
  // Focus only follows an explicit click; mounting, switching or revealing the panel must not steal it from the prompt.
  return <div ref={container} className="min-h-0 min-w-0 flex-1 p-1" onMouseDown={() => sessionRef.current?.term.focus()} />;
}
