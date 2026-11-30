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
import {
  checkGitHubStatus,
  executeGitHubItemAction,
  getGitHubDetail,
  listGitHubIssues,
  listGitHubPullRequests,
  openGitHubUrl,
  type GhIssue,
  type GhItemDetail,
  type GhPullRequest,
  type GhStatus,
} from "./api";
import { buildAgentPrompt } from "./prompt";

export type GitHubItem = (GhIssue | GhPullRequest) & { kind: "issue" | "pr" };

/** @adr ADR-0008.D1 */
export interface GitHubPanelProps {
  projectPath?: string;
  projectName?: string;
  projectId?: number;
  onUseAsPrompt?: (prompt: string) => void;
  onStartSession?: (title: string, promptText: string) => Promise<void>;
  onBranchCheckout?: () => Promise<void> | void;
}

function getCommentCount(item: GitHubItem): number {
  if (!item.comments) return 0;
  if (Array.isArray(item.comments)) return item.comments.length;
  if (typeof item.comments === "object" && "totalCount" in item.comments) {
    return item.comments.totalCount ?? 0;
  }
  return 0;
}

function getCiStatus(pr: GhPullRequest): "passing" | "pending" | "failing" | null {
  const rollup = pr.statusCheckRollup;
  if (!rollup || rollup.length === 0) return null;
  const states = rollup.map((c) => (c.conclusion || c.state || c.status || "").toLowerCase());
  if (states.some((s) => ["failure", "timed_out", "action_required", "failing"].includes(s))) {
    return "failing";
  }
  if (states.some((s) => ["pending", "in_progress", "queued", "expected"].includes(s))) {
    return "pending";
  }
  return "passing";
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
  onStartSession,
  onBranchCheckout,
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

  const [assignedToMe, setAssignedToMe] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [status, setStatus] = useState<GhStatus | null>(null);
  const [items, setItems] = useState<GitHubItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedNumber, setSelectedNumber] = useState<number | null>(null);
  const [detail, setDetail] = useState<GhItemDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const listContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(`${storageKey}:tab`, tab);
    } catch {}
  }, [tab, storageKey]);

  useEffect(() => {
    try {
      localStorage.setItem(`${storageKey}:state`, stateFilter);
    } catch {}
  }, [stateFilter, storageKey]);

  const loadData = async (query = searchQuery) => {
    setLoading(true);
    setError(null);
    try {
      const st = await checkGitHubStatus();
      setStatus(st);
      if (!st.installed || !st.authenticated) {
        setItems([]);
        setLoading(false);
        return;
      }

      if (tab === "issue") {
        const issues = await listGitHubIssues(projectPath, query, stateFilter, assignedToMe);
        setItems(issues.map((i) => ({ ...i, kind: "issue" })));
      } else {
        const prs = await listGitHubPullRequests(projectPath, query, stateFilter, assignedToMe);
        setItems(prs.map((p) => ({ ...p, kind: "pr" })));
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        await loadData();
      } catch (err) {
        if (active) setError(String(err));
      }
    })();
    return () => {
      active = false;
    };
  }, [tab, stateFilter, assignedToMe, projectPath]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void loadData(searchQuery);
  };

  const handleSearchChange = (val: string) => {
    setSearchQuery(val);
    if (!val.trim()) {
      void loadData("");
    }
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
  }, [selectedNumber, tab, projectPath]);

  const selectedItem = items.find((i) => i.number === selectedNumber) ?? null;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (previewOpen && e.key === "Escape") {
        e.preventDefault();
        setPreviewOpen(false);
        return;
      }
      if (selectedNumber && e.key === "Escape") {
        e.preventDefault();
        setSelectedNumber(null);
        return;
      }
      if (document.activeElement?.tagName === "INPUT" || document.activeElement?.tagName === "TEXTAREA") {
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const currentIndex = items.findIndex((i) => i.number === selectedNumber);
        let nextIndex = currentIndex;
        if (e.key === "ArrowDown") {
          nextIndex = currentIndex < items.length - 1 ? currentIndex + 1 : 0;
        } else {
          nextIndex = currentIndex > 0 ? currentIndex - 1 : items.length - 1;
        }
        if (items[nextIndex]) {
          setSelectedNumber(items[nextIndex].number);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [previewOpen, selectedNumber, items]);

  const handleStartSession = async () => {
    if (!selectedItem) return;
    const prompt = buildAgentPrompt(tab, selectedItem, detail);
    const sessionTitle = `${tab === "pr" ? "PR" : "Issue"} #${selectedItem.number}: ${selectedItem.title}`;
    setActionLoading("session");
    try {
      if (onStartSession) {
        await onStartSession(sessionTitle, prompt);
      } else if (onUseAsPrompt) {
        onUseAsPrompt(prompt);
      }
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
      await executeGitHubItemAction(projectPath, tab, selectedItem.number, action);
      if (action === "checkout") {
        await onBranchCheckout?.();
        setActionSuccess("checkout");
        setTimeout(() => setActionSuccess(null), 2000);
      }
      if (selectedNumber) {
        const d = await getGitHubDetail(projectPath, tab, selectedNumber);
        setDetail(d);
      }
      await loadData();
    } catch (err) {
      setError(String(err));
    } finally {
      setActionLoading(null);
    }
  };

  return (
    <section className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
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

      {selectedNumber && selectedItem ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 text-xs">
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
              <Button size="sm" variant="outline" className="mt-2" onClick={() => setSelectedNumber(selectedNumber)}>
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
                            detail.mergeable === "MERGEABLE" ? "bg-success" : "bg-danger"
                          }`}
                        />
                        {detail.mergeable === "MERGEABLE" ? "No conflicts" : "Conflicting"}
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
                      const isPassing = ["success", "passed"].includes(state);
                      const isFailing = ["failure", "failing", "timed_out", "action_required"].includes(state);
                      return (
                        <div key={idx} className="flex items-center gap-1.5 text-meta">
                          <span
                            className={`size-2 shrink-0 rounded-full ${
                              isPassing ? "bg-success" : isFailing ? "bg-danger" : "bg-warning"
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
                  disabled={actionLoading === "session"}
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
                    disabled={actionLoading === "checkout"}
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
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => openGitHubUrl(selectedItem.url)}
                  data-feature="GH-11"
                >
                  Open in browser ↗
                </Button>
              </section>
            </div>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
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
                onClick={() => {
                  setTab("issue");
                  setSelectedNumber(null);
                }}
                aria-selected={tab === "issue"}
              >
                Issues
              </button>
              <button
                type="button"
                className={`h-6 flex-1 rounded-sm text-xs font-medium transition-colors ${
                  tab === "pr" ? "bg-accent text-accent-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => {
                  setTab("pr");
                  setSelectedNumber(null);
                }}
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
                onClick={() => setStateFilter("open")}
              >
                Open
              </button>
              <button
                type="button"
                className={`h-6 rounded-sm px-2 text-meta font-medium transition-colors ${
                  stateFilter === "closed" ? "bg-accent text-accent-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => setStateFilter("closed")}
              >
                Closed
              </button>
              <button
                type="button"
                className={`h-6 rounded-sm px-2 text-meta font-medium transition-colors ${
                  stateFilter === "all" ? "bg-accent text-accent-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => setStateFilter("all")}
              >
                All
              </button>
              <label className="ml-auto flex items-center gap-1.5 whitespace-nowrap text-meta text-muted-foreground">
                <input
                  type="checkbox"
                  checked={assignedToMe}
                  disabled={!status?.authenticated}
                  onChange={(e) => setAssignedToMe(e.target.checked)}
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
                  onClick={() => void loadData()}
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
                <div className="space-y-1 p-2">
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
                    const ci = item.kind === "pr" ? getCiStatus(item as GhPullRequest) : null;
                    const commentCount = getCommentCount(item);
                    const isSelected = selectedNumber === item.number;
                    const isOpen = item.state.toLowerCase() === "open";
                    const isMerged = item.state.toLowerCase() === "merged";

                    return (
                      <button
                        key={`${item.kind}-${item.number}`}
                        type="button"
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
      )}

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
