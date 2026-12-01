import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Markdown } from "../../components/markdown/Markdown";
import { listWorktrees, removeWorktree, type Worktree } from "../workspace/api";
import {
  checkGitHubStatus,
  classifyGhCheck,
  executeGitHubItemAction,
  getCiRollupStatus,
  getGitHubDetail,
  getGitHubWorkspaceStatus,
  listGitHubIssues,
  listGitHubPullRequests,
  openGitHubUrl,
  type GhIssue,
  type GhItemDetail,
  type GhPullRequest,
  type GhStatus,
} from "./api";
import { settingsGetAll, type SettingValue } from "../settings/api";
import { buildAgentPrompt } from "./prompt";

export type GitHubItem = (GhIssue | GhPullRequest) & { kind: "issue" | "pr" };

/** @adr ADR-0008.D1 */
export interface GitHubPanelProps {
  projectPath?: string;
  projectName?: string;
  projectId?: number;
  onUseAsPrompt?: (prompt: string) => void;
  promptDisabled?: boolean;
  onStartSession?: (title: string, promptText: string) => Promise<void>;
  onBranchCheckout?: () => Promise<void> | void;
  checkStatus?: () => Promise<GhStatus>;
  getSettings?: () => Promise<Record<string, SettingValue>>;
}

function getCommentCount(item: GitHubItem): number {
  if (!item.comments) return 0;
  if (typeof item.comments === "number") return item.comments;
  if (Array.isArray(item.comments)) return item.comments.length;
  if (typeof item.comments === "object" && "totalCount" in item.comments) {
    return item.comments.totalCount ?? 0;
  }
  return 0;
}


function getAuthorLogin(author?: { login?: string } | string): string {
  if (!author) return "";
  if (typeof author === "string") return author;
  return author.login ?? "";
}

function formatRelativeTime(dateStr?: string): string {
  if (!dateStr) return "";
  try {
    const diff = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000);
    if (diff < 60) return "just now";
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
  } catch {
    return "";
  }
}

