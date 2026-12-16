import { useEffect, useReducer, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  FileText,
  Files,
  Plus,
  RefreshCw,
  Search,
  XCircle,
  X,
} from "lucide-react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { loadMergeMethod, saveMergeMethod } from "./mergeMethod";
import { Markdown } from "../../components/markdown/Markdown";
import { DiffBlock } from "../../components/agents/diff-block";
import { numberDiff } from "../agent-detail/diff";
import { routeFileLink } from "../files/links";
import { listWorktrees, removeWorktree, type Worktree } from "../workspace/api";
import {
  checkGitHubStatus,
  classifyGhCheck,
  executeGitHubItemAction,
  getCiRollupStatus,
  getGitHubDetail,
  getGitHubMergeMethods,
  getGitHubPrDiff,
  getGitHubRepoName,
  getGitHubWorkspaceStatus,
  listGitHubIssues,
  listGitHubPullRequests,
  mergeGitHubPullRequest,
  openGitHubUrl,
  type GhFileDiff,
  type GhIssue,
  type GhItemDetail,
  type GhMergeMethod,
  type GhMergeMethods,
  type GhPullRequest,
  type GhStatus,
} from "./api";
import { settingsGetAll, type SettingValue } from "../settings/api";
import { buildAgentPrompt } from "./prompt";
import { tabTone, toneClass, TabStatusIcon, type TabStatus } from "./tabTone";
import { cardToneClass, type CardTone } from "./cardTone";
import { registerGitHubLinkHandler } from "./links";
import { githubCache, githubDiffKey, githubItemKey, githubListKey } from "./cache";
import {
  githubTabsReducer,
  itemTabId,
  loadProjectGitHubTabs,
  parseGitHubItemUrl,
  saveProjectGitHubTabs,
  type GitHubTab,
  type GitHubTabsState,
} from "./tabs";

export type GitHubItem = (GhIssue | GhPullRequest) & { kind: "issue" | "pr" };

/** @adr ADR-0008.D1 */
export interface GitHubPanelProps {
  active?: boolean;
  projectPath?: string;
  projectName?: string;
  projectId?: number;
  /** The current session is used for session-specific actions. */
  sessionId?: number | null;
  /** Called when a link opens a tab so the host can expand the panel (ADR-0041.D2). */
  onReveal?: () => void;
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

/** @adr ADR-0068.D5 */
function GitHubRefreshHeader({ projectPath, repoName: repoNameOverride, updatedAt, refreshing, onRefresh }: { projectPath?: string; repoName?: string; updatedAt: number | null; refreshing: boolean; onRefresh: () => void }) {
  const [, tick] = useState(0);
  const [repoName, setRepoName] = useState<string | null>(null);
  useEffect(() => { const timer = window.setInterval(() => tick((n) => n + 1), 60_000); return () => window.clearInterval(timer); }, []);
  useEffect(() => {
    if (repoNameOverride || !projectPath) { setRepoName(null); return; }
    let active = true;
    void getGitHubRepoName(projectPath).then((name) => { if (active) setRepoName(name || null); }).catch(() => { if (active) setRepoName(null); });
    return () => { active = false; };
  }, [projectPath, repoNameOverride]);
  const displayedRepoName = repoNameOverride || repoName;
  const minutes = updatedAt === null ? null : Math.max(0, Math.floor((Date.now() - updatedAt) / 60_000));
  const age = minutes === null ? "" : minutes === 0 ? "Updated just now" : minutes === 1 ? "Updated 1 min ago" : `Updated ${minutes} min ago`;
  return <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b px-2 text-xs text-muted-foreground">
    {displayedRepoName ? <span className="min-w-0 truncate font-medium text-foreground/80" title={displayedRepoName}>{displayedRepoName}</span> : <span />}
    <div className="flex shrink-0 items-center gap-2">
      <span>{age}</span>
      <button type="button" aria-label="Refresh GitHub" title="Refresh GitHub" disabled={refreshing} aria-busy={refreshing} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground" onClick={onRefresh}>
        <RefreshCw className={`size-3.5${refreshing ? " animate-spin" : ""}`} />
      </button>
    </div>
  </div>;
}

interface GitHubListTabProps {
  projectPath?: string;
  activeItemId: string | null;
  active: boolean;
  onOpenItem: (kind: "issue" | "pr", number: number, background: boolean, status: TabStatus) => void;
  checkStatus: () => Promise<GhStatus>;
  getSettings: () => Promise<Record<string, SettingValue>>;
}

/** @adr ADR-0068.D4 @adr ADR-0068.D5 */
export function GitHubListTab({ projectPath, activeItemId, active, onOpenItem, checkStatus, getSettings }: GitHubListTabProps) {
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
  const [items, setItems] = useState<GitHubItem[]>(() => githubCache.get<GitHubItem[]>(githubListKey(projectPath ?? "", tab, stateFilter, assignedToMe, ""))?.value ?? []);
  const [loading, setLoading] = useState(() => !githubCache.get(githubListKey(projectPath ?? "", tab, stateFilter, assignedToMe, "")));
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);


  const listContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRequestRef = useRef(0);
  const statusRequestRef = useRef<Promise<GhStatus> | null>(null);

  useEffect(() => {
    let active = true;
    setSettingsLoaded(false);
    if (!githubCache.get(githubListKey(projectPath ?? "", tab, stateFilter, assignedToMe, submittedQuery))) setLoading(true);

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
      void loadData(submittedQuery, true);
    }
  };

