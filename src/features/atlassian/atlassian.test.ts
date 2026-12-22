import { describe, expect, it } from "bun:test";
import { parseAtlassianError } from "./api";
import { buildJiraIssuePrompt } from "./prompt";

describe("Atlassian helpers", () => {
  it("[ADR-0095.D4] [ATL-31] parses structured 401 and 429 error payloads", () => {
    const auth = parseAtlassianError(
      JSON.stringify({
        kind: "auth",
        status: 401,
        message: "Token rejected",
        endpoint: "GET /rest/api/3/myself",
      }),
    );
    expect(auth.kind).toBe("auth");
    expect(auth.status).toBe(401);
    expect(auth.endpoint).toBe("GET /rest/api/3/myself");

    const rate = parseAtlassianError(
      JSON.stringify({
        kind: "rate_limited",
        status: 429,
        message: "Rate limited",
        endpoint: "POST /rest/api/3/search/jql",
        retry_after_secs: 30,
      }),
    );
    expect(rate.kind).toBe("rate_limited");
    expect(rate.retry_after_secs).toBe(30);

    const fallback = parseAtlassianError(new Error("boom"));
    expect(fallback.kind).toBe("http");
    expect(fallback.message).toBe("boom");
  });

  it("[ADR-0095.D3] [ATL-22] builds formatted issue prompts with optional comments", () => {
    const issue = {
      key: "BENTO-142",
      summary: "Store Atlassian API token in OS keychain",
      status: "In Progress",
      status_category: "indeterminate",
      issue_type: "Story",
      priority: "High",
      reporter: "mei",
      assignee: "juni",
      project_key: "BENTO",
      labels: ["security", "integration"],
      description_markdown: "Save token safely.",
      adf_simplified: false,
      comments: [{ id: "1", author: "juni", body: "Single-site MVP", created: "2026-12-22T00:00:00Z" }],
      created: "2026-12-22T00:00:00Z",
      updated: "2026-12-22T00:00:00Z",
      url: "https://acme.atlassian.net/browse/BENTO-142",
    };

    const withComments = buildJiraIssuePrompt(issue, true);
    expect(withComments).toContain("BENTO-142");
    expect(withComments).toContain("Labels: security, integration");
    expect(withComments).toContain("Single-site MVP");

    const withoutComments = buildJiraIssuePrompt(issue, false);
    expect(withoutComments).not.toContain("Recent comments:");
  });
});
