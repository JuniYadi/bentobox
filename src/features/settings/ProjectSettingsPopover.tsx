import { useEffect, useState } from "react";
import { Settings2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  projectSettingsGet,
  projectSettingsSet,
  type ProjectSettings,
} from "@/features/settings/api";
import { settingsGet } from "@/features/settings/api";
import { checkGitHubStatus } from "@/features/github/api";
import { teamsList, type Team } from "@/features/teams/api";
import {
  listDetectedHarnesses,
  agentListModels,
  type DetectedHarness,
  type ModelOption,
} from "@/features/agent/api";
/** @adr ADR-0038.D3 */
export interface ProjectSettingsPopoverProps {
  projectId?: number;
  isOpen: boolean;
  onClose: () => void;
  onToggle: () => void;
  harnesses?: DetectedHarness[];
  availableTeams?: Team[];
  onChanged?: (settings: ProjectSettings) => void;
}

/** @adr ADR-0038.D3 */
export function ProjectSettingsPopover({
  projectId,
  isOpen,
  onClose,
  onToggle,
  harnesses,
  availableTeams,
  onChanged,
}: ProjectSettingsPopoverProps) {
  const [settings, setSettings] = useState<ProjectSettings>({
    harness: null,
    model: null,
    effort: null,
    team: null,
    worktree: false,
  });
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [detectedHarnesses, setDetectedHarnesses] = useState<DetectedHarness[]>(harnesses ?? []);
  const [availableModels, setAvailableModels] = useState<ModelOption[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [globalEffort, setGlobalEffort] = useState<string | null>(null);
  const [globalTeam, setGlobalTeam] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadedTeams, setLoadedTeams] = useState<Team[]>([]);
  const [ghAccounts, setGhAccounts] = useState<string[]>([]);
  const [ghDefault, setGhDefault] = useState<string | null>(null);

  // @adr ADR-0075.D1
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    void Promise.all([checkGitHubStatus(), settingsGet("github.default_account")])
      .then(([status, def]) => { if (active) { setGhAccounts(status?.accounts ?? []); setGhDefault(typeof def === "string" && def ? def : null); } })
      .catch(() => {});
    return () => { active = false; };
  }, [isOpen]);

  useEffect(() => {
    if (harnesses && harnesses.length > 0) {
      setDetectedHarnesses(harnesses);
    } else if (isOpen) {
      void listDetectedHarnesses().then(setDetectedHarnesses).catch(() => {});
    }
  }, [isOpen, harnesses]);

  useEffect(() => {
    const harnessId = settings.harness || detectedHarnesses[0]?.capabilities.harness_id;
    if (!harnessId) {
      setAvailableModels([]);
      return;
    }
    void agentListModels(harnessId)
      .then((cat) => setAvailableModels(cat.models))
      .catch(() => {
        const found = detectedHarnesses.find((h) => h.capabilities.harness_id === harnessId);
        if (found?.capabilities.models) {
          setAvailableModels(found.capabilities.models.map((m) => ({ id: m, name: m })));
        } else {
          setAvailableModels([]);
        }
      });
  }, [settings.harness, detectedHarnesses]);
  useEffect(() => {
    if (!isOpen || !projectId) return;
    let active = true;
    setLoading(true);
    setSaveError(null);
    setLoadFailed(false);
    void Promise.all([projectSettingsGet(projectId), settingsGet("worktrees.default_opt_in"), settingsGet("routing.default_effort"), teamsList()])
      .then(([projectSettings, worktree, effort, teams]) => {
        if (!active) return;
        setGlobalEffort(typeof effort === "string" ? effort : null);
        setGlobalTeam(teams.find((team) => team.role === "orchestrator" && team.isDefault)?.name ?? null);
        setLoadedTeams(teams);
        setSettings(projectSettings ?? { harness: null, model: null, effort: null, team: null, worktree: worktree === true });
      })
      .catch((error) => { if (active) { setLoadFailed(true); setSaveError(`Failed to load settings: ${String(error)}`); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isOpen, projectId]);

  // Handle escape
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const updateSetting = (partial: Partial<ProjectSettings>) => {
    setSettings((current) => ({ ...current, ...partial }));
    setSaveError(null);
  };
  const saveSettings = async () => {
    if (!projectId || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await projectSettingsSet(projectId, settings);
      window.dispatchEvent(new Event("bentobox-project-settings-changed"));
      onChanged?.(settings);
    } catch (e) {
      setSaveError(`Failed to save settings: ${String(e)}`);
    } finally { setSaving(false); }
  };
  return (
    <div className="relative" data-feature="WT-7">
      <Button
        id="settings-button"
        variant="outline"
        size="sm"
        aria-expanded={isOpen}
        aria-controls="settings-popover"
        title="Project settings"
        onClick={onToggle}
        className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium"
      >
        <Settings2 className="size-3.5 lg:hidden" aria-hidden="true" />
        <span className="max-lg:sr-only">Project settings ⌄</span>
      </Button>

      {isOpen && (
        <section
          id="settings-popover"
          aria-label="Project settings"
          className="absolute right-0 top-9 z-50 w-72 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-lg"
        >
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Project settings</h2>
            <Button
              variant="ghost"
              size="icon"
              data-close="settings-popover"
              aria-label="Close project settings"
              onClick={onClose}
              className="h-6 w-6"
            >
              <X className="size-4" />
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Defaults for new tasks in this project</p>
          {saveError && (
            <p role="alert" className="mt-1 text-xs text-destructive">
              {saveError}
            </p>
          )}
          {loading ? (
            <p className="py-4 text-center text-xs text-muted-foreground">Loading settings…</p>
          ) : loadFailed ? null : (
            <div className="mt-2 space-y-2.5">
              <label className="grid gap-1 text-xs">
                <span>Default harness</span>
                <select
                  aria-label="Default harness"
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                  value={settings.harness ?? ""}
                  onChange={(e) => updateSetting({ harness: e.target.value || null, model: null })}
                >
                  <option value="">(Select default)</option>
                  {detectedHarnesses.map((h) => (
                    <option
                      key={h.capabilities.harness_id}
                      value={h.capabilities.harness_id}
                      disabled={!h.runnable}
                    >
                      {h.capabilities.display_name} {!h.runnable ? "(offline)" : ""}
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-1 text-xs">
                <span>Default model</span>
                <select
                  aria-label="Default model"
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                  value={settings.model ?? ""}
                  onChange={(e) => updateSetting({ model: e.target.value || null })}
                >
                  <option value="">Default model</option>
                  {availableModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-1 text-xs">
                <span>Default effort</span>
                <select
                  aria-label="Default effort"
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                  value={settings.effort ?? ""}
                  onChange={(e) => updateSetting({ effort: e.target.value || null })}
                >
                  <option value="">{globalEffort ? `Global default (${globalEffort})` : "Default"}</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </label>

              <label className="grid gap-1 text-xs">
                <span>Default team</span>
                <select
                  aria-label="Default team"
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                  value={settings.team ?? ""}
                  onChange={(e) => updateSetting({ team: e.target.value || null })}
                >
                  <option value="">{globalTeam ? `Global default (${globalTeam})` : "(None)"}</option>
                  {settings.team && !(availableTeams ?? loadedTeams).some((team) => team.id === settings.team) && <option value={settings.team} disabled>{settings.team} (unavailable)</option>}
                  {(availableTeams ?? loadedTeams).map((team) => (
                    <option key={team.id} value={team.id}>{team.name}</option>
                  ))}
                </select>
              </label>

              <label className="inline-flex items-center gap-2 py-1 text-xs text-muted-foreground">
                <Switch
                  aria-label="Worktree isolation by default"
                  checked={settings.worktree}
                  onCheckedChange={(checked) => updateSetting({ worktree: checked })}
                />
                <span>Worktree isolation by default</span>
              </label>

              {ghAccounts.length > 0 && (
                <label className="grid gap-1 text-xs">
                  <span>GitHub account</span>
                  <select
                    aria-label="GitHub account"
                    className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                    value={settings.github_account ?? ""}
                    onChange={(e) => updateSetting({ github_account: e.target.value || null })}
                  >
                    <option value="">{ghDefault ? `Default (${ghDefault})` : "Default (gh active account)"}</option>
                    {settings.github_account && !ghAccounts.includes(settings.github_account) && <option value={settings.github_account} disabled>{settings.github_account} (not logged in)</option>}
                    {ghAccounts.map((account) => <option key={account} value={account}>{account}</option>)}
                  </select>
                </label>
              )}

              <label className="grid gap-1 text-xs">
                <span>Source branch</span>
                <input
                  aria-label="Source branch"
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                  placeholder="origin/main"
                  value={settings.source_branch ?? ""}
                  onChange={(e) => updateSetting({ source_branch: e.target.value || null })}
                />
                <span className="text-[11px] text-muted-foreground">New worktrees branch from this ref (fetched first). Empty means origin/main.</span>
              </label>

              <p className="text-[11px] text-muted-foreground">Tasks can override these defaults.</p>
              <Button type="button" size="sm" disabled={saving || !projectId} onClick={() => void saveSettings()}>{saving ? "Saving…" : "Save"}</Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