/** @adr ADR-0036.D1 */
export function GitHubPanel({
  projectPath,
  projectName,
  projectId: _projectId,
  onUseAsPrompt,
  promptDisabled = false,
  onStartSession,
  onBranchCheckout,
  checkStatus = checkGitHubStatus,
  getSettings = settingsGetAll,
}: GitHubPanelProps) {
  const storageKey = `bentobox:github:${projectPath ?? "default"}`;
  
  const [tab, setTab] = useState<"issue" | "pr">(() => {
    try {
      const saved = localStorage.getItem(`${storageKey}:tab`);
      return saved === "pr" ? "pr" : "issue";
    } catch {
      return "issue";
    }
  });

  const [stateFilter, setStateFilter] = useState<"open" | "closed" | "all">(() => {
    try {
      const saved = localStorage.getItem(`${storageKey}:state`);
      return saved === "closed" || saved === "all" ? saved : "open";
    } catch {
      return "open";
    }
  });

  const [assignedToMe, setAssignedToMe] = useState(() => {
    try {
      const saved = localStorage.getItem(`${storageKey}:assigned`);
      return saved === "true";
    } catch {
      return false;
    }
  });
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsRevision, setSettingsRevision] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [status, setStatus] = useState<GhStatus | null>(null);
  const [items, setItems] = useState<GitHubItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedNumber, setSelectedNumber] = useState<number | null>(null);
  const [detail, setDetail] = useState<GhItemDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailRevision, setDetailRevision] = useState(0);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [dirty, setDirty] = useState<boolean | null>(null);
  const [worktrees, setWorktrees] = useState<Worktree[]>([]);

  const listContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRequestRef = useRef(0);
  const statusRequestRef = useRef<Promise<GhStatus> | null>(null);
  const currentLoadRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    let active = true;
    setSettingsLoaded(false);
    setLoading(true);

    getSettings()
      .then((values) => {
        if (!active) return;
        setError(null);
        let nextTab: "issue" | "pr" = "issue";
        let nextState: "open" | "closed" | "all" = "open";
        let nextAssigned = false;

        const globalState = values["github.default_state"];
        if (globalState === "open" || globalState === "closed" || globalState === "all") {
          nextState = globalState;
        }
        if (typeof values["github.assigned_to_me"] === "boolean") {
          nextAssigned = values["github.assigned_to_me"];
        }

        try {
          const savedTab = localStorage.getItem(`${storageKey}:tab`);
          if (savedTab === "pr" || savedTab === "issue") {
            nextTab = savedTab;
          }
          const savedState = localStorage.getItem(`${storageKey}:state`);
          if (savedState === "open" || savedState === "closed" || savedState === "all") {
            nextState = savedState;
          }
          const savedAssigned = localStorage.getItem(`${storageKey}:assigned`);
          if (savedAssigned !== null) {
            nextAssigned = savedAssigned === "true";
          }
        } catch {}

        setTab(nextTab);
        setStateFilter(nextState);
        setAssignedToMe(nextAssigned);
        setSettingsLoaded(true);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [projectPath, settingsRevision, getSettings]);

  useEffect(() => {
    try {
      localStorage.setItem(`${storageKey}:tab`, tab);
    } catch {}
  }, [tab, storageKey]);

  const handleSelectTab = (newTab: "issue" | "pr") => {
    setTab(newTab);
    setSelectedNumber(null);
    try {
      localStorage.setItem(`${storageKey}:tab`, newTab);
    } catch {}
  };

  const handleSelectState = (newState: "open" | "closed" | "all") => {
    setStateFilter(newState);
    try {
      localStorage.setItem(`${storageKey}:state`, newState);
    } catch {}
  };

  const handleToggleAssigned = (newAssigned: boolean) => {
    setAssignedToMe(newAssigned);
    try {
      localStorage.setItem(`${storageKey}:assigned`, String(newAssigned));
    } catch {}
  };

  const handleRetry = () => {
    statusRequestRef.current = null;
    if (!settingsLoaded) {
      setSettingsRevision((r) => r + 1);
    } else {
      void loadData();
    }
  };

  useEffect(() => {
    if (!projectPath || tab !== "pr" || !selectedNumber) return;
    let active = true;
    setDirty(null);
    void getGitHubWorkspaceStatus(projectPath).then(([, isDirty]) => { if (active) setDirty(isDirty); }).catch((err) => { if (active) setError(String(err)); });
    void listWorktrees(projectPath, true).then((entries) => { if (active) setWorktrees(entries); }).catch((err) => { if (active) setError(String(err)); });
    return () => { active = false; };
  }, [projectPath, tab, selectedNumber]);

  const loadData = async (query = submittedQuery) => {
    const request = ++listRequestRef.current;
    setLoading(true);
    try {
      const statusRequest = statusRequestRef.current ?? checkStatus();
      statusRequestRef.current = statusRequest;
      const st = await statusRequest.catch((err) => {
        if (statusRequestRef.current === statusRequest) statusRequestRef.current = null;
        setStatus(null);
        throw err;
      });
      if (request !== listRequestRef.current) return;
      setStatus(st);
      if (!st.installed || !st.authenticated) {
        setError(null);
        setItems([]);
        return;
      }
      const number = query.trim().match(/^#?(\d+)$/);
      if (number && projectPath) {
        const item = await getGitHubDetail(projectPath, tab, Number(number[1]));
        const itemState = item.state.toLowerCase();
        const matchesState = stateFilter === "all" || itemState === stateFilter;
        const matchesAssignee = !assignedToMe || !!st.username && !!item.assignees?.some((assignee) => assignee.login?.toLowerCase() === st.username?.toLowerCase());
        if (request === listRequestRef.current) setItems(matchesState && matchesAssignee ? [{ ...item, kind: tab }] : []);
      } else if (tab === "issue") {
        const issues = await listGitHubIssues(projectPath, query, stateFilter, assignedToMe);
        if (request === listRequestRef.current) setItems(issues.map((i) => ({ ...i, kind: "issue" })));
      } else {
        const prs = await listGitHubPullRequests(projectPath, query, stateFilter, assignedToMe);
        if (request === listRequestRef.current) setItems(prs.map((p) => ({ ...p, kind: "pr" })));
      }
      if (request === listRequestRef.current) setError(null);
    } catch (err: unknown) {
      if (request === listRequestRef.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (request === listRequestRef.current) setLoading(false);
    }
  };
  currentLoadRef.current = loadData;

  useEffect(() => {
    if (!settingsLoaded) return;
    void loadData();
    return () => { listRequestRef.current++; };
  }, [settingsLoaded, tab, stateFilter, assignedToMe, projectPath, submittedQuery]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submittedQuery === searchQuery) void loadData(searchQuery);
    else setSubmittedQuery(searchQuery);
  };

  const handleSearchChange = (val: string) => {
    setSearchQuery(val);
    if (!val.trim()) setSubmittedQuery("");
  };

  useEffect(() => {
    if (!selectedNumber || !projectPath) {
      setDetail(null);
      return;
    }
    let active = true;
    setDetailLoading(true);
    setDetailError(null);
    void (async () => {
      try {
        const d = await getGitHubDetail(projectPath, tab, selectedNumber);
        if (active) setDetail(d);
      } catch (err) {
        if (active) setDetailError(String(err));
      } finally {
        if (active) setDetailLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [selectedNumber, tab, projectPath, detailRevision]);

  const selectedItem = items.find((i) => i.number === selectedNumber) ?? null;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (previewOpen && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setPreviewOpen(false);
      return;
    }
    if (selectedNumber && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      const number = selectedNumber;
      setSelectedNumber(null);
      requestAnimationFrame(() => listContainerRef.current?.querySelector<HTMLButtonElement>(`[data-item-number="${number}"]`)?.focus());
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const target = e.target as HTMLElement;
    if (!target.matches("[data-item-number]")) return;
    const rows = Array.from(listContainerRef.current?.querySelectorAll<HTMLButtonElement>("[data-item-number]") ?? []);
    const index = rows.indexOf(target as HTMLButtonElement);
    if (index < 0 || !rows.length) return;
    e.preventDefault();
    rows[(index + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length].focus();
  };

  const matchingWorktree = tab === "pr" ? worktrees.find((entry) => entry.branch && entry.branch === (detail?.headRefName ?? (selectedItem as GhPullRequest | null)?.headRefName)) : undefined;
  const handleRemoveWorktree = async () => {
    if (!projectPath || !matchingWorktree?.instance || !window.confirm(`Remove the managed worktree ${matchingWorktree.path}? Make sure no other process is using it.`)) return;
    const taskId = matchingWorktree.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
    if (!taskId) return;
    setActionLoading("remove");
    setError(null);
    try {
      await removeWorktree(projectPath, taskId, matchingWorktree.path, matchingWorktree.instance, false, true);
      setWorktrees((entries) => entries.filter((entry) => entry.path !== matchingWorktree.path));
    } catch (err) { const message = String(err); setError(`Could not remove worktree: ${message}${message.includes("ignored files") ? "" : ". If it has uncommitted changes, open the worktree before removing it."}`); }
    finally { setActionLoading(null); }
  };

  const handleAgentAction = async (action: "review" | "resolve") => {
    if (!selectedItem || !onStartSession || !projectPath) return;
    const context = buildAgentPrompt(tab, selectedItem, detail);
    const instruction = action === "review"
      ? "Review this pull request's diff thoroughly, including changed files and checks. Report actionable findings."
      : tab === "pr"
        ? "Address the pull request's review comments and failing checks, making the necessary changes."
        : "Resolve this issue, making the necessary changes and verifying the result.";
    setActionLoading(action);
    setError(null);
    try { await onStartSession(`${action === "review" ? "Review" : "Resolve"} #${selectedItem.number}: ${selectedItem.title}`, `${instruction}\n\n${context}`); }
    catch (err) { setError(`Failed to start session: ${String(err)}`); }
    finally { setActionLoading(null); }
  };

  const handleStartSession = async () => {
    if (!selectedItem) return;
    const prompt = buildAgentPrompt(tab, selectedItem, detail);
    const sessionTitle = `${tab === "pr" ? "PR" : "Issue"} #${selectedItem.number}: ${selectedItem.title}`;
    setActionLoading("session");
    setError(null);
    try {
      if (!onStartSession || !projectPath) return;
      await onStartSession(sessionTitle, prompt);
    } catch (err) {
      setError(`Failed to start session: ${String(err)}`);
    } finally {
      setActionLoading(null);
    }
  };

  const handleUseAsPrompt = () => {
    if (!selectedItem || !onUseAsPrompt) return;
    const prompt = buildAgentPrompt(tab, selectedItem, detail);
    onUseAsPrompt(prompt);
    setActionSuccess("prompt");
    setTimeout(() => setActionSuccess(null), 2000);
  };

  const handleExecuteAction = async (action: "checkout" | "ready" | "reopen") => {
    if (!selectedItem || !projectPath) return;
    setActionLoading(action);
    setError(null);
    try {
      if (action === "checkout") {
        const [, isDirty] = await getGitHubWorkspaceStatus(projectPath);
        setDirty(isDirty);
        if (isDirty) throw new Error("Cannot check out a branch while the working tree has uncommitted changes.");
      }
      await executeGitHubItemAction(projectPath, tab, selectedItem.number, action);
      if (action === "checkout") {
        await onBranchCheckout?.();
        setActionSuccess("checkout");
        setTimeout(() => setActionSuccess(null), 2000);
      }
      setDetailRevision((revision) => revision + 1);
      await currentLoadRef.current?.();
    } catch (err) {
      setError(String(err));
    } finally {
      setActionLoading(null);
    }
  };

  return (
    <section onKeyDown={handleKeyDown} className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
      {selectedNumber && (
        <div className="flex h-10 shrink-0 items-center justify-between border-b px-3 text-xs">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-1.5 text-muted-foreground hover:text-foreground"
            onClick={() => setSelectedNumber(null)}
            aria-label="Back to GitHub list"
            data-feature="GH-4"
          >
            ‹ GitHub
          </Button>
          <span className="text-muted-foreground">{tab === "pr" ? "Pull request" : "Issue"}</span>
        </div>
      )}

      <div className="flex min-h-0 flex-1 lg:flex-row">
      {selectedNumber && selectedItem ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto p-4 text-xs lg:order-2 lg:border-l">
          {error && <div role="alert" className="mb-2 rounded-md border border-destructive/50 bg-destructive/10 p-2 text-destructive">{error}</div>}
          {detailLoading ? (
            <div className="space-y-3">
              <div className="h-4 w-3/4 animate-pulse rounded bg-muted" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
              <div className="h-20 w-full animate-pulse rounded bg-muted" />
            </div>
          ) : detailError ? (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-destructive">
              <p className="font-semibold">Failed to load details</p>
              <p className="mt-1 text-meta">{detailError}</p>
              <Button size="sm" variant="outline" className="mt-2" onClick={() => setDetailRevision((revision) => revision + 1)}>
                Retry
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <section>
                <div className="flex flex-wrap items-center gap-1.5 text-meta text-muted-foreground">
                  <span
                    className={`size-2 shrink-0 rounded-full ${
                      (detail?.state || selectedItem.state).toLowerCase() === "open"
                        ? "bg-success"
                        : (detail?.state || selectedItem.state).toLowerCase() === "merged"
                        ? "bg-primary"
                        : "bg-danger"
                    }`}
                  />
                  <span className="capitalize">{detail?.state || selectedItem.state}</span>
                  <span>·</span>
                  <span>#{selectedItem.number}</span>
                  {tab === "pr" && detail?.isDraft && (
                    <Badge variant="outline" className="gap-1 px-1.5 py-0 text-meta">
                      <span className="size-1.5 rounded-full bg-muted-foreground" />
                      Draft
                    </Badge>
                  )}
                </div>
                <h1 className="mt-2 text-sm font-semibold leading-tight">{detail?.title || selectedItem.title}</h1>
                <div className="mt-1 text-meta text-muted-foreground">
                  {getAuthorLogin(detail?.author || selectedItem.author)} opened{" "}
                  {formatRelativeTime(detail?.createdAt || selectedItem.createdAt)}
                </div>
              </section>

              <section className="border-t pt-2.5">
                <dl className="grid grid-cols-4 gap-x-2 gap-y-1.5 text-meta">
                  {detail?.labels && detail.labels.length > 0 && (
                    <>
                      <dt className="text-muted-foreground">Labels</dt>
                      <dd className="col-span-3 flex flex-wrap gap-1">
                        {detail.labels.map((l) => (
                          <span
                            key={l.name}
                            className="inline-flex items-center rounded-full border px-2 py-0.5 text-meta"
                          >
                            {l.name}
                          </span>
                        ))}
                      </dd>
                    </>
                  )}

                  {detail?.assignees && detail.assignees.length > 0 && (
                    <>
                      <dt className="text-muted-foreground">Assignees</dt>
                      <dd className="col-span-3">{detail.assignees.map((a) => a.login).join(", ")}</dd>
                    </>
                  )}

                  {detail?.milestone && (
                    <>
                      <dt className="text-muted-foreground">Milestone</dt>
                      <dd className="col-span-3">{detail.milestone.title}</dd>
                    </>
                  )}

                  {tab === "pr" && (detail?.baseRefName || detail?.headRefName) && (
                    <>
                      <dt className="text-muted-foreground">Branches</dt>
                      <dd className="col-span-3 font-mono">
                        {detail.baseRefName} ← {detail.headRefName}
                      </dd>
                    </>
                  )}

                  {tab === "pr" && detail?.reviewDecision && (
                    <>
                      <dt className="text-muted-foreground">Review</dt>
                      <dd className="col-span-3">
                        <span
                          className={`inline-block size-2 shrink-0 rounded-full mr-1.5 ${
                            detail.reviewDecision === "APPROVED"
                              ? "bg-success"
                              : detail.reviewDecision === "CHANGES_REQUESTED"
                              ? "bg-danger"
                              : "bg-warning"
                          }`}
                        />
                        {detail.reviewDecision === "APPROVED"
                          ? "Approved"
                          : detail.reviewDecision === "CHANGES_REQUESTED"
                          ? "Changes requested"
                          : "Review required"}
                      </dd>
                    </>
                  )}

                  {tab === "pr" && detail?.mergeable && (
                    <>
                      <dt className="text-muted-foreground">Mergeable</dt>
                      <dd className="col-span-3">
                        <span
                          className={`inline-block size-2 shrink-0 rounded-full mr-1.5 ${
                            detail.mergeable === "MERGEABLE" ? "bg-success" : detail.mergeable === "CONFLICTING" ? "bg-danger" : "bg-warning"
                          }`}
                        />
                        {detail.mergeable === "MERGEABLE" ? "No conflicts" : detail.mergeable === "CONFLICTING" ? "Conflicting" : "Unknown"}
                      </dd>
                    </>
                  )}
                </dl>
              </section>

              <section className="border-t pt-2.5">
                <h3 className="mb-1 text-xs font-semibold">Summary</h3>
                {detail?.body ? (
                  <Markdown source={detail.body} />
                ) : (
                  <p className="text-muted-foreground italic">No description provided.</p>
                )}
              </section>

              {detail?.comments && detail.comments.length > 0 && (
                <section className="border-t pt-2.5">
                  <div className="mb-1.5 text-meta text-muted-foreground">
                    Comments · {detail.comments.length}
                  </div>
                  {detail.comments.length > 1 ? (
                    <details data-feature="GH-6" className="group">
                      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                        {detail.comments.length - 1} older comment{detail.comments.length > 2 ? "s" : ""}
                      </summary>
                      <div className="mt-2 space-y-2 border-l pl-2">
                        {detail.comments.slice(0, -1).map((c, idx) => (
                          <div key={idx} className="space-y-0.5">
                            <div className="font-semibold text-foreground">
                              {getAuthorLogin(c.author)}{" "}
                              <span className="font-normal text-muted-foreground">
                                · {formatRelativeTime(c.createdAt)}
                              </span>
                            </div>
                            <Markdown source={c.body || ""} />
                          </div>
                        ))}
                      </div>
                    </details>
                  ) : null}
                  <div className="mt-2 border-l pl-2 space-y-0.5">
                    <div className="font-semibold text-foreground">
                      {getAuthorLogin(detail.comments[detail.comments.length - 1].author)}{" "}
                      <span className="font-normal text-muted-foreground">
                        · {formatRelativeTime(detail.comments[detail.comments.length - 1].createdAt)}
                      </span>
                    </div>
                    <Markdown source={detail.comments[detail.comments.length - 1].body || ""} />
                  </div>
                </section>
              )}

              {tab === "pr" && detail?.statusCheckRollup && detail.statusCheckRollup.length > 0 && (
                <section className="border-t pt-2.5">
                  <div className="mb-1.5 text-meta text-muted-foreground">
                    Checks · {detail.statusCheckRollup.length} total
                  </div>
                  <div className="space-y-1">
                    {detail.statusCheckRollup.map((check, idx) => {
                      const state = (check.conclusion || check.state || check.status || "").toLowerCase();
                      const ciStatus = classifyGhCheck(check);
                      return (
                        <div key={idx} className="flex items-center gap-1.5 text-meta">
                          <span
                            className={`size-2 shrink-0 rounded-full ${
                              ciStatus === "passing" ? "bg-success" : ciStatus === "failing" ? "bg-danger" : "bg-warning"
                            }`}
                          />
                          <span className="truncate">{check.name || check.context || "Check"}</span>
                          <span className="ml-auto text-muted-foreground capitalize">{state || "pending"}</span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {tab === "pr" && detail?.files && detail.files.length > 0 && (
                <section className="border-t pt-2.5">
                  <div className="mb-1.5 flex items-center justify-between text-meta text-muted-foreground">
                    <span>Changed files · {detail.files.length}</span>
                    {(detail.additions !== undefined || detail.deletions !== undefined) && (
                      <span className="font-mono">
                        +{detail.additions ?? 0} −{detail.deletions ?? 0}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1">
                    {detail.files.map((file, idx) => (
                      <div key={idx} className="flex items-center gap-1.5 text-meta">
                        <span className="truncate font-mono">{file.path}</span>
                        {(file.additions !== undefined || file.deletions !== undefined) && (
                          <span className="ml-auto font-mono text-muted-foreground">
                            +{file.additions ?? 0} −{file.deletions ?? 0}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <section className="flex flex-wrap gap-1.5 border-t pt-3">
                <Button
                  size="sm"
                  className="h-7 text-xs"
                  onClick={handleStartSession}
                  disabled={!projectPath || !onStartSession || actionLoading === "session"}
                  data-feature="GH-8"
                >
                  {actionLoading === "session" ? "Starting…" : "Start session from this"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => setPreviewOpen(true)}
                  data-feature="GH-7"
                >
                  Preview prompt
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={handleUseAsPrompt}
                  disabled={promptDisabled || !onUseAsPrompt}
                  data-feature="GH-9"
                >
                  {actionSuccess === "prompt" ? "Inserted!" : "Use as prompt"}
                </Button>
                {tab === "pr" && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() => handleExecuteAction("checkout")}
                    disabled={actionLoading === "checkout" || dirty !== false}
                    data-feature="GH-10"
                  >
                    {actionLoading === "checkout" ? "Checking out…" : actionSuccess === "checkout" ? "Checked out!" : "Check out branch"}
                  </Button>
                )}
                {tab === "pr" && detail?.isDraft && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() => handleExecuteAction("ready")}
                    disabled={actionLoading === "ready"}
                  >
                    {actionLoading === "ready" ? "Marking ready…" : "Ready for review"}
                  </Button>
                )}
                {(detail?.state || selectedItem.state).toLowerCase() === "closed" && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() => handleExecuteAction("reopen")}
                    disabled={actionLoading === "reopen"}
                  >
                    {actionLoading === "reopen" ? "Reopening…" : "Reopen"}
                  </Button>
                )}
                {tab === "pr" && <Button size="sm" variant="outline" disabled={!onStartSession || !projectPath || !!actionLoading} onClick={() => void handleAgentAction("review")}>Review with agent</Button>}
                <Button size="sm" variant="outline" disabled={!onStartSession || !projectPath || !!actionLoading} onClick={() => void handleAgentAction("resolve")}>Resolve with agent</Button>
                {matchingWorktree && <><Button size="sm" variant="outline" disabled={!!actionLoading || !matchingWorktree.instance} onClick={() => void handleRemoveWorktree()}>Remove worktree</Button>{!matchingWorktree.instance && <span className="text-xs text-muted-foreground" role="status">Cannot remove worktree: instance identity is unavailable.</span>}</>}
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => void openGitHubUrl(selectedItem.url)}
                  disabled={!selectedItem.url}
                  data-feature="GH-11"
                >
                  Open in browser ↗
                </Button>
              </section>
            </div>
          )}
        </div>
      ) : <div className="hidden min-w-0 flex-1 items-center justify-center p-4 text-center text-xs text-muted-foreground lg:order-2 lg:flex lg:border-l">Select an issue or pull request to inspect details</div>}
        <div className={`${selectedNumber && selectedItem ? "hidden lg:flex" : "flex"} min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:order-1`}>
          <div className="flex h-12 shrink-0 items-center justify-between border-b px-4 text-xs">
            <strong className="font-medium">GitHub</strong>
            <span className="text-muted-foreground">{projectName || "bentobox"}</span>
          </div>

          <div className="grid gap-2 p-3">
            <form onSubmit={handleSearchSubmit}>
              <label className="flex h-8 items-center gap-2 rounded-md border bg-background px-2 text-muted-foreground focus-within:ring-1 focus-within:ring-ring">
                <Search className="size-4 shrink-0" />
                <input
                  ref={searchInputRef}
                  className="w-full min-w-0 bg-transparent text-xs outline-none text-foreground placeholder:text-muted-foreground"
                  data-feature="GH-1"
                  aria-label="Search issues and pull requests"
                  placeholder="Search issues and pull requests"
                  value={searchQuery}
                  onChange={(e) => handleSearchChange(e.target.value)}
                />
              </label>
            </form>

            <div className="flex items-center gap-1 rounded-md border p-0.5" aria-label="Type" data-feature="GH-2">
              <button
                type="button"
                className={`h-6 flex-1 rounded-sm text-xs font-medium transition-colors ${
                  tab === "issue" ? "bg-accent text-accent-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => handleSelectTab("issue")}
                aria-selected={tab === "issue"}
              >
                Issues
              </button>
              <button
                type="button"
                className={`h-6 flex-1 rounded-sm text-xs font-medium transition-colors ${
                  tab === "pr" ? "bg-accent text-accent-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => handleSelectTab("pr")}
                aria-selected={tab === "pr"}
              >
                PRs
              </button>
            </div>

            <div className="flex items-center gap-1" aria-label="State filter" data-feature="GH-3">
              <button
                type="button"
                className={`h-6 rounded-sm px-2 text-meta font-medium transition-colors ${
                  stateFilter === "open" ? "bg-accent text-accent-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => handleSelectState("open")}
              >
                Open
              </button>
              <button
                type="button"
                className={`h-6 rounded-sm px-2 text-meta font-medium transition-colors ${
                  stateFilter === "closed" ? "bg-accent text-accent-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => handleSelectState("closed")}
              >
                Closed
              </button>
              <button
                type="button"
                className={`h-6 rounded-sm px-2 text-meta font-medium transition-colors ${
                  stateFilter === "all" ? "bg-accent text-accent-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => handleSelectState("all")}
              >
                All
              </button>
              <label className="ml-auto flex items-center gap-1.5 whitespace-nowrap text-meta text-muted-foreground">
                <input
                  type="checkbox"
                  checked={assignedToMe}
                  disabled={!status?.authenticated}
                  onChange={(e) => handleToggleAssigned(e.target.checked)}
                />
                Assigned to me
              </label>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-t" data-feature="GH-4" ref={listContainerRef}>
            {error && (
              <div className="flex items-center justify-between border-b border-destructive/50 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <div className="flex items-center gap-1.5 truncate">
                  <AlertCircle className="size-4 shrink-0" />
                  <span className="truncate">{error}</span>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-xs"
                  disabled={loading}
                  onClick={handleRetry}
                  data-feature="GH-5"
                >
                  <RefreshCw className="mr-1 size-3" />
                  Retry
                </Button>
              </div>
            )}

            {status && (!status.installed || !status.authenticated) && (
              <div className="p-4 text-center text-xs text-muted-foreground">
                <AlertCircle className="mx-auto mb-2 size-6 text-muted-foreground" />
                <p className="font-semibold text-foreground">GitHub CLI not available</p>
                <p className="mt-1">
                  Run <code>gh auth login</code> in your terminal to view issues and pull requests.
                </p>
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto">
              {loading ? (
                <div className="space-y-1 p-2" role="status" aria-busy="true" aria-label="Loading GitHub items">
                  {[...Array(5)].map((_, i) => (
                    <div key={i} className="flex h-8 items-center gap-2 px-2.5">
                      <span className="size-2 shrink-0 rounded-full bg-muted" />
                      <span className="h-2.5 w-1/2 rounded bg-muted animate-pulse" />
                      <span className="ml-auto h-2.5 w-1/6 rounded bg-muted animate-pulse" />
                    </div>
                  ))}
                </div>
              ) : items.length === 0 ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  {searchQuery
                    ? "No issues or pull requests match query"
                    : tab === "issue"
                    ? "No issues found"
                    : "No pull requests found"}
                </div>
              ) : (
                <div className="divide-y border-b">
                  {items.map((item) => {
                    const ci = item.kind === "pr" ? getCiRollupStatus((item as GhPullRequest).statusCheckRollup) : null;
                    const commentCount = getCommentCount(item);
                    const isSelected = selectedNumber === item.number;
                    const isOpen = item.state.toLowerCase() === "open";
                    const isMerged = item.state.toLowerCase() === "merged";

                    return (
                      <button
                        key={`${item.kind}-${item.number}`}
                        type="button"
                        data-item-number={item.number}
                        className={`flex h-8 w-full items-center gap-1.5 px-2.5 text-left text-meta transition-colors whitespace-nowrap hover:bg-accent hover:text-accent-foreground ${
                          isSelected ? "bg-accent font-medium text-accent-foreground" : ""
                        }`}
                        onClick={() => setSelectedNumber(item.number)}
                      >
                        <span
                          className={`size-2 shrink-0 rounded-full ${
                            isOpen ? "bg-success" : isMerged ? "bg-primary" : "bg-danger"
                          }`}
                          title={item.state}
                        />
                        <span className="min-w-0 flex-1 truncate text-xs text-foreground">{item.title}</span>
                        <span className="text-muted-foreground">#{item.number}</span>
                        {item.author && (
                          <span className="text-muted-foreground">
                            {getAuthorLogin(item.author)} · {formatRelativeTime(item.createdAt)}
                          </span>
                        )}
                        {commentCount > 0 && (
                          <span className="text-muted-foreground" title={`${commentCount} comments`}>
                            ☏ {commentCount}
                          </span>
                        )}
                        {ci && (
                          <span
                            className={`size-2 shrink-0 rounded-full ${
                              ci === "passing" ? "bg-success" : ci === "pending" ? "bg-warning" : "bg-danger"
                            }`}
                            title={`CI ${ci}`}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {previewOpen && selectedItem && (
        <div
          id="prompt-preview"
          role="region"
          aria-label="Generated prompt preview"
          className="absolute inset-x-2 bottom-2 z-50 rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-lg"
          data-feature="GH-7"
        >
          <div className="mb-1.5 flex items-center justify-between">
            <strong>Generated prompt preview</strong>
            <button
              type="button"
              className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label="Close prompt preview"
              onClick={() => setPreviewOpen(false)}
            >
              <X className="size-4" />
            </button>
          </div>
          <div className="max-h-60 overflow-y-auto whitespace-pre-wrap font-mono text-meta">
            {buildAgentPrompt(tab, selectedItem, detail)}
          </div>
        </div>
      )}
    </section>
  );
}
