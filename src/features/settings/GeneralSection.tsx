import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { enable, disable, isEnabled } from "@tauri-apps/plugin-autostart";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { settingsGetAll, settingsSet } from "./api";
import { THEME_OPTIONS } from "./themes";

/** @adr ADR-0030.D3 */
export function GeneralSection() {
  const [theme, setTheme] = useState("system");
  const [editor, setEditor] = useState("");
  const [fontSize, setFontSize] = useState("medium");
  const [projectFolder, setProjectFolder] = useState("");
  const [launchAtLogin, setLaunchAtLogin] = useState(false);
  const [autostartAvailable, setAutostartAvailable] = useState(false);
  const [updateChannel, setUpdateChannel] = useState("stable");
  const [fileWrap, setFileWrap] = useState(true);
  const [savedEditor, setSavedEditor] = useState("");
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    settingsGetAll().then((settings) => {
      if (!active) return;
      if (typeof settings["general.font_size"] === "string") setFontSize(settings["general.font_size"]);
      if (typeof settings["general.project_folder"] === "string") setProjectFolder(settings["general.project_folder"]);
      if (typeof settings["general.theme"] === "string") setTheme(settings["general.theme"]);
      if (typeof settings["general.update_channel"] === "string") setUpdateChannel(settings["general.update_channel"]);
      if (typeof settings["general.file_wrap"] === "boolean") setFileWrap(settings["general.file_wrap"]);
      if (typeof settings["general.editor"] === "string") {
        setEditor(settings["general.editor"]);
        setSavedEditor(settings["general.editor"]);
      }
      setLoaded(true); setLoadError(null);
    }).catch((cause) => { if (active) setLoadError(String(cause)); }).finally(() => { if (active) setLoading(false); });
    void isEnabled().then((value) => { if (active) { setLaunchAtLogin(value); setAutostartAvailable(true); } }).catch((cause) => { if (active) setError(`Launch at login unavailable: ${String(cause)}`); });
    return () => { active = false; };
  }, [retry]);

  async function saveTheme(value: string) {
    try {
      await settingsSet("general.theme", value);
      setTheme(value);
      setError(null);
      window.dispatchEvent(new CustomEvent("bentobox-theme", { detail: value }));
    } catch (cause) { setError(String(cause)); }
  }

  async function saveEditor() {
    if (editor === savedEditor) return;
    try {
      await settingsSet("general.editor", editor);
      setSavedEditor(editor);
      setError(null);
    } catch (cause) { setError(String(cause)); }
  }


  async function saveFontSize(value: string) {
    try { await settingsSet("general.font_size", value); setFontSize(value); setError(null); window.dispatchEvent(new CustomEvent("bentobox-font-size", { detail: value })); }
    catch (cause) { setError(String(cause)); }
  }

  async function browseProjectFolder() {
    try {
      const folder = await open({ directory: true, multiple: false, ...(projectFolder ? { defaultPath: projectFolder } : {}) });
      if (folder !== null) { await settingsSet("general.project_folder", folder); setProjectFolder(folder); setError(null); }
    } catch (cause) { setError(String(cause)); }
  }

  // The operating system owns this state: the checkbox reads isEnabled() on load, so nothing is stored in settings.
  async function saveAutostart(value: boolean) {
    try { await (value ? enable() : disable()); setLaunchAtLogin(value); setError(null); }
    catch (cause) { setError(String(cause)); }
  }

  async function saveUpdateChannel(value: string) {
    try { await settingsSet("general.update_channel", value); setUpdateChannel(value); setError(null); }
    catch (cause) { setError(String(cause)); }
  }

  async function saveFileWrap(value: boolean) {
    try {
      await settingsSet("general.file_wrap", value);
      setFileWrap(value);
      setError(null);
      window.dispatchEvent(new CustomEvent("bentobox-file-wrap", { detail: value }));
    } catch (cause) { setError(String(cause)); }
  }

  return <div className="space-y-6">
    {error && <p role="alert">Could not save or load preferences: {error}</p>}
    {loadError && <p role="alert">Could not load preferences: {loadError}</p>}
    {!loaded && !loading && <Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>Retry loading preferences</Button>}
    <fieldset disabled={loading || !loaded} className="space-y-6">
    <div className="space-y-3" role="group" aria-label="Theme">
      <div className="flex items-center justify-between gap-4">
        <span>Theme</span>
        <button
          type="button"
          disabled={loading}
          aria-pressed={theme === "system"}
          data-theme-option="system"
          onClick={() => void saveTheme("system")}
          className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${theme === "system" ? "border-ring bg-muted text-foreground" : "bg-background text-muted-foreground hover:text-foreground"}`}
        >
          <span className="inline-flex items-center">
            <span className="h-2.5 w-2.5 rounded-full border border-border bg-white" />
            <span className="-ml-1 h-2.5 w-2.5 rounded-full border border-border bg-zinc-950" />
          </span>
          System
        </button>
      </div>
      {(["light", "dark"] as const).map((scheme) => (
        <div key={scheme} className="space-y-1.5">
          <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{scheme}</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {THEME_OPTIONS.filter((option) => option.scheme === scheme).map((option) => {
              const active = theme === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  disabled={loading}
                  aria-pressed={active}
                  data-theme-option={option.id}
                  onClick={() => void saveTheme(option.id)}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${active ? "border-ring bg-muted text-foreground ring-1 ring-ring" : "bg-card text-foreground hover:bg-muted/50"}`}
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium leading-tight">{option.label}</div>
                    <div className="mt-0.5 text-[11px] capitalize leading-tight text-muted-foreground">{option.scheme}</div>
                  </div>
                  <div className="flex shrink-0 items-center" aria-hidden="true">
                    {[0, 1, 2, 3].map((idx) => (
                      <span
                        key={idx}
                        data-theme-swatch={`${option.id}-${idx}`}
                        className={`theme-swatch h-3 w-3 rounded-full border border-black/20 dark:border-white/20 ${idx > 0 ? "-ml-1" : ""}`}
                      />
                    ))}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
    <label className="flex items-center justify-between gap-4">Font size <select disabled={loading} value={fontSize} onChange={(event) => void saveFontSize(event.target.value)} className="rounded border bg-background px-2 py-1"><option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option></select></label>
    <label className="block"><input type="checkbox" checked={launchAtLogin} disabled={loading || !autostartAvailable} onChange={(event) => void saveAutostart(event.target.checked)} /> Launch at login</label>
    <div><p>Default project folder</p><div className="flex gap-2"><Input aria-label="Default project folder" value={projectFolder} readOnly /><Button disabled={loading} variant="outline" onClick={() => void browseProjectFolder()}>Browse</Button></div></div>
    <label className="block"><input type="checkbox" checked={false} disabled readOnly /> Anonymous telemetry</label><p className="text-sm text-muted-foreground">BentoBox does not send telemetry data.</p>
    <label className="block">Update channel <select disabled={loading} value={updateChannel} onChange={(event) => void saveUpdateChannel(event.target.value)} className="rounded border bg-background px-2 py-1"><option value="stable">Stable</option><option value="beta">Beta</option></select></label>
    <label className="block"><input type="checkbox" checked={fileWrap} disabled={loading} onChange={(event) => void saveFileWrap(event.target.checked)} /> Wrap file review lines at 80 characters</label>
    <label className="block">Editor command
      <Input aria-label="Editor command" disabled={loading} value={editor} onChange={(event) => setEditor(event.target.value)} onBlur={() => void saveEditor()} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} placeholder="System default" />
    </label>
    </fieldset>
  </div>;
}