  /** @adr ADR-0068.D4 */
  const loadData = async (query = submittedQuery, force = false) => {
    const request = ++listRequestRef.current;
    const key = githubListKey(projectPath ?? "", tab, stateFilter, assignedToMe, query);
    const cached = githubCache.get<GitHubItem[]>(key);
    if (cached) { setItems(cached.value); setUpdatedAt(cached.updatedAt); } else setUpdatedAt(null);
    setLoading(!cached);
    setRefreshing(true);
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
      const result = await githubCache.refetch(key, async (): Promise<GitHubItem[]> => {
      const number = query.trim().match(/^#?(\d+)$/);
      if (number && projectPath) {
        const item = await getGitHubDetail(projectPath, tab, Number(number[1]));
        const itemState = item.state.toLowerCase();
        const matchesState = stateFilter === "all" || itemState === stateFilter;
        const matchesAssignee = !assignedToMe || !!st.username && !!item.assignees?.some((assignee) => assignee.login?.toLowerCase() === st.username?.toLowerCase());
        return matchesState && matchesAssignee ? [{ ...item, kind: tab }] : [];
      } else if (tab === "issue") {
        const issues = await listGitHubIssues(projectPath, query, stateFilter, assignedToMe);
        return issues.map((i) => ({ ...i, kind: "issue" }));
      } else {
        const prs = await listGitHubPullRequests(projectPath, query, stateFilter, assignedToMe);
        return prs.map((p) => ({ ...p, kind: "pr" }));
      }
      }, { force });
      if (request === listRequestRef.current) setItems(result.value);
      if (request === listRequestRef.current) setUpdatedAt(result.updatedAt);
      if (request === listRequestRef.current) setError(null);
    } catch (err: unknown) {
      if (request === listRequestRef.current) setError(cached ? "Couldn't refresh" : err instanceof Error ? err.message : String(err));
    } finally {
      if (request === listRequestRef.current) { setLoading(false); setRefreshing(false); }
    }
  };

  useEffect(() => {
    if (!settingsLoaded || !active) return;
    void loadData();
    return () => { listRequestRef.current++; };
  }, [settingsLoaded, tab, stateFilter, assignedToMe, projectPath, submittedQuery, active]);

  useEffect(() => {
    if (!active || !settingsLoaded) return;
    const focus = () => { void loadData(); };
    window.addEventListener("focus", focus);
    const unsubscribe = githubCache.subscribe((prefix) => {
      if (prefix[0] === (projectPath ?? "") && prefix[1] === "list") void loadData();
    });
    return () => { window.removeEventListener("focus", focus); unsubscribe(); };
  }, [active, settingsLoaded, tab, stateFilter, assignedToMe, projectPath, submittedQuery]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submittedQuery === searchQuery) void loadData(searchQuery, true);
    else setSubmittedQuery(searchQuery);
  };

  const handleSearchChange = (val: string) => {
    setSearchQuery(val);
    if (!val.trim()) setSubmittedQuery("");
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.metaKey && e.key.toLowerCase() === "r") { e.preventDefault(); handleRetry(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const target = e.target as HTMLElement;
    if (!target.matches("[data-item-number]")) return;
    const rows = Array.from(listContainerRef.current?.querySelectorAll<HTMLButtonElement>("[data-item-number]") ?? []);
    const index = rows.indexOf(target as HTMLButtonElement);
    if (index < 0 || !rows.length) return;
    e.preventDefault();
    rows[(index + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length].focus();
  };

  return (
    <section onKeyDown={handleKeyDown} className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
          <GitHubRefreshHeader projectPath={projectPath} updatedAt={updatedAt} refreshing={refreshing} onRefresh={handleRetry} />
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
                  disabled={loading || refreshing}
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
                    const isSelected = activeItemId === itemTabId(item.kind, item.number);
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
                        onClick={(event) => onOpenItem(item.kind, item.number, event.metaKey || event.ctrlKey, { state: item.state, isDraft: (item as GhPullRequest).isDraft })}
                        onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); onOpenItem(item.kind, item.number, true, { state: item.state, isDraft: (item as GhPullRequest).isDraft }); } }}
                        onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }}
                      >
                        <span
                          className={`size-2 shrink-0 rounded-full ${
                            isOpen ? "bg-success" : isMerged ? "bg-merged" : "bg-danger"
                          }`}
                          title={item.state}
                        />
                        <span className="shrink-0 tabular-nums text-muted-foreground">#{item.number}</span>
                        <span className="min-w-0 flex-1 truncate text-xs text-foreground">{item.title}</span>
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
    </section>
  );
}

interface GitHubItemTabProps {
  projectPath?: string;
  active: boolean;
  tab: "issue" | "pr";
  selectedNumber: number;
  selectedUrl?: string;
  onStatus: (status: TabStatus) => void;
  onLoadError?: (error: string) => void;
  onUseAsPrompt?: (prompt: string) => void;
  promptDisabled: boolean;
  onStartSession?: (title: string, promptText: string) => Promise<void>;
  onBranchCheckout?: () => Promise<void> | void;
  onPrMerged?: (pr: { number: number; url?: string; headRefName?: string }) => void;
}

