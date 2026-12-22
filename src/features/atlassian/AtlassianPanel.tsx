import { useCallback, useEffect, useState } from "react";
import { AlertCircle, AlertTriangle, ExternalLink, Lock, RefreshCw, Search } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { Markdown } from "../../components/markdown/Markdown";
import { settingsGetAll } from "../settings/api";
import {
  atlassianFetchProjectStatuses,
  atlassianGetIssueDetail,
  atlassianGetStatus,
  atlassianOpenUrl,
  atlassianSearchIssues,
  parseAtlassianError,
  type AtlassianError,
  type JiraIssueDetail,
  type JiraIssueSummary,
} from "./api";
import { buildJiraIssuePrompt } from "./prompt";

function statusDotClass(category: string): string {
  switch (category) {
    case "new":
      return "bg-muted-foreground";
    case "indeterminate":
      return "bg-amber-500";
    case "done":
      return "bg-emerald-500";
    default:
      return "bg-muted-foreground";
  }
}

function formatRelative(dateStr?: string): string {
  if (!dateStr) return "";
  const ms = Date.now() - new Date(dateStr).getTime();
  if (!Number.isFinite(ms)) return "";
  const secs = Math.max(0, Math.floor(ms / 1000));
  if (secs < 60) return "now";
  if (secs < 3600) return `${Math.floor(secs / 60)}m`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h`;
  return `${Math.floor(secs / 86400)}d`;
}

function openAtlassianSettings() {
  window.location.hash = "#atlassian";
}

function ErrorPanel({ error, onRetry }: { error: AtlassianError; onRetry: () => void }) {
  if (error.kind === "unconfigured") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 py-8 text-center">
        <span className="grid size-10 place-items-center rounded-full border border-border bg-card font-mono text-xs text-muted-foreground">Jr</span>
        <h2 className="mt-3 text-sm font-semibold">Connect Atlassian</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Add your Jira site URL, email, and API token to browse issues and start sessions directly from tickets.
        </p>
        <Button size="sm" className="mt-4" onClick={openAtlassianSettings}>Configure in Settings</Button>
      </div>
    );
  }

  if (error.kind === "auth") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 py-8 text-center">
        <span className="grid size-10 place-items-center rounded-full border border-destructive/40 bg-card text-destructive">
          <Lock className="size-5" />
        </span>
        <h2 className="mt-3 text-sm font-semibold">Authentication failed</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{error.message}</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button size="sm" onClick={openAtlassianSettings}>Update token in Settings</Button>
          <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>
        </div>
        {error.endpoint && (
          <details className="mt-4 w-full rounded-md border border-border bg-card p-2.5 text-left text-[11px] text-muted-foreground">
            <summary className="cursor-pointer font-medium text-foreground">Error details</summary>
            <p className="mt-1.5 font-mono">{error.endpoint} → {error.status ?? "error"}</p>
            <p className="mt-1">{error.message}</p>
          </details>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-8 text-center">
      <AlertCircle className="size-6 text-destructive" />
      <h2 className="mt-2 text-sm font-semibold">Couldn’t load Jira data</h2>
      <p className="mt-1 text-xs text-muted-foreground">{error.message}</p>
      <Button size="sm" variant="outline" className="mt-3" onClick={onRetry}>Retry</Button>
      {error.endpoint && (
        <details className="mt-3 w-full rounded-md border border-border bg-card p-2.5 text-left text-[11px] text-muted-foreground">
          <summary className="cursor-pointer">Error details</summary>
          <p className="mt-1 font-mono">{error.endpoint}{error.status ? ` → ${error.status}` : ""}</p>
        </details>
      )}
    </div>
  );
}

/** @adr ADR-0095.D2 @adr ADR-0095.D4 */
export function JiraListTab({
  active = true,
  onOpenIssue,
}: {
  active?: boolean;
  onOpenIssue: (key: string, background?: boolean) => void;
}) {
  const [projectKey, setProjectKey] = useState("");
  const [query, setQuery] = useState("");
  const [statusCategory, setStatusCategory] = useState<string>("all");
  const [exactStatus, setExactStatus] = useState<string>("");
  const [assignedToMe, setAssignedToMe] = useState(true);
  const [customJql, setCustomJql] = useState("");
  const [workflowStatuses, setWorkflowStatuses] = useState<string[]>([]);
  const [issues, setIssues] = useState<JiraIssueSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<AtlassianError | null>(null);
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    let mounted = true;
    void Promise.all([atlassianGetStatus(), settingsGetAll()])
      .then(([status, settings]) => {
        if (!mounted) return;
        if (!status.connected) {
          setError({
            kind: "unconfigured",
            message: "Atlassian credentials are not configured.",
            endpoint: "",
          });
          setLoading(false);
          setInitialized(true);
          return;
        }
        const proj = typeof settings["atlassian.default_project"] === "string" ? settings["atlassian.default_project"] : "";
        const defStatus = typeof settings["atlassian.default_status"] === "string" ? settings["atlassian.default_status"] : "";
        const defJql = typeof settings["atlassian.default_jql"] === "string" ? settings["atlassian.default_jql"] : "";
        if (typeof settings["atlassian.assigned_to_me"] === "boolean") setAssignedToMe(settings["atlassian.assigned_to_me"]);
        if (typeof settings["atlassian.cached_statuses"] === "string" && settings["atlassian.cached_statuses"]) {
          try {
            const parsed = JSON.parse(settings["atlassian.cached_statuses"]);
            if (Array.isArray(parsed)) setWorkflowStatuses(parsed.filter((s): s is string => typeof s === "string"));
          } catch {
            // Ignore malformed cached status list.
          }
        }
        setProjectKey(proj);
        setCustomJql(defJql);
        if (defStatus.startsWith("status:")) setExactStatus(defStatus.slice("status:".length));
        else if (defStatus.startsWith("cat:")) setStatusCategory(defStatus.slice("cat:".length));
        setInitialized(true);
      })
      .catch((cause) => {
        if (!mounted) return;
        setError(parseAtlassianError(cause));
        setLoading(false);
        setInitialized(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const fetchList = useCallback(
    async (isRefresh = false) => {
      if (!initialized) return;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        const result = await atlassianSearchIssues({
          project_key: projectKey || undefined,
          query: query.trim() || undefined,
          status_category: exactStatus ? undefined : statusCategory === "all" ? undefined : statusCategory,
          exact_status: exactStatus || undefined,
          assigned_to_me: assignedToMe,
          custom_jql: customJql || undefined,
        });
        setIssues(result);
        setError(null);
      } catch (cause) {
        setError(parseAtlassianError(cause));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [initialized, projectKey, query, statusCategory, exactStatus, assignedToMe, customJql],
  );

  useEffect(() => {
    if (!initialized || !active || error?.kind === "unconfigured") return;
    void fetchList(false);
  }, [initialized, active, statusCategory, exactStatus, assignedToMe, projectKey, fetchList, error?.kind]);

  async function handleRefresh() {
    if (projectKey) {
      void atlassianFetchProjectStatuses(projectKey)
        .then((statuses) => setWorkflowStatuses(statuses))
        .catch(() => {});
    }
    await fetchList(true);
  }

  if (error && (error.kind === "unconfigured" || error.kind === "auth" || issues.length === 0)) {
    return <ErrorPanel error={error} onRetry={() => void handleRefresh()} />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="grid shrink-0 gap-1.5 p-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void fetchList(true);
          }}
          className="flex h-7 items-center gap-1.5 rounded-md border border-border bg-background px-2 text-[11px] text-muted-foreground focus-within:border-ring"
        >
          <Search className="size-3.5 shrink-0" />
          <input
            aria-label="Search Jira issues or JQL"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search or JQL…"
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none"
          />
          {projectKey && <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{projectKey}</span>}
          <button
            type="button"
            aria-label="Refresh Jira"
            onClick={() => void handleRefresh()}
            className="grid size-5 shrink-0 place-items-center rounded hover:bg-accent hover:text-foreground"
          >
            <RefreshCw className={`size-3 ${refreshing ? "animate-spin" : ""}`} />
          </button>
        </form>

        <div className="flex items-center gap-1" role="group" aria-label="Status category filter">
          {(
            [
              ["all", "All"],
              ["new", "To Do"],
              ["active", "Active"],
              ["done", "Done"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                setExactStatus("");
                setStatusCategory(value);
              }}
              className={`h-6 rounded-sm px-1.5 text-[11px] ${
                !exactStatus && statusCategory === value
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:bg-accent"
              }`}
            >
              {label}
            </button>
          ))}
          <select
            aria-label="Workflow status"
            value={exactStatus}
            onChange={(e) => setExactStatus(e.target.value)}
            className="ml-auto h-6 rounded-sm border border-border bg-background px-1 text-[11px] text-foreground outline-none focus-visible:border-ring"
          >
            <option value="">Status ({workflowStatuses.length})</option>
            {workflowStatuses.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </div>

        <div className="flex items-center justify-between px-0.5 text-[11px] text-muted-foreground">
          <button
            type="button"
            role="switch"
            aria-checked={assignedToMe}
            onClick={() => setAssignedToMe((v) => !v)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <span
              className={`relative inline-flex h-3.5 w-6 shrink-0 items-center rounded-full border transition-colors ${
                assignedToMe ? "border-transparent bg-primary" : "border-input bg-muted"
              }`}
            >
              <span
                className={`pointer-events-none block size-2.5 rounded-full transition-transform ${
                  assignedToMe ? "translate-x-3 bg-primary-foreground" : "translate-x-0.5 bg-muted-foreground"
                }`}
              />
            </span>
            <span>Assigned to me</span>
          </button>
          <span>{issues.length} issues</span>
        </div>
      </div>

      {error && issues.length > 0 && (
        <div role="alert" className="flex items-start gap-2 border-y border-amber-500/40 bg-card px-2.5 py-2 text-xs">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
          <div className="min-w-0 flex-1">
            <div className="font-medium">Couldn’t refresh Jira issues</div>
            <p className="text-[11px] text-muted-foreground">
              {error.message}
              {error.retry_after_secs ? ` Retry in ${error.retry_after_secs}s.` : ""} Showing cached results.
            </p>
            <button type="button" onClick={() => void handleRefresh()} className="mt-1 text-[11px] font-medium underline underline-offset-2">
              Retry now
            </button>
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto border-t border-border">
        {loading && issues.length === 0 ? (
          <div className="space-y-2 p-2.5">
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-3/4" />
          </div>
        ) : issues.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-muted-foreground">No Jira issues match the current filter.</p>
        ) : (
          issues.map((issue) => (
            <button
              key={issue.key}
              type="button"
              onClick={(e) => onOpenIssue(issue.key, e.metaKey || e.ctrlKey)}
              className="flex h-8 w-full items-center gap-1.5 border-b border-border px-2.5 text-left text-xs hover:bg-accent"
            >
              <span className={`size-1.5 shrink-0 rounded-full ${statusDotClass(issue.status_category)}`} title={issue.status} />
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{issue.key}</span>
              <span className="min-w-0 flex-1 truncate">{issue.summary}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">{formatRelative(issue.updated)}</span>
            </button>
          ))
        )}
      </div>

      <div className="flex h-7 shrink-0 items-center justify-between border-t border-border px-2.5 text-[11px] text-muted-foreground">
        <span className="font-mono">{workflowStatuses.length > 0 ? "status: fetched" : "status: categories"}</span>
        <button type="button" onClick={openAtlassianSettings} className="underline underline-offset-2 hover:text-foreground">Settings</button>
      </div>
    </div>
  );
}

/** @adr ADR-0095.D3 @adr ADR-0095.D4 */
export function JiraIssueTab({
  issueKey,
  onUseAsPrompt,
  promptDisabled,
  onStartSession,
}: {
  issueKey: string;
  onUseAsPrompt?: (prompt: string) => void;
  promptDisabled?: boolean;
  onStartSession?: (title: string, promptText: string) => Promise<void>;
}) {
  const [issue, setIssue] = useState<JiraIssueDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<AtlassianError | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [includeComments, setIncludeComments] = useState(true);
  const [warnAdf, setWarnAdf] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [detail, settings] = await Promise.all([
        atlassianGetIssueDetail(issueKey),
        settingsGetAll(),
      ]);
      setIssue(detail);
      if (typeof settings["atlassian.include_comments"] === "boolean") setIncludeComments(settings["atlassian.include_comments"]);
      if (typeof settings["atlassian.warn_adf_simplified"] === "boolean") setWarnAdf(settings["atlassian.warn_adf_simplified"]);
    } catch (cause) {
      setError(parseAtlassianError(cause));
    } finally {
      setLoading(false);
    }
  }, [issueKey]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !issue) {
    return (
      <div className="space-y-2 p-3">
        <Skeleton className="h-5 w-1/3" />
        <Skeleton className="h-6 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (error || !issue) {
    return <ErrorPanel error={error ?? { kind: "http", message: "Issue not found.", endpoint: `GET /issue/${issueKey}` }} onRetry={() => void load()} />;
  }

  const promptText = buildJiraIssuePrompt(issue, includeComments);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5 text-xs">
      <section>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1 rounded-full border border-border px-1.5 py-0.5 text-[11px] font-medium text-foreground">
            <span className={`size-1.5 shrink-0 rounded-full ${statusDotClass(issue.status_category)}`} />
            {issue.status}
          </span>
          <span className="font-mono">{issue.key}</span>
          {issue.priority && (
            <>
              <span>·</span>
              <span>{issue.priority}</span>
            </>
          )}
        </div>
        <h1 className="mt-1.5 text-sm leading-tight font-semibold">{issue.summary}</h1>
        <div className="mt-0.5 text-[11px] text-muted-foreground">
          {issue.reporter ? `${issue.reporter} · ` : ""}updated {formatRelative(issue.updated)} · {issue.issue_type}
        </div>
      </section>

      <section className="mt-2 border-t border-border pt-2">
        <dl className="grid grid-cols-3 gap-x-2 gap-y-1">
          <dt className="text-muted-foreground">Assignee</dt>
          <dd className="col-span-2">{issue.assignee ?? "Unassigned"}</dd>
          <dt className="text-muted-foreground">Project</dt>
          <dd className="col-span-2 font-mono">{issue.project_key}</dd>
          {issue.labels.length > 0 && (
            <>
              <dt className="text-muted-foreground">Labels</dt>
              <dd className="col-span-2 flex flex-wrap gap-1">
                {issue.labels.map((label) => (
                  <span key={label} className="inline-flex items-center rounded-full border border-border px-1.5 text-[11px]">{label}</span>
                ))}
              </dd>
            </>
          )}
        </dl>
      </section>

      <section className="mt-2 border-t border-border pt-2">
        <h2 className="mb-1 text-xs font-semibold">Description</h2>
        {warnAdf && issue.adf_simplified && (
          <div className="mb-1.5 flex items-center gap-1.5 rounded border border-amber-500/40 bg-card px-2 py-1 text-[11px] text-muted-foreground">
            <AlertTriangle className="size-3 shrink-0 text-amber-500" />
            Some complex ADF blocks were simplified to Markdown.
          </div>
        )}
        {issue.description_markdown ? (
          <div className="prose prose-xs max-w-none text-foreground">
            <Markdown source={issue.description_markdown} />
          </div>
        ) : (
          <p className="text-muted-foreground">No description provided.</p>
        )}
      </section>

      {issue.comments.length > 0 && (
        <section className="mt-2 border-t border-border pt-2">
          <div className="mb-1 text-[11px] text-muted-foreground">Comments · {issue.comments.length}</div>
          {issue.comments.length > 1 && (
            <details className="mb-1.5">
              <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                {issue.comments.length - 1} older comment{issue.comments.length - 1 === 1 ? "" : "s"}
              </summary>
              <div className="mt-1 space-y-1.5">
                {issue.comments.slice(0, -1).map((c) => (
                  <div key={c.id} className="border-l border-border pl-2">
                    <strong>{c.author}</strong> <span className="text-muted-foreground">· {formatRelative(c.created)}</span>
                    <p className="mt-0.5 whitespace-pre-wrap">{c.body}</p>
                  </div>
                ))}
              </div>
            </details>
          )}
          {(() => {
            const last = issue.comments[issue.comments.length - 1];
            return (
              <div className="border-l border-border pl-2">
                <strong>{last.author}</strong> <span className="text-muted-foreground">· {formatRelative(last.created)}</span>
                <p className="mt-0.5 whitespace-pre-wrap">{last.body}</p>
              </div>
            );
          })()}
        </section>
      )}

      {showPreview && (
        <section className="mt-2 rounded-md border border-border bg-card p-2.5 text-[11px]" aria-label="Generated prompt preview">
          <div className="mb-1 flex items-center justify-between">
            <strong>Generated prompt preview</strong>
            <button type="button" aria-label="Close prompt preview" onClick={() => setShowPreview(false)}>×</button>
          </div>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-muted-foreground">{promptText}</pre>
        </section>
      )}

      <section className="mt-2.5 flex flex-wrap gap-1 border-t border-border pt-2">
        {onStartSession && (
          <Button size="sm" className="h-7 text-[11px]" onClick={() => void onStartSession(`${issue.key} ${issue.summary}`, promptText)}>
            Start session
          </Button>
        )}
        <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setShowPreview((v) => !v)}>
          Preview
        </Button>
        {onUseAsPrompt && (
          <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={promptDisabled} onClick={() => onUseAsPrompt(promptText)}>
            Use as prompt
          </Button>
        )}
        <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => void atlassianOpenUrl(issue.url).catch(() => {})}>
          Open <ExternalLink className="size-3" />
        </Button>
      </section>
    </div>
  );
}
