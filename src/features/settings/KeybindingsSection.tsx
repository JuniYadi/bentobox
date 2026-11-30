import { useEffect, useState } from "react";
import { defaultShortcuts, shortcutCode, type ShortcutAction, type ShortcutBindings } from "../../components/layout/keyboard";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { settingsGet, settingsSet } from "./api";

const labels: Record<ShortcutAction, string> = { left: "Toggle sidebar", right: "Toggle right panel", search: "Search sessions", "new-session": "New session", settings: "Open settings", shortcuts: "Keyboard shortcuts" };

/** @adr ADR-0030.D4 */
export function KeybindingsSection() {
  const [bindings, setBindings] = useState<ShortcutBindings>(() => defaultShortcuts(/Mac|iPhone|iPad/.test(navigator.platform)));
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setBusy(true);
    settingsGet("keyboard.bindings").then((value) => { if (!active) return; if (typeof value === "string") setBindings({ ...defaultShortcuts(/Mac|iPhone|iPad/.test(navigator.platform)), ...(JSON.parse(value) as Partial<ShortcutBindings>) }); setLoaded(true); setError(null); }).catch((cause) => { if (active) setError(String(cause)); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [retry]);
  useEffect(() => {
    if (!recording) return;
    document.documentElement.dataset.recordingShortcut = "true";
    const capture = (event: KeyboardEvent) => {
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.key === "Escape") { setRecording(null); return; }
      if (["Shift", "Control", "Meta", "Alt"].includes(event.key)) return;
      if (!event.metaKey && !event.ctrlKey && !event.altKey) { setError("A shortcut needs Ctrl, Alt or ⌘ together with a key."); setRecording(null); return; }
      const reserved = /Mac|iPhone|iPad/.test(navigator.platform)
        ? event.metaKey && ["KeyQ", "KeyW", "KeyH", "KeyM", "Tab"].includes(event.code)
        : (event.altKey && ["F4", "Tab"].includes(event.code)) || (event.ctrlKey && event.altKey && event.code === "Delete");
      const code = shortcutCode(event);
      if (reserved || Object.entries(bindings).some(([action, value]) => action !== recording && value === code)) {
        setError(reserved ? "This shortcut is reserved by the operating system." : "This shortcut is already in use."); setRecording(null); return;
      }
      const next = { ...bindings, [recording]: code };
      setBusy(true);
      void settingsSet("keyboard.bindings", JSON.stringify(next)).then(() => {
        setBindings(next); setError(null); window.dispatchEvent(new CustomEvent("bentobox-shortcuts", { detail: next }));
      }).catch((cause) => setError(String(cause))).finally(() => setBusy(false));
      setRecording(null);
    };
    window.addEventListener("keydown", capture, true);
    return () => { delete document.documentElement.dataset.recordingShortcut; window.removeEventListener("keydown", capture, true); };
  }, [recording, bindings]);
  const needle = query.trim().toLowerCase();
  const entries = (Object.keys(labels) as ShortcutAction[]).filter((action) => labels[action].toLowerCase().includes(needle) || bindings[action].toLowerCase().includes(needle));
  return <section className="space-y-3" aria-label="Keybindings">
    <Input aria-label="Search keybindings" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search keybindings" />
    {error && <p role="alert">{error}</p>}
    {!loaded && !busy && <Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>Retry loading shortcuts</Button>}
    {entries.length === 0 ? <p>No shortcuts match.</p> : entries.map((action) => <div key={action} className="flex items-center justify-between gap-4"><span>{labels[action]}</span><span>{bindings[action]}</span><Button variant="outline" disabled={busy || !loaded || (recording !== null && recording !== action)} onClick={() => { setError(null); setRecording(action); }}>{recording === action ? "Press a shortcut…" : "Record"}</Button></div>)}
  </section>;
}
