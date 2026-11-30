import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  projectSettingsGet,
  projectSettingsSet,
  type ProjectSettings,
} from "@/features/settings/api";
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
  availableTeams?: string[];
  onChanged?: (settings: ProjectSettings) => void;
}

/** @adr ADR-0038.D3 */
export function ProjectSettingsPopover({
  projectId,
  isOpen,
  onClose,
  onToggle,
  harnesses,
  availableTeams = ["Core", "Frontend", "Infrastructure"],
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
  const [detectedHarnesses, setDetectedHarnesses] = useState<DetectedHarness[]>(harnesses ?? []);
  const [availableModels, setAvailableModels] = useState<ModelOption[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);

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
    setLoading(true);
    projectSettingsGet(projectId)
      .then((s) => {
        setSettings(s);
        setLoading(false);
      })
      .catch(() => setLoading(false));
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

  const updateSetting = async (partial: Partial<ProjectSettings>) => {
    const next = { ...settings, ...partial };
    setSettings(next);
    setSaveError(null);
    if (projectId) {
      try {
        await projectSettingsSet(projectId, next);
        onChanged?.(next);
      } catch (e) {
        setSaveError(`Failed to save settings: ${String(e)}`);
      }
    }
  };
  return (
    <div className="relative" data-feature="WT-7">
      <Button
        id="settings-button"
        variant="outline"
        size="sm"
        aria-expanded={isOpen}
        aria-controls="settings-popover"
        onClick={onToggle}
        className="inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium"
      >
        Project settings ⌄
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
          ) : (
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
                  <option value="">Default</option>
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
                  <option value="">(None)</option>
                  {availableTeams.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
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

              <p className="text-[11px] text-muted-foreground">Tasks can override these defaults.</p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
