import * as React from "react";
import type { DbEvent } from "../../../src-tauri/src/db/api";
import { FilesPanel } from "../../features/files/FilesPanel";
import { searchFiles } from "../../features/files/api";
import { GitPanel } from "../../features/git/GitPanel";
import { registerFileLinkHandler } from "../../features/files/links";
import { GitHubItemTab, GitHubListTab } from "../../features/github/GitHubPanel";
import { JiraIssueTab, JiraListTab } from "../../features/atlassian/AtlassianPanel";
import { atlassianGetStatus } from "../../features/atlassian/api";
import { parseJiraIssueUrl, registerJiraLinkHandler } from "../../features/atlassian/links";
import { checkGitHubStatus, openGitHubUrl } from "../../features/github/api";
import { githubCache } from "../../features/github/cache";
import { registerGitHubLinkHandler } from "../../features/github/links";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { settingsGetAll } from "../../features/settings/api";
import type { TabStatus } from "../../features/github/tabTone";
import { TabStrip } from "../../features/right-panel/TabStrip";
import { createTabRegistry } from "../../features/right-panel/registry";
import { WebPreviewTab } from "../../features/preview/WebPreviewTab";
import { isPreviewableUrl } from "../../features/preview/api";
import { registerWebPreviewLinkHandler } from "../../features/preview/links";
import { TerminalTab } from "../../features/terminal/TerminalTab";
import { closeTerminalSession, getTerminalSession } from "../../features/terminal/sessions";
import { runCommandInSession, sendCommandToSession } from "../../features/terminal/run";
import { registerTerminalRunHandler, registerTerminalSendHandler } from "../../features/terminal/runner";
import { Maximize2, Minimize2 } from "lucide-react";
import { isMacPlatform } from "./keyboard";
import { rightPanelTabIndex, rightPanelTabShortcutLabel } from "../../features/right-panel/layout";
import { githubRightPanelTabId, loadRightPanelTabs, rightPanelReducer, saveRightPanelTabs, type RightPanelTab } from "../../features/right-panel/tabs";

/** @adr ADR-0016.D2 */
/** @adr ADR-0076.D2 @adr ADR-0061.D3 */
export interface RightPanelProps {
  collapsed?: boolean;
  visible?: boolean;
  projectPath?: string;
  workspacePath?: string;
  projectName?: string;
  projectId?: number;
  projectSessionIds?: number[];
  sessionId?: number | null;
  events?: DbEvent[] | null;
  turnRunning?: boolean;
  onReveal?: () => void;
  /** Opens a project file. When set, files open as center-pane tabs instead of right-panel tabs. @adr ADR-0076.D2 */
  onOpenFile?: (path: string, root?: string) => void;
  onUseAsPrompt?: (prompt: string) => void;
  promptDisabled?: boolean;
  onStartSession?: (title: string, promptText: string) => Promise<void>;
  onBranchCheckout?: () => Promise<void> | void;
  onMoveCenterFileToRight?: (tabId: string, root: string, path: string) => boolean;
  onPrMerged?: (pr: { number: number; url?: string; headRefName?: string }) => void;
  /** The panel fills the content area, hiding the chat. @adr ADR-0061.D3 */
  expanded?: boolean;
  onToggleExpanded?: () => void;
}

