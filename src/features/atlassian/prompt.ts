import type { JiraIssueDetail } from "./api";

/** @adr ADR-0095.D3 */
export function buildJiraIssuePrompt(issue: JiraIssueDetail, includeComments = true): string {
  const lines: string[] = [
    `Jira issue ${issue.key}: ${issue.summary}`,
    `Status: ${issue.status} | Type: ${issue.issue_type}${issue.priority ? ` | Priority: ${issue.priority}` : ""}`,
  ];
  if (issue.labels.length > 0) {
    lines.push(`Labels: ${issue.labels.join(", ")}`);
  }
  if (issue.description_markdown.trim()) {
    lines.push("", issue.description_markdown.trim());
  }
  if (includeComments && issue.comments.length > 0) {
    lines.push("", "Recent comments:");
    for (const comment of issue.comments.slice(-5)) {
      lines.push(`- ${comment.author}: ${comment.body.trim()}`);
    }
  }
  return lines.join("\n");
}
