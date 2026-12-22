import { CircleDot, File, FolderTree, GitBranch, GitCommitHorizontal, GitPullRequest, Globe, ListTodo, SquareTerminal, Ticket } from "lucide-react";
import type { TabType } from "./TabStrip";
import type { RightPanelTab } from "./tabs";

/** @adr ADR-0068.D1 */
export function createTabRegistry(render: (tab: RightPanelTab) => React.ReactNode): Record<RightPanelTab["type"], TabType> {
  return {
    "github-list": { type: "github-list", icon: <GitBranch className="size-3" />, title: () => "GitHub", render, singleton: true },
    "jira-list": { type: "jira-list", icon: <ListTodo className="size-3" />, title: () => "Jira", render, singleton: true },
    "jira-issue": { type: "jira-issue", icon: <Ticket className="size-3" />, title: (tab) => tab.type === "jira-issue" ? tab.params.key : "Jira issue", render },
    issue: { type: "issue", icon: <CircleDot className="size-3" />, title: (tab) => tab.type === "issue" ? `#${tab.params.number}` : "Issue", render },
    pr: { type: "pr", icon: <GitPullRequest className="size-3" />, title: (tab) => tab.type === "pr" ? `PR #${tab.params.number}` : "Pull request", render },
    files: { type: "files", icon: <FolderTree className="size-3" />, title: () => "Files", render, singleton: true },
    git: { type: "git", icon: <GitCommitHorizontal className="size-3" />, title: () => "Git", render, singleton: true },
    terminal: { type: "terminal", icon: <SquareTerminal className="size-3" />, title: (tab) => tab.type === "terminal" && tab.params.ssh ? "SSH" : "Terminal", render },
    file: { type: "file", icon: <File className="size-3" />, title: (tab) => tab.type === "file" ? tab.params.path.split("/").pop() ?? tab.params.path : "File", render },
    preview: { type: "preview", icon: <Globe className="size-3" />, title: (tab) => {
      if (tab.type !== "preview" || !tab.params.url) return "Browser";
      try { return new URL(tab.params.url).host || tab.params.url; } catch { return tab.params.url; }
    }, render },
  };
}
