import type { GhItemDetail } from "./api";

/** @adr ADR-0036.D3 */
export function buildAgentPrompt(kind: "issue" | "pr", item: { number: number; title: string; url?: string }, detail?: GhItemDetail | null): string {
  const parts: string[] = [];
  const itemType = kind === "pr" ? "Pull Request" : "Issue";
  parts.push(`# Target: GitHub ${itemType} #${item.number}`);
  parts.push(`**Title:** ${item.title}`);
  if (item.url) parts.push(`**URL:** ${item.url}`);
  
  if (detail?.body && detail.body.trim().length > 0) {
    parts.push(`\n## Description\n${detail.body.trim()}`);
  } else {
    parts.push(`\n## Description\nResolve or address ${itemType.toLowerCase()} #${item.number}: ${item.title}.`);
  }

  if (detail?.labels && detail.labels.length > 0) {
    const labelNames = detail.labels.map((l) => l.name).join(", ");
    parts.push(`\n**Labels:** ${labelNames}`);
  }

  if (detail?.files && detail.files.length > 0) {
    parts.push(`\n## Relevant Files`);
    for (const file of detail.files) {
      const stats = file.additions !== undefined && file.deletions !== undefined ? ` (+${file.additions} -${file.deletions})` : "";
      parts.push(`- ${file.path}${stats}`);
    }
  }

  return parts.join("\n");
}
