import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { settingsGet, settingsSet } from "./api";

type CustomHarness = { id: string; name: string; command: string; args: string[] };

/** @adr ADR-0030.D3 */
export function CustomHarnesses({ onChanged }: { onChanged?: () => void }) {
  const [items, setItems] = useState<CustomHarness[]>([]);
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [args, setArgs] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    settingsGet("harness.custom").then((value) => { if (active && typeof value === "string") setItems(JSON.parse(value) as CustomHarness[]); }).catch((cause) => { if (active) setError(String(cause)); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);
  async function save(next: CustomHarness[]) {
    setBusy(true);
    try { await settingsSet("harness.custom", JSON.stringify(next)); setItems(next); setError(null); onChanged?.(); return true; }
    catch (cause) { setError(String(cause)); return false; }
    finally { setBusy(false); }
  }
  async function add() {
    const slug = name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
    const id = `custom-${slug}`;
    if (!slug || !command.trim() || items.some((item) => item.id === id)) { setError("Enter a unique harness name and executable command."); return; }
    const item = { id, name: name.trim(), command: command.trim(), args: args.split("\n").map((arg) => arg.trim()).filter(Boolean) };
    if (await save([...items, item])) { setName(""); setCommand(""); setArgs(""); }
  }
  return <section className="mt-6 space-y-3" aria-label="Custom harnesses">
    <h2 className="font-medium">Custom ACP harnesses</h2>
    <p className="text-sm text-muted-foreground">Provide an executable and one argument per line; no shell is used.</p>
    {error && <p role="alert">{error}</p>}
    {items.map((item) => <div key={item.id} className="flex items-center justify-between gap-2"><span>{item.name} · {item.command}</span><Button variant="outline" size="sm" disabled={busy} onClick={() => void save(items.filter((entry) => entry.id !== item.id))}>Remove {item.name}</Button></div>)}
    <Input aria-label="Custom harness name" value={name} disabled={busy} onChange={(event) => setName(event.target.value)} placeholder="Name" />
    <Input aria-label="Custom harness command" value={command} disabled={busy} onChange={(event) => setCommand(event.target.value)} placeholder="Executable command or absolute path" />
    <textarea aria-label="Custom harness arguments" value={args} disabled={busy} onChange={(event) => setArgs(event.target.value)} placeholder="Arguments, one per line" className="w-full rounded border bg-background p-2" />
    <Button disabled={busy} onClick={() => void add()}>Add custom harness</Button>
  </section>;
}
