import { useCallback, useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import {
  skillsCatalogInstall,
  skillsCatalogSearch,
  skillsDelete,
  skillsGet,
  skillsHarnessCompatibility,
  skillsList,
  skillsSave,
  type SkillCatalogEntry,
  type SkillDetail,
  type SkillHarnessStatus,
  type SkillSummary,
} from "./api";

/** @adr ADR-0085.D5 */
export interface SkillsSectionProps {
  projectPath?: string | null;
  listSkills?: (projectPath?: string | null) => Promise<SkillSummary[]>;
  getSkill?: (name: string, projectPath?: string | null) => Promise<SkillDetail>;
  saveSkill?: typeof skillsSave;
  deleteSkill?: typeof skillsDelete;
  searchCatalog?: typeof skillsCatalogSearch;
  installFromCatalog?: typeof skillsCatalogInstall;
  checkHarnesses?: typeof skillsHarnessCompatibility;
}

const CATALOG_PAGE_SIZE = 25;

/** @adr ADR-0085.D5 */
export function SkillsSection({
  projectPath = null,
  listSkills = skillsList,
  getSkill = skillsGet,
  saveSkill = skillsSave,
  deleteSkill = skillsDelete,
  searchCatalog = skillsCatalogSearch,
  installFromCatalog = skillsCatalogInstall,
  checkHarnesses = skillsHarnessCompatibility,
}: SkillsSectionProps) {
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [harnesses, setHarnesses] = useState<SkillHarnessStatus[]>([]);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogResults, setCatalogResults] = useState<SkillCatalogEntry[]>([]);
  const [catalogPage, setCatalogPage] = useState(0);
  const [searchingCatalog, setSearchingCatalog] = useState(false);
  const [installingPkg, setInstallingPkg] = useState<string | null>(null);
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
      const [list, compat] = await Promise.all([
        listSkills(projectPath),
        checkHarnesses().catch(() => [] as SkillHarnessStatus[]),
      ]);
      setSkills(list);
      setHarnesses(compat);
      setError(null);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setLoading(false);
    }
  }, [listSkills, checkHarnesses, projectPath]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleCatalogSearch = async () => {
    setSearchingCatalog(true);
    setError(null);
    try {
      const items = await searchCatalog(catalogQuery);
      setCatalogResults(items);
      setCatalogPage(0);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setSearchingCatalog(false);
    }
  };

  const handleCatalogInstall = async (pkg: string) => {
    setInstallingPkg(pkg);
    setError(null);
    try {
      const updated = await installFromCatalog({
        scope: "user",
        packageRef: pkg,
        projectPath,
      });
      setSkills(updated);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setInstallingPkg(null);
    }
  };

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

  const pagedCatalog = catalogResults.slice(
    catalogPage * CATALOG_PAGE_SIZE,
    (catalogPage + 1) * CATALOG_PAGE_SIZE,
  );
  const totalCatalogPages = Math.max(1, Math.ceil(catalogResults.length / CATALOG_PAGE_SIZE));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Skills are stored as <code className="font-mono">SKILL.md</code> folders and served via <code className="font-mono">list_skills</code> and <code className="font-mono">read_skill</code> on <code className="font-mono">bentobox</code>.
        </p>
        <Button size="sm" onClick={startNew}>New skill</Button>
      </div>

      {harnesses.length > 0 && (
        <div className="rounded-md border border-border px-3 py-2">
          <p className="mb-1.5 text-xs font-medium text-foreground">Harness Compatibility (requires mcpCapabilities.http)</p>
          <div className="flex flex-wrap gap-2">
            {harnesses.map((h) => (
              <span
                key={h.harness}
                title={h.reason}
                className="rounded border border-border bg-muted/40 px-2 py-0.5 text-xs text-foreground"
              >
                {h.display_name}:{" "}
                <span className={h.supported === false ? "text-destructive" : "text-muted-foreground"}>
                  {h.supported === true ? "Supported" : h.supported === false ? "Unavailable" : "Not probed"}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
          {error}
        </div>
      )}

      <div className="space-y-2 rounded-md border border-border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-medium text-foreground">Skills Catalog (skills.sh via npx skills)</p>
            <p className="text-xs text-muted-foreground">Search community skills and install them into your BentoBox library.</p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="search"
              value={catalogQuery}
              onChange={(e) => setCatalogQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleCatalogSearch();
              }}
              placeholder="Search skills (e.g. react, tdd)..."
              className="h-8 rounded-md border border-border bg-background px-2.5 text-sm text-foreground placeholder:text-muted-foreground"
            />
            <Button size="sm" variant="outline" onClick={() => void handleCatalogSearch()} disabled={searchingCatalog}>
              {searchingCatalog ? "Searching..." : "Search"}
            </Button>
          </div>
        </div>

        {pagedCatalog.length > 0 && (
          <div className="space-y-1.5 pt-1">
            {catalogResults.length > CATALOG_PAGE_SIZE && (
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{catalogResults.length} results</span>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="outline" disabled={catalogPage === 0} onClick={() => setCatalogPage((p) => Math.max(0, p - 1))}>
                    Previous
                  </Button>
                  <span>Page {catalogPage + 1} of {totalCatalogPages}</span>
                  <Button size="sm" variant="outline" disabled={catalogPage + 1 >= totalCatalogPages} onClick={() => setCatalogPage((p) => p + 1)}>
                    Next
                  </Button>
                </div>
              </div>
            )}
            <div className="divide-y divide-border rounded-md border border-border">
              {pagedCatalog.map((item) => (
                <div key={item.package_ref} className="flex items-center justify-between gap-2 px-3 py-1.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-foreground">{item.skill_name}</span>
                      <span className="truncate font-mono text-xs text-muted-foreground">{item.source}</span>
                      {item.installs && <span className="text-xs text-muted-foreground">{item.installs}</span>}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={installingPkg === item.package_ref}
                    onClick={() => void handleCatalogInstall(item.package_ref)}
                  >
                    {installingPkg === item.package_ref ? "Installing..." : "Install"}
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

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
        <p className="text-xs text-muted-foreground">No installed skills yet. Search the catalog above or create one.</p>
      ) : (
        <div className="divide-y divide-border rounded-md border border-border">
          {skills.map((skill) => (
            <div key={`${skill.scope}:${skill.name}`} className="flex items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium text-foreground">{skill.name}</span>
                  <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{skill.scope}</span>
                  {skill.overrides_user && (
                    <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">overrides user</span>
                  )}
                </div>
                {skill.description && <p className="truncate text-xs text-muted-foreground">{skill.description}</p>}
                {skill.files.length > 0 && (
                  <p className="truncate font-mono text-xs text-muted-foreground">Files: {skill.files.join(", ")}</p>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="outline" onClick={() => void startEdit(skill)}>Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => void handleDelete(skill)}>Delete</Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
