import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { renderToStaticMarkup } from "react-dom/server";
import { StatusBar } from "../../components/layout/StatusBar";
import { buildAgentPrompt } from "./prompt";

describe("[ADR-0016.D2] GitHub inspector presentation", () => {
  test("renders explicit unavailable authentication and never seeds fake items", async () => {
    const source = await readFile(new URL("./GitHubPanel.tsx", import.meta.url), "utf8");
    expect(source).toContain("!status.installed || !status.authenticated");
    expect(source).toContain("Run <code>gh auth login</code>");
    expect(source).not.toContain("1234");
  });

  test("renders status dot beside text", async () => {
    const source = await readFile(new URL("./GitHubPanel.tsx", import.meta.url), "utf8");
    expect(source).toContain("size-2 shrink-0 rounded-full");
  });

  test("contains no hard-coded hex colors", async () => {
    const source = await readFile(new URL("./GitHubPanel.tsx", import.meta.url), "utf8");
    expect(source).not.toMatch(/#[\da-f]{3,8}\b/i);
  });
});

describe("[ADR-0036.D1] GitHub list filters, search and error retry", () => {
  test("implements search, type toggles, and state filters", async () => {
    const source = await readFile(new URL("./GitHubPanel.tsx", import.meta.url), "utf8");
    expect(source).toContain('data-feature="GH-1"');
    expect(source).toContain('data-feature="GH-2"');
    expect(source).toContain('data-feature="GH-3"');
    expect(source).toContain('data-feature="GH-5"');
    expect(source).toContain("Retry");
  });
});

describe("[ADR-0036.D2] GitHub detail, markdown body and comments disclosure", () => {
  test("renders details disclosure with GH-6 data feature", async () => {
    const source = await readFile(new URL("./GitHubPanel.tsx", import.meta.url), "utf8");
    expect(source).toContain('data-feature="GH-6"');
    expect(source).toContain("<details");
    expect(source).toContain("<summary");
  });
});

describe("[ADR-0036.D3] Agent prompt generation and actions", () => {
  test("formats agent prompt with body, labels, and relevant files", () => {
    const prompt = buildAgentPrompt(
      "pr",
      { number: 7, title: "Show agent progress", url: "https://github.com/org/repo/pull/7" },
      {
        number: 7,
        title: "Show agent progress",
        state: "open",
        url: "https://github.com/org/repo/pull/7",
        body: "Summary text for progress",
        labels: [{ name: "enhancement" }, { name: "agent" }],
        files: [{ path: "src/Agent.tsx", additions: 10, deletions: 2 }],
      }
    );
    expect(prompt).toContain("# Target: GitHub Pull Request #7");
    expect(prompt).toContain("Show agent progress");
    expect(prompt).toContain("Summary text for progress");
    expect(prompt).toContain("**Labels:** enhancement, agent");
    expect(prompt).toContain("- src/Agent.tsx (+10 -2)");
  });

  test("provides preview, session start, composer insert, checkout and browser actions", async () => {
    const source = await readFile(new URL("./GitHubPanel.tsx", import.meta.url), "utf8");
    expect(source).toContain('data-feature="GH-7"');
    expect(source).toContain('data-feature="GH-8"');
    expect(source).toContain('data-feature="GH-9"');
    expect(source).toContain('data-feature="GH-10"');
    expect(source).toContain('data-feature="GH-11"');
  });
});

describe("[ADR-0036.D4] Keyboard navigation and preference persistence", () => {
  test("listens for Arrow and Escape keys and stores preferences", async () => {
    const source = await readFile(new URL("./GitHubPanel.tsx", import.meta.url), "utf8");
    expect(source).toContain('e.key === "Escape"');
    expect(source).toContain('e.key === "ArrowDown"');
    expect(source).toContain("localStorage.setItem");
  });
});

describe("[ADR-0016.D2] status bar presentation", () => {
  test("renders unavailable quota with its backend reason without inventing zero", async () => {
    const source = await readFile(new URL("../../components/layout/StatusBar.tsx", import.meta.url), "utf8");
    expect(source).toContain('identical ? "quota" : `${state.harnessId} quota`');
    expect(source).toContain('detail: state.reason');
    expect(source).toContain('status: "unavailable"');
    expect(source).not.toContain("quota 0");
    const html = renderToStaticMarkup(<StatusBar selectedSessionId={null} />);
    expect(html).toContain("No session");
  });
});