/** @adr ADR-0068.D4 @adr ADR-0068.D5 @adr ADR-0081.D1 @adr ADR-0081.D2 */
export function GitHubItemTab({ projectPath, active, tab, selectedNumber, selectedUrl, onStatus, onLoadError, onUseAsPrompt, promptDisabled, onStartSession, onBranchCheckout, onPrMerged }: GitHubItemTabProps) {
  const itemCacheKey = (path: string) => selectedUrl ? [path, tab, selectedUrl] as const : githubItemKey(path, tab, selectedNumber);
  const diffCacheKey = (path: string) => selectedUrl ? [path, "pr-diff", selectedUrl] as const : githubDiffKey(path, selectedNumber);
  const parsedUrl = selectedUrl ? parseGitHubItemUrl(selectedUrl) : null;
  const targetRepo = parsedUrl ? `${parsedUrl.owner}/${parsedUrl.repo}` : undefined;
  const [detail, setDetail] = useState<GhItemDetail | null>(() => projectPath ? githubCache.get<GhItemDetail>(itemCacheKey(projectPath))?.value ?? null : null);
  const parsedDetailUrl = !targetRepo && detail?.url ? parseGitHubItemUrl(detail.url) : null;
  const headerRepoName = targetRepo ?? (parsedDetailUrl ? `${parsedDetailUrl.owner}/${parsedDetailUrl.repo}` : undefined);
  const [detailLoading, setDetailLoading] = useState(() => !projectPath || !githubCache.get(itemCacheKey(projectPath)));
  const [detailError, setDetailError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(() => projectPath ? githubCache.get(itemCacheKey(projectPath))?.updatedAt ?? null : null);
  const detailRequestRef = useRef(0);
  const previousStateRef = useRef<string | null>(detail?.state ?? null);
  const onPrMergedRef = useRef(onPrMerged);
  onPrMergedRef.current = onPrMerged;
  const [error, setError] = useState<string | null>(null);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [dirty, setDirty] = useState<boolean | null>(null);
  const [worktrees, setWorktrees] = useState<Worktree[]>([]);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [checksOpen, setChecksOpen] = useState(false);
  const [mergeMethods, setMergeMethods] = useState<GhMergeMethods | null>(null);
  const [chosenMethod, setChosenMethod] = useState<GhMergeMethod>(() => loadMergeMethod() ?? "merge");
  const [diffFiles, setDiffFiles] = useState<GhFileDiff[] | null>(() => projectPath && tab === "pr" ? githubCache.get<GhFileDiff[]>(diffCacheKey(projectPath))?.value ?? null : null);

  useEffect(() => {
    previousStateRef.current = null;
  }, [projectPath, tab, selectedNumber, selectedUrl]);

  useEffect(() => {
    if (!projectPath || tab !== "pr") return;
    let active = true;
    setDirty(null);
    void getGitHubWorkspaceStatus(projectPath).then(([, isDirty]) => { if (active) setDirty(isDirty); }).catch(() => { if (active) setDirty(null); });
    void listWorktrees(projectPath, true).then((entries) => { if (active) setWorktrees(entries); }).catch(() => { if (active) setWorktrees([]); });
    return () => { active = false; };
  }, [projectPath, tab, selectedNumber]);

  /** @adr ADR-0072.D2 */
  useEffect(() => {
    setDiffFiles(projectPath && tab === "pr" ? githubCache.get<GhFileDiff[]>(diffCacheKey(projectPath))?.value ?? null : null);
  }, [projectPath, tab, selectedNumber, selectedUrl]);

  /** @adr ADR-0072.D2 Loads and caches the PR's per-file diff on first expand of the changed-files disclosure. */
  const loadDiff = () => {
    if (!projectPath || tab !== "pr") return;
    void githubCache.refetch(diffCacheKey(projectPath), () => getGitHubPrDiff(projectPath, selectedNumber, selectedUrl)).then((result) => setDiffFiles(result.value)).catch(() => undefined);
  };

  /** @adr ADR-0068.D4 */
  const loadDetail = async (force = false) => {
    if (!projectPath) { setDetail(null); setDetailLoading(false); return; }
    const request = ++detailRequestRef.current;
    const key = itemCacheKey(projectPath);
    const cached = githubCache.get<GhItemDetail>(key);
    if (cached) { setDetail(cached.value); setUpdatedAt(cached.updatedAt); } else setUpdatedAt(null);
    setDetailLoading(!cached);
    setRefreshing(true);
    setDetailError(null);
    try {
      const result = await githubCache.refetch(key, () => getGitHubDetail(projectPath, tab, selectedNumber, selectedUrl), { force });
      const d = result.value;
      if (request === detailRequestRef.current) {
        if (tab === "pr" && previousStateRef.current !== null && previousStateRef.current.toUpperCase() !== "MERGED" && d.state.toUpperCase() === "MERGED") {
          onPrMergedRef.current?.({ number: d.number, url: d.url, headRefName: d.headRefName });
        }
        previousStateRef.current = d.state;
        setDetail(d);
        setUpdatedAt(result.updatedAt);
        setRefreshError(false);
        onStatus({ state: d.state, isDraft: d.isDraft, mergeable: d.mergeable });
      }
    } catch (err) {
      if (request === detailRequestRef.current) {
        if (cached) setRefreshError(true);
        else {
          const message = err instanceof Error ? err.message : String(err);
          setDetailError(String(err));
          onLoadError?.(message);
        }
      }
    } finally {
      if (request === detailRequestRef.current) { setDetailLoading(false); setRefreshing(false); }
    }
  };
  useEffect(() => {
    if (!active) return;
    void loadDetail();
    const focus = () => { void loadDetail(); };
    window.addEventListener("focus", focus);
    return () => { detailRequestRef.current++; window.removeEventListener("focus", focus); };
  }, [projectPath, tab, selectedNumber, selectedUrl, active]);

  const hasPendingChecks = tab === "pr" && !!detail?.statusCheckRollup?.some((check) => classifyGhCheck(check) === "pending");
  useEffect(() => {
    if (!active || !hasPendingChecks) return;
    const timer = window.setInterval(() => { if (!document.hidden) void loadDetail(true); }, 30_000);
    return () => window.clearInterval(timer);
  }, [active, hasPendingChecks, projectPath, tab, selectedNumber, selectedUrl]);

  const invalidateAfterAction = () => {
    if (!projectPath) return;
    githubCache.invalidate(itemCacheKey(projectPath));
    githubCache.invalidate([projectPath, "list"]);
    void loadDetail();
  };

  const selectedItem = detail ?? { number: selectedNumber, title: `#${selectedNumber}`, state: "", url: "" };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.metaKey && e.key.toLowerCase() === "r") { e.preventDefault(); void loadDetail(true); return; }
    if (mergeOpen && !previewOpen && e.key === "Escape" && actionLoading !== "merge") {
      e.preventDefault();
      e.stopPropagation();
      setMergeOpen(false);
    }
    if (previewOpen && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setPreviewOpen(false);
    }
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
      await executeGitHubItemAction(projectPath, tab, selectedItem.number, action, selectedUrl);
      if (action === "checkout") {
        await onBranchCheckout?.();
        setActionSuccess("checkout");
        setTimeout(() => setActionSuccess(null), 2000);
      }
      invalidateAfterAction();
    } catch (err) {
      setError(String(err));
    } finally {
      setActionLoading(null);
    }
  };

  /** @adr ADR-0043.D2 */
  useEffect(() => {
    if (!projectPath || tab !== "pr") return;
    let active = true;
    setMergeMethods(null);
    void getGitHubMergeMethods(projectPath, targetRepo).then((methods) => { if (active) setMergeMethods(methods); }).catch(() => undefined);
    return () => { active = false; };
  }, [projectPath, tab, selectedNumber, targetRepo]);

  /** @adr ADR-0043.D4 The remembered method, or the first allowed one when the repository disallows it. */
  const mergeMethod: GhMergeMethod = mergeMethods && !mergeMethods[MERGE_METHODS[chosenMethod].allowed]
    ? (["merge", "squash", "rebase"] as const).find((method) => mergeMethods[MERGE_METHODS[method].allowed]) ?? chosenMethod
    : chosenMethod;
  const chooseMergeMethod = (method: GhMergeMethod) => { setChosenMethod(method); saveMergeMethod(method); setMergeOpen(false); };

  /** @adr ADR-0043.D1 @adr ADR-0081.D1 */
  const handleMerge = async () => {
    if (!projectPath || !selectedItem) return;
    setActionLoading("merge");
    setError(null);
    try {
      await mergeGitHubPullRequest(projectPath, selectedItem.number, mergeMethod, selectedUrl);
      previousStateRef.current = "MERGED";
      setMergeOpen(false);
      onPrMergedRef.current?.({ number: selectedItem.number, url: detail?.url ?? selectedItem.url ?? selectedUrl, headRefName: detail?.headRefName });
      invalidateAfterAction();
    } catch (err) {
      setError(String(err));
    } finally {
      setActionLoading(null);
    }
  };

  const mergeBlocked = tab === "pr" && detail?.mergeable === "CONFLICTING";
  const checks = tab === "pr" ? detail?.statusCheckRollup ?? [] : [];
  const checkSummary = (() => {
    const states = checks.map(classifyGhCheck);
    const failing = states.filter((state) => state === "failing").length;
    const pending = states.filter((state) => state === "pending").length;
    if (checks.length === 0) return { tone: "bg-muted-foreground", text: "No checks reported" };
    if (failing > 0) return { tone: "bg-danger", text: `${failing} of ${checks.length} checks failing` };
    if (pending > 0) return { tone: "bg-warning", text: `${pending} of ${checks.length} checks running` };
    return { tone: "bg-success", text: `All ${checks.length} checks passed` };
  })();

  /** @adr ADR-0072.D1 The Checks card is tinted by the overall check result; it stays neutral when there are none. */
  const checksCardTone: CardTone = (() => {
    const states = checks.map(classifyGhCheck);
    if (states.some((state) => state === "failing")) return "danger";
    if (states.some((state) => state === "pending")) return "warning";
    if (checks.length > 0) return "success";
    return "neutral";
  })();
  const ChecksCardIcon = checksCardTone === "success" ? CheckCircle2 : checksCardTone === "warning" ? AlertTriangle : checksCardTone === "danger" ? XCircle : CheckCircle2;

  /** @adr ADR-0072.D1 The pinned footer keeps its own tint, matching merge readiness. */
  const footerTone: CardTone = mergeBlocked ? "danger" : checks.some((check) => classifyGhCheck(check) === "failing") ? "warning" : detail?.mergeable === "MERGEABLE" ? "success" : "neutral";

  /** @adr ADR-0072.D3 One split button replaces the Actions card: "Start session from this" is primary, the rest live in its dropdown. */
  const actionSplitButton = (
    <div className="inline-flex shrink-0">
      <Button
        size="sm"
        className="h-7 rounded-r-none text-xs"
        onClick={handleStartSession}
        disabled={!projectPath || !onStartSession || actionLoading === "session"}
        data-feature="GH-8"
      >
        {actionLoading === "session" ? "Starting…" : "Start session from this"}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" className="h-7 rounded-l-none border-l border-background/30 px-1.5" aria-label="More actions">
            <ChevronDown className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onSelect={() => setPreviewOpen(true)} data-feature="GH-7">Preview prompt</DropdownMenuItem>
          <DropdownMenuItem onSelect={handleUseAsPrompt} disabled={promptDisabled || !onUseAsPrompt} data-feature="GH-9">{actionSuccess === "prompt" ? "Inserted!" : "Use as prompt"}</DropdownMenuItem>
          {tab === "pr" && (
            <DropdownMenuItem onSelect={() => handleExecuteAction("checkout")} disabled={actionLoading === "checkout" || dirty !== false} data-feature="GH-10">
              {actionLoading === "checkout" ? "Checking out…" : actionSuccess === "checkout" ? "Checked out!" : "Check out branch"}
            </DropdownMenuItem>
          )}
          {tab === "pr" && <DropdownMenuItem onSelect={() => void handleAgentAction("review")} disabled={!onStartSession || !projectPath || !!actionLoading}>Review with agent</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => void handleAgentAction("resolve")} disabled={!onStartSession || !projectPath || !!actionLoading}>Resolve with agent</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void openGitHubUrl(selectedItem.url)} disabled={!selectedItem.url} data-feature="GH-11">Open in browser ↗</DropdownMenuItem>
          {tab === "pr" && detail?.isDraft && (
            <DropdownMenuItem onSelect={() => handleExecuteAction("ready")} disabled={actionLoading === "ready"}>
              {actionLoading === "ready" ? "Marking ready…" : "Ready for review"}
            </DropdownMenuItem>
          )}
          {(detail?.state || selectedItem.state).toLowerCase() === "closed" && (
            <DropdownMenuItem onSelect={() => handleExecuteAction("reopen")} disabled={actionLoading === "reopen"}>
              {actionLoading === "reopen" ? "Reopening…" : "Reopen"}
            </DropdownMenuItem>
          )}
          {matchingWorktree && (
            <DropdownMenuItem onSelect={() => void handleRemoveWorktree()} disabled={!!actionLoading || !matchingWorktree.instance}>
              Remove worktree
              {!matchingWorktree.instance && <span className="block text-meta text-muted-foreground" role="status">Cannot remove worktree: instance identity is unavailable.</span>}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  return (
    <section onKeyDown={handleKeyDown} className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
      <GitHubRefreshHeader projectPath={projectPath} repoName={headerRepoName} updatedAt={updatedAt} refreshing={refreshing} onRefresh={() => void loadDetail(true)} />
      {refreshError && <p className="px-4 pt-2 text-xs text-muted-foreground">Couldn't refresh</p>}
      {error && <div role="alert" className="mx-4 mt-3 shrink-0 rounded-md border border-destructive/50 bg-destructive/10 p-2 text-xs text-destructive">{error}</div>}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto p-4 text-xs">
          {detailLoading ? (
            <div aria-busy="true" aria-label={tab === "pr" ? "Loading pull request details" : "Loading issue details"} className="space-y-3">
              <section>
                <div className="flex flex-wrap items-center gap-1.5 text-meta text-muted-foreground">
                  <Skeleton className="size-2 shrink-0 rounded-full" />
                  <Skeleton className="h-3 w-10" />
                  <span>·</span>
                  <span>#{selectedNumber}</span>
                </div>
                <Skeleton className="mt-2 h-4 w-4/5" />
                <Skeleton className="mt-1.5 h-3 w-40" />
              </section>

              <section className="rounded-md border p-3">
                <dl className="grid grid-cols-4 gap-x-2 gap-y-2 text-meta">
                  <dt><Skeleton className="h-3 w-12" /></dt>
                  <dd className="col-span-3 flex gap-1">
                    <Skeleton className="h-4 w-14 rounded-full" />
                    <Skeleton className="h-4 w-16 rounded-full" />
                  </dd>
                  <dt><Skeleton className="h-3 w-14" /></dt>
                  <dd className="col-span-3"><Skeleton className="h-3 w-28" /></dd>
                  {tab === "pr" && (
                    <>
                      <dt><Skeleton className="h-3 w-14" /></dt>
                      <dd className="col-span-3"><Skeleton className="h-3 w-44" /></dd>
                      <dt><Skeleton className="h-3 w-16" /></dt>
                      <dd className="col-span-3"><Skeleton className="h-3 w-24" /></dd>
                    </>
                  )}
                </dl>
              </section>

              <section className="rounded-md border p-3">
                <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                  <FileText className="size-3.5" aria-hidden />
                  Description
                </h3>
                <div className="space-y-2">
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-3 w-11/12" />
                  <Skeleton className="h-3 w-3/4" />
                </div>
              </section>

              {tab === "pr" && (
                <section className="rounded-md border p-3">
                  <div className="flex items-center justify-between">
                    <Skeleton className="h-3.5 w-28" />
                    <Skeleton className="h-3 w-12" />
                  </div>
                  <div className="mt-2 space-y-1.5">
                    <Skeleton className="h-3 w-2/3" />
                    <Skeleton className="h-3 w-1/2" />
                  </div>
                </section>
              )}
            </div>
          ) : detailError ? (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-destructive">
              <p className="font-semibold">Failed to load details</p>
              <p className="mt-1 text-meta">{detailError}</p>
              <Button size="sm" variant="outline" className="mt-2" onClick={() => void loadDetail(true)}>
                Retry
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <section>
                <div className="flex flex-wrap items-center gap-1.5 text-meta text-muted-foreground">
                  <span
                    className={`size-2 shrink-0 rounded-full ${
                      (detail?.state || selectedItem.state).toLowerCase() === "open"
                        ? "bg-success"
                        : (detail?.state || selectedItem.state).toLowerCase() === "merged"
                        ? "bg-merged"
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

              <section className="rounded-md border p-3">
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

                  {tab === "pr" && detail?.mergeable && detail.state.toLowerCase() === "open" && (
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

              <section className="rounded-md border p-3">
                <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold"><FileText className="size-3.5 text-muted-foreground" aria-hidden />Description</h3>
                {detail?.body ? (
                  <Markdown source={detail.body} />
                ) : (
                  <p className="text-muted-foreground italic">No description provided.</p>
                )}
              </section>

              {detail?.comments && detail.comments.length > 0 && (
                <section className="rounded-md border p-3">
                  <h3 className="mb-1.5 text-xs font-semibold">Comments · {detail.comments.length}</h3>
                  {detail.comments.length > 1 ? (
                    <details open data-feature="GH-6" className="group">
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
                <section className={`rounded-md border p-3 ${cardToneClass[checksCardTone]}`}>
                  <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold"><ChecksCardIcon className={`size-3.5 ${checksCardTone === "success" ? "text-success" : checksCardTone === "warning" ? "text-warning" : checksCardTone === "danger" ? "text-danger" : "text-muted-foreground"}`} aria-hidden />Checks · {detail.statusCheckRollup.length} total</h3>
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

              {/* @adr ADR-0072.D2 */}
              {tab === "pr" && detail?.files && detail.files.length > 0 && (
                <section className="rounded-md border p-3">
                  <details>
                    <summary className="flex cursor-pointer items-center justify-between text-xs font-semibold" onClick={loadDiff}>
                      <span className="flex items-center gap-1.5"><Files className="size-3.5 text-muted-foreground" aria-hidden />Changed files · {detail.files.length}</span>
                      {(detail.additions !== undefined || detail.deletions !== undefined) && (
                        <span className="font-mono">
                          +{detail.additions ?? 0} −{detail.deletions ?? 0}
                        </span>
                      )}
                    </summary>
                    <div className="mt-1.5 space-y-1 border-t pt-1.5">
                      {detail.files.map((file, idx) => {
                        const match = diffFiles?.find((entry) => entry.path === file.path);
                        return (
                          <details key={idx}>
                            <summary className="flex cursor-pointer items-center gap-1.5 text-meta">
                              <button
                                type="button"
                                className="min-w-0 flex-1 truncate text-left font-mono underline-offset-2 hover:underline"
                                onClick={(event) => { event.preventDefault(); event.stopPropagation(); routeFileLink(file.path); }}
                              >
                                {file.path}
                              </button>
                              {(file.additions !== undefined || file.deletions !== undefined) && (
                                <span className="ml-auto font-mono text-muted-foreground">
                                  +{file.additions ?? 0} −{file.deletions ?? 0}
                                </span>
                              )}
                            </summary>
                            {!diffFiles ? null : match?.unavailable || !match ? (
                              <p className="px-1 italic">Diff unavailable</p>
                            ) : (
                              <DiffBlock diff={match.diff} display={numberDiff(match.diff)} className="my-1 max-h-64" />
                            )}
                          </details>
                        );
                      })}
                    </div>
                  </details>
                </section>
              )}

            </div>
          )}
      </div>
      {/* @adr ADR-0072.D3 Merged/closed PRs and issues get a slim footer holding only the split button; the open-PR case puts it beside the merge controls below. */}
      {detailLoading && (
        tab === "pr" ? (
          <section aria-hidden="true" className="shrink-0 space-y-2 border-t bg-background p-3 text-xs">
            <div className="space-y-1.5">
              <Skeleton className="h-3 w-44" />
              <Skeleton className="h-3 w-48" />
            </div>
            <div className="flex items-center justify-between gap-1.5">
              <Skeleton className="h-7 w-28" />
              <Skeleton className="h-7 w-36" />
            </div>
          </section>
        ) : (
          <section aria-hidden="true" className="flex shrink-0 justify-end border-t bg-background p-3 text-xs">
            <Skeleton className="h-7 w-36" />
          </section>
        )
      )}
      {!(tab === "pr" && (detail?.state || selectedItem.state).toUpperCase() === "OPEN") && !detailLoading && !detailError && (
        <section aria-label="Item actions" className="flex shrink-0 justify-end border-t bg-background p-3 text-xs">
          {actionSplitButton}
        </section>
      )}
      {/* @adr ADR-0043.D3 */}
      {tab === "pr" && detail && !detailLoading && !detailError && detail.state.toUpperCase() === "OPEN" && (
        <section aria-label="Merge status" className={`max-h-[50%] shrink-0 space-y-2 overflow-y-auto border-t p-3 text-xs ${footerTone === "neutral" ? "bg-background" : cardToneClass[footerTone]}`} data-feature="GH-21">
          <ul className="space-y-1">
            <li className="flex items-center gap-1.5" data-feature="GH-21">
              <span className={`size-2 shrink-0 rounded-full ${checkSummary.tone}`} />
              <span>{checkSummary.text}</span>
              {checks.length > 0 && (
                <button type="button" className="ml-auto text-meta text-muted-foreground hover:text-foreground" aria-expanded={checksOpen} onClick={() => setChecksOpen((open) => !open)}>
                  {checksOpen ? "Hide checks" : "Show checks"}
                </button>
              )}
            </li>
            {checksOpen && (
              <li>
                <ul className="max-h-20 space-y-0.5 overflow-y-auto rounded-md border p-2">
                  {checks.map((check, idx) => {
                    const ci = classifyGhCheck(check);
                    return (
                      <li key={idx} className="flex items-center gap-1.5 text-meta">
                        <span className={`size-1.5 shrink-0 rounded-full ${ci === "passing" ? "bg-success" : ci === "failing" ? "bg-danger" : "bg-warning"}`} />
                        <span className="truncate">{check.name || check.context || "Check"}</span>
                      </li>
                    );
                  })}
                </ul>
              </li>
            )}
            {detail.reviewDecision && (
              <li className="flex items-center gap-1.5" data-feature="GH-21">
                <span className={`size-2 shrink-0 rounded-full ${detail.reviewDecision === "APPROVED" ? "bg-success" : detail.reviewDecision === "CHANGES_REQUESTED" ? "bg-danger" : "bg-warning"}`} />
                <span>{detail.reviewDecision === "APPROVED" ? "Approved" : detail.reviewDecision === "CHANGES_REQUESTED" ? "Changes requested" : "Review required"}</span>
              </li>
            )}
            <li className="flex items-center gap-1.5" data-feature="GH-21">
              <span className={`size-2 shrink-0 rounded-full ${mergeBlocked ? "bg-danger" : detail.mergeable === "MERGEABLE" ? "bg-success" : "bg-warning"}`} />
              <span role={mergeBlocked ? "status" : undefined} data-feature="GH-20">
                {mergeBlocked ? "This branch has conflicts that must be resolved before merging." : detail.mergeable === "MERGEABLE" ? "No conflicts with the base branch." : "Checking for conflicts…"}
              </span>
            </li>
          </ul>
          {/* @adr ADR-0072.D3 The split button shares this row with the merge controls; merge itself stays a separate control. */}
          <div className="flex items-center justify-between gap-1.5">
            {detail.isDraft ? (
              <p className="text-muted-foreground">This is a draft. Mark it ready for review to merge.</p>
            ) : mergeOpen ? (
              <div role="group" aria-label="Merge pull request" className="flex gap-1.5" data-feature="GH-18">
                <Button size="sm" className="h-7 text-xs" onClick={() => void handleMerge()} disabled={mergeBlocked || actionLoading === "merge"}>
                  {actionLoading === "merge" ? "Merging…" : `Confirm ${MERGE_METHODS[mergeMethod].confirm}`}
                </Button>
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setMergeOpen(false)} disabled={actionLoading === "merge"}>Cancel</Button>
              </div>
            ) : (
              <div className="inline-flex" data-feature="GH-22">
                <Button size="sm" className="h-7 rounded-r-none text-xs" onClick={() => setMergeOpen(true)} disabled={!projectPath || !!actionLoading || mergeBlocked} data-feature="GH-18">
                  {MERGE_METHODS[mergeMethod].button}
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" className="h-7 rounded-l-none border-l border-background/30 px-1.5" aria-label="Choose merge method" disabled={!projectPath || !!actionLoading}>
                      <ChevronDown className="size-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-64">
                    <DropdownMenuRadioGroup value={mergeMethod} onValueChange={(value) => chooseMergeMethod(value as GhMergeMethod)}>
                      {(["merge", "squash", "rebase"] as const).map((method) => {
                        const allowed = mergeMethods ? mergeMethods[MERGE_METHODS[method].allowed] : true;
                        return (
                          <DropdownMenuRadioItem key={method} value={method} disabled={!allowed} className="flex-col items-start gap-0 text-xs">
                            <span className="font-medium">{MERGE_METHODS[method].button}</span>
                            <span className="text-meta text-muted-foreground" data-feature={allowed ? undefined : "GH-20"}>{allowed ? MERGE_METHODS[method].hint : "Disabled by the repository settings"}</span>
                          </DropdownMenuRadioItem>
                        );
                      })}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
            {actionSplitButton}
          </div>
        </section>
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

function TabIcon({ tab, status }: { tab: GitHubTab; status?: TabStatus }) {
  if (tab.kind === "list") return null;
  return <TabStatusIcon kind={tab.kind} status={status} />;
}

function tabLabel(tab: GitHubTab): string {
  if (tab.kind === "list") return "GitHub";
  return tab.kind === "pr" ? `PR #${tab.number}` : `#${tab.number}`;
}

/** @adr ADR-0043.D4 */
const MERGE_METHODS: Record<GhMergeMethod, { button: string; confirm: string; hint: string; allowed: keyof GhMergeMethods }> = {
  merge: { button: "Merge pull request", confirm: "merge", hint: "All commits are added with a merge commit.", allowed: "mergeCommitAllowed" },
  squash: { button: "Squash and merge", confirm: "squash and merge", hint: "The commits are combined into one commit.", allowed: "squashMergeAllowed" },
  rebase: { button: "Rebase and merge", confirm: "rebase and merge", hint: "The commits are replayed onto the base branch.", allowed: "rebaseMergeAllowed" },
};

/** @adr ADR-0068.D3 */
export function GitHubPanel(props: GitHubPanelProps) {
  return <ProjectGitHubPanel key={String(props.projectId ?? props.projectPath ?? "no-project")} {...props} />;
}

/** @adr ADR-0041.D1 */
function ProjectGitHubPanel({
  projectPath,
  projectName,
  projectId,
  sessionId = null,
  active: panelActive = true,
  onReveal,
  onUseAsPrompt,
  promptDisabled = false,
  onStartSession,
  onBranchCheckout,
  checkStatus = checkGitHubStatus,
  getSettings = settingsGetAll,
}: GitHubPanelProps) {
  const projectKey = String(projectId ?? projectPath ?? "no-project");
  const [state, dispatch] = useReducer(githubTabsReducer, sessionId, (id): GitHubTabsState => loadProjectGitHubTabs(projectKey, id));
  const mounted = useRef(new Set<string>());
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const onRevealRef = useRef(onReveal);
  onRevealRef.current = onReveal;
  if (state.activeId) mounted.current.add(state.activeId);

  useEffect(() => { saveProjectGitHubTabs(projectKey, state); }, [projectKey, state]);

  /** @adr ADR-0041.D2 */
  useEffect(() => {
    if (!projectPath) return;
    return registerGitHubLinkHandler(async (link) => {
      const repository = await getGitHubRepoName(projectPath);
      if (repository.toLowerCase() !== `${link.owner}/${link.repo}`.toLowerCase()) return false;
      dispatch({ type: "open-item", kind: link.kind, number: link.number });
      onRevealRef.current?.();
      return true;
    });
  }, [projectPath]);

  const [statuses, setStatuses] = useState<Record<string, TabStatus>>({});
  const setStatus = (id: string, status: TabStatus) => setStatuses((current) => (current[id]?.state === status.state && current[id]?.isDraft === status.isDraft && current[id]?.mergeable === status.mergeable ? current : { ...current, [id]: status }));
  const openItem = (kind: "issue" | "pr", number: number, background: boolean, status: TabStatus) => {
    setStatus(itemTabId(kind, number), status);
    dispatch({ type: "open-item", kind, number, background });
  };

  const focusTab = (id: string) => requestAnimationFrame(() => tabRefs.current.get(id)?.focus());
  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLElement>, index: number) => {
    const { tabs } = state;
    const next = event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    dispatch({ type: "activate", id: tabs[next].id });
    focusTab(tabs[next].id);
  };

  const activeItemId = state.activeId && state.activeId !== "list" ? state.activeId : null;

  return (
    <section onKeyDown={(event) => {
      if (!event.defaultPrevented && event.metaKey && event.key.toLowerCase() === "r") {
        event.preventDefault();
        event.currentTarget.querySelector<HTMLButtonElement>('[role="tabpanel"]:not([hidden]) button[aria-label="Refresh GitHub"]')?.click();
      }
    }} className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
      <div className="flex h-12 shrink-0 items-center gap-1 border-b px-2" data-feature="GH-15">
        <div role="tablist" aria-label="GitHub tabs" data-feature="GH-14" className="flex min-w-0 items-center gap-1 overflow-x-auto">
          {state.tabs.map((tab, index) => {
            const active = tab.id === state.activeId;
            return (
              <div
                key={tab.id}
                data-tone={tab.kind === "list" ? undefined : tabTone(statuses[tab.id])}
                className={`group flex h-7 min-w-0 max-w-40 shrink-0 items-center gap-1 rounded-md border pl-1.5 font-mono text-meta tabular-nums ${
                  tab.kind === "list" ? (active ? "border-border bg-muted text-foreground" : "border-transparent text-muted-foreground hover:bg-accent hover:text-accent-foreground") : active ? toneClass[tabTone(statuses[tab.id])].active : toneClass[tabTone(statuses[tab.id])].idle
                }`}
              >
                <TabIcon tab={tab} status={statuses[tab.id]} />
                <button
                  ref={(element) => { if (element) tabRefs.current.set(tab.id, element); else tabRefs.current.delete(tab.id); }}
                  type="button"
                  role="tab"
                  id={`github-tab-${tab.id}`}
                  aria-selected={active}
                  aria-controls={`github-tabpanel-${tab.id}`}
                  tabIndex={active ? 0 : -1}
                  title={tabLabel(tab)}
                  className="min-w-0 flex-1 truncate pr-1 text-left outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  onClick={() => dispatch({ type: "activate", id: tab.id })}
                  onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); dispatch({ type: "close", id: tab.id }); } }}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
                >
                  {tabLabel(tab)}
                </button>
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={`Close ${tabLabel(tab)}`}
                  className="mr-1 grid size-4 shrink-0 place-items-center rounded opacity-50 hover:opacity-100 group-hover:opacity-100"
                  onClick={() => dispatch({ type: "close", id: tab.id })}
                >
                  <X className="size-3" />
                </button>
              </div>
            );
          })}
        </div>
        <button
          type="button"
          aria-label="New GitHub tab"
          title={projectName ? `Browse ${projectName} issues and pull requests` : "Browse issues and pull requests"}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          onClick={() => dispatch({ type: "open-list" })}
        >
          <Plus className="size-4" />
        </button>
        <span className="sr-only" data-feature="GH-17">Tabs restore per project</span>
      </div>

      {state.tabs.length === 0 && (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground">
          <p>No GitHub tabs open</p>
          <Button size="sm" variant="outline" onClick={() => dispatch({ type: "open-list" })}>Browse issues and pull requests</Button>
        </div>
      )}

      {state.tabs.map((tab) => {
        if (!mounted.current.has(tab.id)) return null;
        const active = tab.id === state.activeId;
        return (
          <div
            key={tab.id}
            role="tabpanel"
            id={`github-tabpanel-${tab.id}`}
            aria-labelledby={`github-tab-${tab.id}`}
            hidden={!active}
            className={active ? "flex min-h-0 min-w-0 flex-1 flex-col" : undefined}
          >
            {tab.kind === "list" ? (
              <GitHubListTab
                projectPath={projectPath}
                activeItemId={activeItemId}
                active={panelActive && active}
                onOpenItem={openItem}
                checkStatus={checkStatus}
                getSettings={getSettings}
              />
            ) : (
              <GitHubItemTab
                projectPath={projectPath}
                active={panelActive && active}
                tab={tab.kind}
                selectedNumber={tab.number}
                onStatus={(status) => setStatus(tab.id, status)}
                onUseAsPrompt={onUseAsPrompt}
                promptDisabled={promptDisabled}
                onStartSession={onStartSession}
                onBranchCheckout={onBranchCheckout}
              />
            )}
          </div>
        );
      })}
    </section>
  );
}
