import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { enable, disable, isEnabled } from "@tauri-apps/plugin-autostart";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { settingsGetAll, settingsSet } from "./api";
import { UpdatesSection } from "../updater/UpdatesSection";

/** @adr ADR-0030.D3 */
export function GeneralSection() {
  const [theme, setTheme] = useState("system");
  const [editor, setEditor] = useState("");
  const [showActivity, setShowActivity] = useState(false);
  const [fontSize, setFontSize] = useState("medium");
  const [projectFolder, setProjectFolder] = useState("");
  const [launchAtLogin, setLaunchAtLogin] = useState(false);
  const [autostartAvailable, setAutostartAvailable] = useState(false);
  const [updateChannel, setUpdateChannel] = useState("stable");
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
      setShowActivity(settings["general.show_activity"] === true);
      if (typeof settings["general.font_size"] === "string") setFontSize(settings["general.font_size"]);
      if (typeof settings["general.project_folder"] === "string") setProjectFolder(settings["general.project_folder"]);
      if (typeof settings["general.theme"] === "string") setTheme(settings["general.theme"]);
      if (typeof settings["general.update_channel"] === "string") setUpdateChannel(settings["general.update_channel"]);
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

  async function saveActivity(value: boolean) {
    try { await settingsSet("general.show_activity", value); setShowActivity(value); setError(null); }
    catch (cause) { setError(String(cause)); }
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

  async function saveAutostart(value: boolean) {
    try {
      await (value ? enable() : disable());
      try { await settingsSet("general.launch_at_login", value); }
      catch (cause) { await (value ? disable() : enable()); throw cause; }
      setLaunchAtLogin(value); setError(null);
    } catch (cause) { setError(String(cause)); }
  }

  async function saveUpdateChannel(value: string) {
    try { await settingsSet("general.update_channel", value); setUpdateChannel(value); setError(null); }
    catch (cause) { setError(String(cause)); }
  }

  return <div className="space-y-6">
    {error && <p role="alert">Could not save or load preferences: {error}</p>}
    {loadError && <p role="alert">Could not load preferences: {loadError}</p>}
    {!loaded && !loading && <Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>Retry loading preferences</Button>}
    <fieldset disabled={loading || !loaded} className="space-y-6">
    <label className="flex items-center justify-between gap-4">Theme
      <select aria-label="Theme" disabled={loading} value={theme} onChange={(event) => void saveTheme(event.target.value)} className="rounded border bg-background px-2 py-1">
        <option value="system">System</option><option value="dark">Dark</option><option value="light">Light</option>
      </select>
    </label>
    <label className="flex items-center justify-between gap-4">Font size <select disabled={loading} value={fontSize} onChange={(event) => void saveFontSize(event.target.value)} className="rounded border bg-background px-2 py-1"><option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option></select></label>
    <label className="block"><input type="checkbox" checked={launchAtLogin} disabled={loading || !autostartAvailable} onChange={(event) => void saveAutostart(event.target.checked)} /> Launch at login</label>
    <div><p>Default project folder</p><div className="flex gap-2"><Input aria-label="Default project folder" value={projectFolder} readOnly /><Button disabled={loading} variant="outline" onClick={() => void browseProjectFolder()}>Browse</Button></div></div>
    <label className="block"><input type="checkbox" checked={false} disabled readOnly /> Anonymous telemetry</label><p className="text-sm text-muted-foreground">BentoBox does not send telemetry data.</p>
    <label className="block">Update channel <select disabled={loading} value={updateChannel} onChange={(event) => void saveUpdateChannel(event.target.value)} className="rounded border bg-background px-2 py-1"><option value="stable">Stable</option><option value="beta">Beta</option></select></label>
    <label className="block">Editor command
      <Input aria-label="Editor command" disabled={loading} value={editor} onChange={(event) => setEditor(event.target.value)} onBlur={() => void saveEditor()} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} placeholder="System default" />
    </label>
    <label className="block"><input type="checkbox" checked={showActivity} disabled={loading} onChange={(event) => void saveActivity(event.target.checked)} /> Show activity by default</label>
    </fieldset>
    <UpdatesSection />
  </div>;
}
