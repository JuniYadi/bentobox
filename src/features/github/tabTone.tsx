import { CircleDot, CircleX, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from "lucide-react";

/** @adr ADR-0027.D4 */
export interface TabStatus { state: string; isDraft?: boolean; mergeable?: string }
export type TabTone = "success" | "warning" | "danger" | "muted" | "merged" | "neutral";

/** @adr ADR-0027.D4 @adr ADR-0072.D4 Tab tint follows GitHub state (ADR-0027.D4 / TREE-14): open green, draft gray, merged purple, closed red, conflict amber. */
export function tabTone(status?: TabStatus): TabTone {
  if (!status?.state) return "neutral";
  const state = status.state.toLowerCase();
  if (state === "merged") return "merged";
  if (state === "closed") return "danger";
  if (status.isDraft) return "muted";
  if (status.mergeable === "CONFLICTING") return "warning";
  return state === "open" ? "success" : "neutral";
}

/** @adr ADR-0027.D4 */
export const toneClass: Record<TabTone, { active: string; idle: string; icon: string }> = {
  success: { active: "bg-success/25 border-success/60 text-foreground", idle: "bg-success/15 hover:bg-success/20 border-transparent text-foreground", icon: "text-success" },
  warning: { active: "bg-warning/25 border-warning/60 text-foreground", idle: "bg-warning/15 hover:bg-warning/20 border-transparent text-foreground", icon: "text-warning" },
  danger: { active: "bg-danger/25 border-danger/60 text-foreground", idle: "bg-danger/15 hover:bg-danger/20 border-transparent text-foreground", icon: "text-danger" },
  muted: { active: "bg-muted border-border text-foreground", idle: "bg-muted hover:bg-muted/80 border-transparent text-muted-foreground", icon: "text-muted-foreground" },
  merged: { active: "bg-merged/25 border-merged/60 text-foreground", idle: "bg-merged/15 hover:bg-merged/20 border-transparent text-foreground", icon: "text-merged" },
  neutral: { active: "bg-muted border-border text-foreground", idle: "hover:bg-accent border-transparent text-muted-foreground", icon: "text-muted-foreground" },
};

/** @adr ADR-0027.D4 */
export function TabStatusIcon({ kind, status }: { kind: "issue" | "pr"; status?: TabStatus }) {
  const state = status?.state.toLowerCase();
  const className = `size-3 shrink-0 ${toneClass[tabTone(status)].icon}`;
  if (kind === "issue") return state === "closed" ? <CircleX className={className} aria-hidden /> : <CircleDot className={className} aria-hidden />;
  if (state === "merged") return <GitMerge className={className} aria-hidden />;
  if (state === "closed") return <GitPullRequestClosed className={className} aria-hidden />;
  return status?.isDraft ? <GitPullRequestDraft className={className} aria-hidden /> : <GitPullRequest className={className} aria-hidden />;
}