/** @adr ADR-0068.D1 @adr ADR-0068.D3 @adr ADR-0061.D3 */
export function RightPanel(props: RightPanelProps) {
  if (props.collapsed) return null;
  if (props.projectId !== undefined && props.projectSessionIds === undefined) return <aside aria-label="Loading project tabs" />;
  return <ProjectRightPanel key={String(props.projectId ?? props.projectPath ?? "no-project")} {...props} />;
}
function ProjectRightPanel({ projectPath, workspacePath, projectId, projectSessionIds, sessionId = null, events, turnRunning, visible = true, onReveal, onOpenFile, onUseAsPrompt, promptDisabled = false, onStartSession, onBranchCheckout, onMoveCenterFileToRight, onPrMerged, expanded = false, onToggleExpanded }: RightPanelProps) {
  const key = String(projectId ?? projectPath ?? "no-project");
  const [state, dispatch] = React.useReducer(rightPanelReducer, undefined, () => loadRightPanelTabs(key, projectSessionIds ?? (sessionId === null ? [] : [sessionId])));
  const [statuses, setStatuses] = React.useState<Record<string, TabStatus>>({});
  const setStatus = React.useCallback((id: string, status: TabStatus) => setStatuses((current) => current[id]?.state === status.state && current[id]?.isDraft === status.isDraft && current[id]?.mergeable === status.mergeable ? current : { ...current, [id]: status }), []);
  const mounted = React.useRef(new Set<string>());
  if (state.activeId) mounted.current.add(state.activeId);
  React.useEffect(() => { saveRightPanelTabs(key, state); }, [key, state]);
  // Terminals outlive project switches (the panel remounts); only closing the tab kills them.
  const previousTabs = React.useRef(state.tabs);
  const tabsRef = React.useRef(state.tabs);
  tabsRef.current = state.tabs;
  React.useEffect(() => {
    for (const tab of previousTabs.current) if (tab.type === "terminal" && !state.tabs.some((next) => next.id === tab.id)) closeTerminalSession(tab.id);
    previousTabs.current = state.tabs;
  }, [state.tabs]);
  const reveal = React.useRef(onReveal); reveal.current = onReveal;
  React.useEffect(() => {
    const openTerminal = (cwd?: string) => {
      const existing = tabsRef.current.find((tab) => tab.type === "terminal" && !tab.params.ssh);
      const id = existing ? existing.id : `term:${crypto.randomUUID()}`;
      const targetCwd = cwd ?? projectPath;
      dispatch({ type: "open", tab: { id, type: "terminal", params: { ssh: false } } });
      reveal.current?.();
      return { session: getTerminalSession(id, targetCwd, null), targetCwd };
    };
    const unregisterRun = registerTerminalRunHandler(async (command, cwd) => {
      const { session, targetCwd } = openTerminal(cwd);
      return runCommandInSession(session, command, { cwd: targetCwd });
    });
    const unregisterSend = registerTerminalSendHandler(async (command, cwd) => {
      const { session, targetCwd } = openTerminal(cwd);
      return sendCommandToSession(session, command, { cwd: targetCwd });
    });
    return () => {
      unregisterRun();
      unregisterSend();
    };
  }, [projectPath]);
  const centerOpen = React.useRef(onOpenFile); centerOpen.current = onOpenFile;
  const openFile = React.useCallback((path: string, pin = false, root?: string) => {
    if (centerOpen.current) { centerOpen.current(path, root); return; }
    dispatch({ type: "open", tab: { id: `file:${path}`, type: "file", params: { path }, preview: !pin } });
    reveal.current?.();
  }, []);
  React.useEffect(() => registerFileLinkHandler((input) => {
    if (!projectPath && !workspacePath) return false;
    let path: string;
    try { path = decodeURIComponent(input.split(/[?#]/)[0]); } catch { return false; }
    if (/^file:\/\/localhost\//i.test(path)) path = path.slice("file://localhost".length);
    else if (/^file:\/\//i.test(path)) path = path.slice("file://".length);
    path = path.replace(/:\d+(?::\d+)?$/, "");
    const roots = [workspacePath, projectPath]
      .filter((value): value is string => Boolean(value))
      .map((value) => value.replace(/\/$/, ""))
      .filter((value, index, list) => list.indexOf(value) === index)
      .sort((a, b) => b.length - a.length);
    let matchedRoot: string | undefined;
    for (const root of roots) {
      if (path.startsWith(`${root}/`)) {
        path = path.slice(root.length + 1);
        matchedRoot = root;
        break;
      }
    }
    const normalized = path.replace(/^\.\//, "");
    if (!normalized || normalized.startsWith("/") || normalized.split("/").includes("..")) return false;
    const searchRoot = matchedRoot ?? projectPath ?? workspacePath!;
    if (!normalized.includes("/")) {
      void searchFiles(searchRoot, normalized, 20)
        .then((matches) => {
          const list = Array.isArray(matches) ? matches : [];
          if (list.includes(normalized)) { openFile(normalized, false, matchedRoot); return; }
          const exactName = list.filter((candidate) => candidate.split("/").pop() === normalized);
          openFile(exactName.length === 1 ? exactName[0] : normalized, false, matchedRoot);
        })
        .catch(() => { openFile(normalized, false, matchedRoot); });
      return true;
    }
    openFile(normalized, false, matchedRoot); return true;
  }), [projectPath, workspacePath, openFile]);
  const [browserFallback, setBrowserFallback] = React.useState<{ url: string; label: string; error: string } | null>(null);
  const pendingLinkFallbacks = React.useRef(new Map<string, { url: string; label: string }>());
  React.useEffect(() => {
    if (!projectPath) return;
    return registerGitHubLinkHandler(async (link) => {
      const url = `https://github.com/${link.owner}/${link.repo}/${link.kind === "pr" ? "pull" : "issues"}/${link.number}`;
      const tabId = githubRightPanelTabId(link.kind, link.number, url);
      if (!githubCache.get([projectPath, link.kind, url])) {
        pendingLinkFallbacks.current.set(tabId, { url, label: `${link.owner}/${link.repo}#${link.number}` });
      }
      dispatch({ type: "open", tab: { id: tabId, type: link.kind, params: { number: link.number, url } } });
      reveal.current?.();
      return true;
    });
  }, [projectPath]);
  React.useEffect(() => registerJiraLinkHandler(async (href) => {
    const status = await atlassianGetStatus().catch(() => null);
    if (!status?.configured || !status.site_url) return false;
    const link = parseJiraIssueUrl(href, status.site_url);
    if (!link) return false;
    dispatch({ type: "open", tab: { id: `jira:${link.key}`, type: "jira-issue", params: { key: link.key } } });
    reveal.current?.();
    return true;
  }), []);
  React.useEffect(() => registerWebPreviewLinkHandler((url) => {
    if (!isPreviewableUrl(url)) return false;
    dispatch({ type: "open", tab: { id: `preview:${url}`, type: "preview", params: { url } } });
    reveal.current?.();
    return true;
  }), []);
  const [gitInitialView, setGitInitialView] = React.useState<"changes" | "tree">("changes");
  React.useEffect(() => {
    const onOpenGit = (event: Event) => {
      const detail = (event as CustomEvent<{ view?: "changes" | "tree" }>).detail;
      if (detail?.view) setGitInitialView(detail.view);
      dispatch({ type: "open", tab: { id: "git", type: "git", params: {} } });
      reveal.current?.();
    };
    window.addEventListener("bentobox-open-git", onOpenGit);
    return () => window.removeEventListener("bentobox-open-git", onOpenGit);
  }, []);
  React.useEffect(() => {
    const onCloseTab = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (id) dispatch({ type: "close", id });
    };
    window.addEventListener("bentobox-close-right-tab", onCloseTab);
    return () => window.removeEventListener("bentobox-close-right-tab", onCloseTab);
  }, []);
  const mac = isMacPlatform();
  const latestTabs = React.useRef(state.tabs);
  latestTabs.current = state.tabs;
  React.useEffect(() => {
    if (!visible) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const index = rightPanelTabIndex(event, mac, latestTabs.current.length);
      if (index === null) return;
      event.preventDefault();
      dispatch({ type: "activate", id: latestTabs.current[index].id });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, mac]);
  const registry = createTabRegistry((tab: RightPanelTab) => {
    const active = visible && state.activeId === tab.id;
    if (tab.type === "github-list") return <GitHubListTab projectPath={projectPath} active={active} activeItemId={state.activeId} checkStatus={checkGitHubStatus} getSettings={settingsGetAll} onOpenItem={(kind, number, background) => dispatch({ type: "open", tab: { id: `${kind}:${number}`, type: kind, params: { number } }, background })} />;
    if (tab.type === "jira-list") return <JiraListTab active={active} onOpenIssue={(key, background) => dispatch({ type: "open", tab: { id: `jira:${key}`, type: "jira-issue", params: { key } }, background })} />;
    if (tab.type === "jira-issue") return <JiraIssueTab issueKey={tab.params.key} onUseAsPrompt={onUseAsPrompt} promptDisabled={promptDisabled} onStartSession={onStartSession} />;
    if (tab.type === "git") return <GitPanel projectPath={projectPath} active={active} initialView={gitInitialView} onBranchChanged={onBranchCheckout} />;
    if (tab.type === "issue" || tab.type === "pr") return <GitHubItemTab projectPath={projectPath} active={active} tab={tab.type} selectedNumber={tab.params.number} selectedUrl={tab.params.url} onStatus={(status) => { pendingLinkFallbacks.current.delete(tab.id); setStatus(tab.id, status); }} onLoadError={(error) => { const fallback = pendingLinkFallbacks.current.get(tab.id); if (!fallback) return; pendingLinkFallbacks.current.delete(tab.id); dispatch({ type: "close", id: tab.id }); setBrowserFallback({ ...fallback, error }); }} onUseAsPrompt={onUseAsPrompt} promptDisabled={promptDisabled} onStartSession={onStartSession} onBranchCheckout={onBranchCheckout} onPrMerged={onPrMerged} />;
    if (tab.type === "terminal") return <TerminalTab id={tab.id} projectPath={projectPath} ssh={tab.params.ssh} active={active} />;
    if (tab.type === "preview") return <WebPreviewTab id={tab.id} url={tab.params.url} active={active} onUrlChange={(url) => dispatch({ type: "set-preview-url", id: tab.id, url })} />;
    return <FilesPanel projectPath={projectPath} sessionId={sessionId} events={events} turnRunning={turnRunning} active={active} filePath={tab.type === "file" ? tab.params.path : undefined} onOpenFile={openFile} onCloseFile={tab.type === "file" ? () => dispatch({ type: "close", id: tab.id }) : undefined} onUseAsPrompt={onUseAsPrompt} promptDisabled={promptDisabled} />;
  });
  return <aside onKeyDown={(event) => {
    if (!event.defaultPrevented && event.metaKey && event.key.toLowerCase() === "w" && state.activeId) { event.preventDefault(); dispatch({ type: "close", id: state.activeId }); }
    if (!event.defaultPrevented && event.metaKey && event.key.toLowerCase() === "r") { const button = event.currentTarget.querySelector<HTMLButtonElement>('[role="tabpanel"]:not([hidden]) button[aria-label="Refresh GitHub"], [role="tabpanel"]:not([hidden]) button[aria-label="Refresh preview"]'); if (button) { event.preventDefault(); button.click(); } }
  }} className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden border-l">
    <TabStrip shortcutLabel={(index) => rightPanelTabShortcutLabel(index, mac)} actions={onToggleExpanded && <button type="button" aria-label={expanded ? "Restore panel width" : "Expand panel to full width"} aria-pressed={expanded} title={expanded ? "Restore panel width" : "Expand panel to full width"} className="grid size-6 shrink-0 place-items-center rounded hover:bg-accent" onClick={onToggleExpanded}>{expanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}</button>} statuses={statuses} state={state} dispatch={dispatch} registry={registry} onDropFromCenter={({ tabId, root, path }, toIndex) => {
      if (projectPath && root !== projectPath) return;
      if (onMoveCenterFileToRight && !onMoveCenterFileToRight(tabId, root, path)) return;
      const id = `file:${path}`;
      const existingIndex = state.tabs.findIndex((t) => t.id === id);
      dispatch({ type: "open", tab: { id, type: "file", params: { path }, preview: false } });
      if (toIndex !== undefined) {
        const from = existingIndex >= 0 ? existingIndex : state.tabs.length;
        if (from !== toIndex) dispatch({ type: "move", from, to: toIndex });
      }
      reveal.current?.();
    }} openType={(type) => {
      if (type === "files") dispatch({ type: "open", tab: { id: "files", type: "files", params: {} } });
      else if (type === "git") dispatch({ type: "open", tab: { id: "git", type: "git", params: {} } });
      else if (type === "terminal" || type === "ssh") dispatch({ type: "open", tab: { id: `term:${crypto.randomUUID()}`, type: "terminal", params: { ssh: type === "ssh" } } });
      else if (type === "github-list") dispatch({ type: "open", tab: { id: "list", type: "github-list", params: {} } });
      else if (type === "jira-list") dispatch({ type: "open", tab: { id: "jira-list", type: "jira-list", params: {} } });
      else if (type === "jira-issue") { const key = window.prompt("Jira issue key (e.g. BENTO-142)")?.trim().toUpperCase(); if (key) dispatch({ type: "open", tab: { id: `jira:${key}`, type: "jira-issue", params: { key } } }); }
      else if (type === "file") { const path = window.prompt("Project-relative file path"); if (path && !path.startsWith("/") && !path.split("/").includes("..")) openFile(path, true); }
      else if (type === "preview") dispatch({ type: "open", tab: { id: `preview:${crypto.randomUUID()}`, type: "preview", params: { url: "" } } });
      else { const input = window.prompt(type === "pr" ? "Pull request number" : "Issue number"); const number = Number(input); if (input && Number.isInteger(number) && number > 0) dispatch({ type: "open", tab: { id: `${type}:${number}`, type, params: { number } } }); }
    }} />
    {state.tabs.map((tab) => mounted.current.has(tab.id) ? <div key={tab.id} role="tabpanel" hidden={state.activeId !== tab.id} className={state.activeId === tab.id ? "flex min-h-0 min-w-0 flex-1 flex-col" : undefined}>{registry[tab.type].render(tab)}</div> : null)}
    <AlertDialog open={browserFallback !== null} onOpenChange={(open) => { if (!open) setBrowserFallback(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Open {browserFallback?.label} in browser?</AlertDialogTitle>
          <AlertDialogDescription>
            Could not load this GitHub link in BentoBox{browserFallback?.error ? `: ${browserFallback.error}` : "."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button onClick={() => { const url = browserFallback?.url; setBrowserFallback(null); if (url) void openGitHubUrl(url); }}>Open in Browser</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </aside>;
}
