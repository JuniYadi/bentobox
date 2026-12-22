import { useEffect, useState, type FormEvent } from "react";
import { AlertCircle, Eye, EyeOff, RefreshCw } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  atlassianDisconnect,
  atlassianFetchProjectStatuses,
  atlassianGetStatus,
  atlassianOpenUrl,
  atlassianSaveCredentials,
  atlassianTestConnection,
  parseAtlassianError,
  type AtlassianDeploymentType,
  type AtlassianStatus,
} from "../atlassian/api";
import { settingsGetAll, settingsSet } from "./api";

function ToggleSwitch({
  id,
  label,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 text-[13px]">
      <span id={id}>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={id}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${
          checked ? "border-transparent bg-primary" : "border-input bg-muted"
        }`}
      >
        <span
          className={`pointer-events-none block size-3 rounded-full transition-transform ${
            checked ? "translate-x-3.5 bg-primary-foreground" : "translate-x-0.5 bg-muted-foreground"
          }`}
        />
      </button>
    </div>
  );
}

/** @adr ADR-0095.D1 @adr ADR-0095.D2 @adr ADR-0095.D4 */
export function AtlassianPreferences() {
  const [status, setStatus] = useState<AtlassianStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const [deploymentType, setDeploymentType] = useState<AtlassianDeploymentType>("cloud");
  const [siteUrl, setSiteUrl] = useState("");
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [defaultProject, setDefaultProject] = useState("");
  const [defaultStatus, setDefaultStatus] = useState("cat:active");
  const [defaultJql, setDefaultJql] = useState("");
  const [cachedStatuses, setCachedStatuses] = useState<string[]>([]);
  const [statusFetchMsg, setStatusFetchMsg] = useState<string | null>(null);
  const [fetchingStatuses, setFetchingStatuses] = useState(false);
  const [assignedToMe, setAssignedToMe] = useState(true);
  const [includeComments, setIncludeComments] = useState(true);
  const [warnAdfSimplified, setWarnAdfSimplified] = useState(true);

  useEffect(() => {
    let active = true;
    void atlassianGetStatus()
      .then((next) => {
        if (!active) return;
        setStatus(next);
        setDeploymentType(next.deployment_type);
        setSiteUrl(next.site_url);
        setEmail(next.email);
        setEditing(!next.connected);
      })
      .catch((cause) => {
        if (active) setAuthError(parseAtlassianError(cause).message);
      });

    void settingsGetAll()
      .then((values) => {
        if (!active) return;
        if (typeof values["atlassian.default_project"] === "string") setDefaultProject(values["atlassian.default_project"]);
        if (typeof values["atlassian.default_status"] === "string" && values["atlassian.default_status"]) {
          setDefaultStatus(values["atlassian.default_status"]);
        }
        if (typeof values["atlassian.default_jql"] === "string") setDefaultJql(values["atlassian.default_jql"]);
        if (typeof values["atlassian.cached_statuses"] === "string" && values["atlassian.cached_statuses"]) {
          try {
            const parsed = JSON.parse(values["atlassian.cached_statuses"]);
            if (Array.isArray(parsed)) setCachedStatuses(parsed.filter((s): s is string => typeof s === "string"));
          } catch {
            // Ignore malformed cached list.
          }
        }
        if (typeof values["atlassian.assigned_to_me"] === "boolean") setAssignedToMe(values["atlassian.assigned_to_me"]);
        if (typeof values["atlassian.include_comments"] === "boolean") setIncludeComments(values["atlassian.include_comments"]);
        if (typeof values["atlassian.warn_adf_simplified"] === "boolean") setWarnAdfSimplified(values["atlassian.warn_adf_simplified"]);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  async function handleTest() {
    setTesting(true);
    setAuthError(null);
    setFeedback("Checking /rest/api/3/myself …");
    try {
      const next = await atlassianTestConnection();
      setStatus(next);
      setFeedback(`Verified${next.account_name ? ` as ${next.account_name}` : ""}${next.latency_ms != null ? ` (${next.latency_ms}ms)` : ""}.`);
    } catch (cause) {
      const err = parseAtlassianError(cause);
      setFeedback(null);
      setAuthError(err.message);
    } finally {
      setTesting(false);
    }
  }

  async function handleSaveCredentials(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setAuthError(null);
    setFeedback(null);
    try {
      const next = await atlassianSaveCredentials({
        deployment_type: deploymentType,
        site_url: siteUrl,
        email,
        token: token.trim() ? token.trim() : undefined,
      });
      setStatus(next);
      setToken("");
      setEditing(false);
      setFeedback("Saved and verified · token stored in OS keychain.");
    } catch (cause) {
      const err = parseAtlassianError(cause);
      setAuthError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    setBusy(true);
    setAuthError(null);
    try {
      await atlassianDisconnect();
      setStatus((prev) =>
        prev
          ? { ...prev, configured: false, connected: false, account_name: null, last_verified_at: null }
          : null,
      );
      setToken("");
      setEditing(true);
      setFeedback("Token removed from OS keychain.");
    } catch (cause) {
      setAuthError(parseAtlassianError(cause).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleFetchStatuses() {
    const key = defaultProject.trim().toUpperCase();
    if (!key) {
      setStatusFetchMsg("Enter a project key first.");
      return;
    }
    setFetchingStatuses(true);
    setStatusFetchMsg(`Fetching /project/${key}/statuses …`);
    try {
      const list = await atlassianFetchProjectStatuses(key);
      setDefaultProject(key);
      setCachedStatuses(list);
      setStatusFetchMsg(`${list.length} statuses fetched via /project/${key}/statuses · cached`);
    } catch (cause) {
      setStatusFetchMsg(parseAtlassianError(cause).message);
    } finally {
      setFetchingStatuses(false);
    }
  }

  async function saveSetting(key: string, value: string | boolean) {
    try {
      await settingsSet(key, value);
    } catch (cause) {
      setAuthError(String(cause));
    }
  }

  const connected = status?.connected === true;

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-lg border border-border bg-card p-4" aria-label="Connection status">
        <div className="flex flex-wrap items-center gap-3">
          <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-md bg-muted font-mono text-[11px] font-medium text-foreground">Jr</span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="font-medium">{deploymentType === "data_center" ? "Jira Data Center" : "Jira Cloud"}</span>
              <span className="inline-flex items-center gap-1.5 text-[13px]">
                <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${connected ? "bg-emerald-500" : "bg-muted-foreground"}`} />
                {connected ? "Connected" : "Not connected"}
              </span>
            </div>
            <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
              {connected
                ? `${status?.account_name ?? status?.email ?? "Authenticated"} · ${status?.site_url}`
                : "No verified Atlassian connection yet"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {connected && (
              <>
                <Button type="button" variant="outline" size="sm" disabled={testing || busy} onClick={() => void handleTest()}>
                  <RefreshCw className={`size-3.5 ${testing ? "animate-spin" : ""}`} />
                  Test
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setEditing((v) => !v)}>
                  {editing ? "Close editor" : "Edit connection"}
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={busy} className="text-muted-foreground hover:text-destructive" onClick={() => void handleDisconnect()}>
                  Disconnect
                </Button>
              </>
            )}
          </div>
        </div>
        {feedback && <p className="mt-2.5 text-[13px] text-muted-foreground" aria-live="polite">{feedback}</p>}
      </section>

      {editing && (
        <section className="rounded-lg border border-border bg-card p-4" aria-label="Authentication">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-medium">Authentication</h2>
              <p className="mt-0.5 text-[13px] text-muted-foreground">Stored in OS keychain, never written to project files.</p>
            </div>
            <div className="flex items-center gap-1 rounded-md border border-border bg-background p-0.5" role="radiogroup" aria-label="Deployment type">
              <button
                type="button"
                role="radio"
                aria-checked={deploymentType === "cloud"}
                onClick={() => setDeploymentType("cloud")}
                className={`h-7 rounded-sm px-3 text-[13px] ${deploymentType === "cloud" ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                Cloud
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={deploymentType === "data_center"}
                onClick={() => setDeploymentType("data_center")}
                className={`h-7 rounded-sm px-3 text-[13px] ${deploymentType === "data_center" ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                Data Center
              </button>
            </div>
          </div>

          {authError && (
            <div role="alert" className="mt-3 flex items-start gap-2 rounded-md border border-destructive/50 bg-background px-3 py-2 text-[13px]">
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
              <span>{authError}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleSaveCredentials(e)} className="mt-4 flex flex-col gap-3.5">
            <div className="grid gap-3.5 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-[13px] font-medium">
                Site URL
                <Input
                  type="url"
                  value={siteUrl}
                  onChange={(e) => setSiteUrl(e.target.value)}
                  placeholder={deploymentType === "cloud" ? "https://your-org.atlassian.net" : "https://jira.internal.company.com"}
                  className="h-8 font-mono text-xs"
                  required
                />
              </label>
              {deploymentType === "cloud" && (
                <label className="flex flex-col gap-1.5 text-[13px] font-medium">
                  Account email
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="h-8 text-[13px]"
                    required
                  />
                </label>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="atlassian-api-token" className="text-[13px] font-medium">
                  {deploymentType === "cloud" ? "API Token" : "Personal Access Token (PAT)"}
                </label>
                {deploymentType === "cloud" && (
                  <button
                    type="button"
                    onClick={() => void atlassianOpenUrl("https://id.atlassian.com/manage-profile/security/api-tokens").catch(() => {})}
                    className="text-[13px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  >
                    Create token ↗
                  </button>
                )}
              </div>
              <div className="flex h-8 items-center rounded-md border border-input bg-background px-3 focus-within:border-ring">
                <input
                  id="atlassian-api-token"
                  type={showToken ? "text" : "password"}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={connected ? "Leave blank to keep existing token" : "Paste your Atlassian API token"}
                  className="min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground outline-none"
                />
                <button
                  type="button"
                  aria-label="Show or hide token"
                  onClick={() => setShowToken((v) => !v)}
                  className="ml-2 text-muted-foreground hover:text-foreground"
                >
                  {showToken ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>

            <div className="mt-1 flex items-center justify-between border-t border-border pt-3">
              <span className="text-[13px] text-muted-foreground">Keychain: <span className="font-mono text-xs">bentobox.atlassian.token</span></span>
              <div className="flex items-center gap-2">
                {connected && (
                  <Button type="button" variant="outline" size="sm" onClick={() => setEditing(false)}>Cancel</Button>
                )}
                <Button type="submit" size="sm" disabled={busy}>
                  {busy ? "Verifying…" : "Save & verify"}
                </Button>
              </div>
            </div>
          </form>
        </section>
      )}

      <section className="rounded-lg border border-border bg-card p-4" aria-label="Jira defaults">
        <h2 className="font-medium">Defaults</h2>
        <p className="mt-0.5 text-[13px] text-muted-foreground">Initial filters applied when opening the Jira panel in this workspace.</p>

        <div className="mt-4 grid gap-3.5 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="atlassian-default-project" className="text-[13px] font-medium">Default project key</label>
            <div className="flex items-center gap-2">
              <Input
                id="atlassian-default-project"
                value={defaultProject}
                onChange={(e) => setDefaultProject(e.target.value)}
                onBlur={() => void saveSetting("atlassian.default_project", defaultProject.trim().toUpperCase())}
                placeholder="e.g. BENTO"
                className="h-8 flex-1 font-mono text-xs"
              />
              <Button type="button" variant="outline" size="sm" disabled={fetchingStatuses || !connected} onClick={() => void handleFetchStatuses()}>
                {fetchingStatuses ? "Fetching…" : "Fetch"}
              </Button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="atlassian-default-status" className="text-[13px] font-medium">Default status filter</label>
            <select
              id="atlassian-default-status"
              value={defaultStatus}
              onChange={(e) => {
                setDefaultStatus(e.target.value);
                void saveSetting("atlassian.default_status", e.target.value);
              }}
              className="h-8 rounded-md border border-input bg-background px-2.5 text-[13px] text-foreground outline-none focus-visible:border-ring"
            >
              <optgroup label="Categories (all Jira)">
                <option value="cat:active">Active (exclude Done)</option>
                <option value="cat:all">All statuses</option>
                <option value="cat:new">To Do</option>
                <option value="cat:indeterminate">In Progress</option>
                <option value="cat:done">Done</option>
              </optgroup>
              {cachedStatuses.length > 0 && (
                <optgroup label={`${defaultProject || "Project"} workflow (fetched)`}>
                  {cachedStatuses.map((name) => (
                    <option key={name} value={`status:${name}`}>{name}</option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
        </div>
        {statusFetchMsg && <p className="mt-2 text-[13px] text-muted-foreground" aria-live="polite">{statusFetchMsg}</p>}

        <label className="mt-4 flex flex-col gap-1.5 text-[13px] font-medium">
          <span>Custom JQL <span className="font-normal text-muted-foreground">(optional)</span></span>
          <Input
            value={defaultJql}
            onChange={(e) => setDefaultJql(e.target.value)}
            onBlur={() => void saveSetting("atlassian.default_jql", defaultJql.trim())}
            placeholder='sprint in openSprints() AND status != "Won&apos;t Do"'
            className="h-8 font-mono text-xs"
          />
        </label>

        <div className="mt-4 flex flex-col gap-3 border-t border-border pt-4">
          <ToggleSwitch
            id="atl-lbl-assigned"
            label="Assigned to me by default"
            checked={assignedToMe}
            onChange={(next) => {
              setAssignedToMe(next);
              void saveSetting("atlassian.assigned_to_me", next);
            }}
          />
          <ToggleSwitch
            id="atl-lbl-comments"
            label="Include recent comments in prompt"
            checked={includeComments}
            onChange={(next) => {
              setIncludeComments(next);
              void saveSetting("atlassian.include_comments", next);
            }}
          />
          <ToggleSwitch
            id="atl-lbl-adf"
            label="Warn when ADF blocks are simplified"
            checked={warnAdfSimplified}
            onChange={(next) => {
              setWarnAdfSimplified(next);
              void saveSetting("atlassian.warn_adf_simplified", next);
            }}
          />
        </div>
      </section>
    </div>
  );
}
