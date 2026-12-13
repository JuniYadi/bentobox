import { useCallback, useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import { skillsDelete, skillsGet, skillsList, skillsSave, type SkillDetail, type SkillSummary } from "./api";

/** @adr ADR-0085.D5 */
export interface SkillsSectionProps {
  projectPath?: string | null;
  listSkills?: (projectPath?: string | null) => Promise<SkillSummary[]>;
  getSkill?: (name: string, projectPath?: string | null) => Promise<SkillDetail>;
  saveSkill?: typeof skillsSave;
  deleteSkill?: typeof skillsDelete;
}

/** @adr ADR-0085.D5 */
export function SkillsSection({
  projectPath = null,
  listSkills = skillsList,
  getSkill = skillsGet,
  saveSkill = skillsSave,
  deleteSkill = skillsDelete,
}: SkillsSectionProps) {
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [scope, setScope] = useState<"user" | "project">("user");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [body, setBody] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listSkills(projectPath);
      setSkills(list);
      setError(null);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setLoading(false);
    }
  }, [listSkills, projectPath]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const startNew = () => {
    setScope("user");
    setName("");
    setDescription("");
    setBody("");
    setEditing(true);
  };

  const startEdit = async (skill: SkillSummary) => {
    try {
      const detail = await getSkill(skill.name, projectPath);
      setScope(detail.scope);
      setName(detail.name);
      setDescription(detail.description);
      setBody(detail.body);
      setEditing(true);
    } catch (cause) {
      setError(String(cause));
    }
  };

  const handleSave = async () => {
    setError(null);
    try {
      await saveSkill({ scope, name, description, body, projectPath });
      setEditing(false);
      await refresh();
    } catch (cause) {
      setError(String(cause));
    }
  };

  const handleDelete = async (skill: SkillSummary) => {
    setError(null);
    try {
      await deleteSkill({ scope: skill.scope, folderName: skill.folder_name, projectPath });
      await refresh();
    } catch (cause) {
      setError(String(cause));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          Skills are stored as <code className="font-mono">SKILL.md</code> folders and served to every harness via <code className="font-mono">list_skills</code> and <code className="font-mono">read_skill</code>.
        </p>
        <Button size="sm" onClick={startNew}>New skill</Button>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
          {error}
        </div>
      )}

      {editing && (
        <Card>
          <CardContent className="space-y-3 pt-4">
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Skill name (e.g. tdd)"
                className="h-8 rounded-md border border-border bg-background px-2.5 text-sm"
              />
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short description"
                className="h-8 rounded-md border border-border bg-background px-2.5 text-sm"
              />
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as "user" | "project")}
                aria-label="Skill scope"
                className="h-8 rounded-md border border-border bg-background px-2 text-sm"
              >
                <option value="user">User library</option>
                {projectPath && <option value="project">Project (.bentobox/skills)</option>}
              </select>
            </div>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={8}
              placeholder="Markdown instructions..."
              className="w-full rounded-md border border-border bg-background p-2.5 font-mono text-xs"
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
              <Button size="sm" onClick={() => void handleSave()}>Save skill</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <p className="text-xs text-muted-foreground">Loading skills...</p>
      ) : skills.length === 0 ? (
        <p className="text-xs text-muted-foreground">No skills yet. Create one to share reusable instructions across all harnesses.</p>
      ) : (
        <div className="space-y-2">
          {skills.map((skill) => (
            <Card key={`${skill.scope}:${skill.name}`}>
              <CardContent className="flex items-start justify-between gap-2 pt-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-foreground">{skill.name}</span>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{skill.scope}</span>
                    {skill.overrides_user && (
                      <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">overrides user</span>
                    )}
                  </div>
                  {skill.description && <p className="text-xs text-muted-foreground">{skill.description}</p>}
                  {skill.files.length > 0 && (
                    <p className="font-mono text-xs text-muted-foreground">Files: {skill.files.join(", ")}</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => void startEdit(skill)}>Edit</Button>
                  <Button size="sm" variant="ghost" onClick={() => void handleDelete(skill)}>Delete</Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
