import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { Root } from "react-dom/client";
import { splitDiffHunks } from "./api";

GlobalRegistrator.register();
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const invokeMock = mock(async (..._args: unknown[]): Promise<unknown> => null);

mock.module("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

const { createRoot } = await import("react-dom/client");
const { GitPanel } = await import("./GitPanel");

const sampleStatus = {
  branch: "feat/git-ui",
  oid: "abc123",
  upstream: "origin/feat/git-ui",
  ahead: 2,
  behind: 1,
  inProgress: null,
  canUndoCommit: true,
  lastCommitSubject: "chore: init",
  staged: [{ path: "src/staged.ts", origPath: null, status: "modified", staged: true }],
  unstaged: [{ path: "src/unstaged.ts", origPath: null, status: "modified", staged: false }],
  untracked: [{ path: "notes.tmp", origPath: null, status: "untracked", staged: false }],
  conflicted: [],
};

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 15));
  });
}

describe("splitDiffHunks", () => {
  test("splits multi-hunk unified diff into apply-ready patches", () => {
    const diff = [
      "diff --git a/foo.ts b/foo.ts",
      "--- a/foo.ts",
      "+++ b/foo.ts",
      "@@ -1,2 +1,2 @@",
      "-a",
      "+b",
      "@@ -10,2 +10,2 @@",
      "-c",
      "+d",
    ].join("\n");
    const hunks = splitDiffHunks(diff);
    expect(hunks).toHaveLength(2);
    expect(hunks[0].patch).toContain("--- a/foo.ts");
    expect(hunks[0].patch).toContain("@@ -1,2 +1,2 @@");
    expect(hunks[1].patch).toContain("@@ -10,2 +10,2 @@");
  });
});

describe("[ADR-0078.D1] [ADR-0078.D2] [ADR-0078.D3] [ADR-0078.D4] GitPanel", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: unknown) => {
      if (cmd === "git_status_command") return sampleStatus;
      if (cmd === "git_log_graph_command") {
        return [
          {
            graph: "",
            hash: "1111111",
            shortHash: "1111111",
            parents: [],
            subject: "feat: add git panel",
            author: "juniyadi",
            relativeTime: "2m ago",
            refs: ["HEAD -> feat/git-ui"],
            worktrees: ["task-14"],
          },
        ];
      }
      if (cmd === "git_commit_detail_command") {
        return {
          hash: "1111111",
          shortHash: "1111111",
          subject: "feat: add git panel",
          body: "",
          author: "juniyadi",
          relativeTime: "2m ago",
          files: [{ status: "M", path: "src/features/git/GitPanel.tsx" }],
        };
      }
      return null;
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  test("renders staged, unstaged, untracked changes and supports manual stage + commit", async () => {
    await act(async () => {
      root.render(<GitPanel projectPath="/repo" active />);
    });
    await flush();

    expect(container.textContent).toContain("src/staged.ts");
    expect(container.textContent).toContain("src/unstaged.ts");
    expect(container.textContent).toContain("notes.tmp");

    const stageBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Stage src/unstaged.ts"]');
    expect(stageBtn).toBeTruthy();
    await act(async () => {
      stageBtn!.click();
    });
    await flush();
    expect(invokeMock).toHaveBeenCalledWith("git_stage_file_command", {
      repoPath: "/repo",
      filePath: "src/unstaged.ts",
    });

    const summaryInput = container.querySelector<HTMLInputElement>('input[placeholder="Commit summary (required)"]');
    expect(summaryInput).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(summaryInput, "feat(git): manual commit");
      summaryInput!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flush();

    const commitBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Commit (1)"),
    );
    expect(commitBtn).toBeTruthy();
    await act(async () => {
      commitBtn!.click();
    });
    await flush();

    expect(invokeMock).toHaveBeenCalledWith("git_commit_command", {
      repoPath: "/repo",
      summary: "feat(git): manual commit",
      description: "",
      amend: false,
      noVerify: false,
      signoff: false,
    });
  });

  test("requires confirmation before discarding a file", async () => {
    await act(async () => {
      root.render(<GitPanel projectPath="/repo" active />);
    });
    await flush();

    const discardBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Discard src/unstaged.ts"]');
    expect(discardBtn).toBeTruthy();
    await act(async () => {
      discardBtn!.click();
    });
    await flush();

    expect(document.body.textContent).toContain("Discard changes to src/unstaged.ts?");
    const confirmBtn = Array.from(document.body.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Discard",
    );
    expect(confirmBtn).toBeTruthy();
    await act(async () => {
      confirmBtn!.click();
    });
    await flush();

    expect(invokeMock).toHaveBeenCalledWith("git_discard_file_command", {
      repoPath: "/repo",
      filePath: "src/unstaged.ts",
      untracked: false,
    });
  });

  test("switches to Tree view and inspects commit details", async () => {
    await act(async () => {
      root.render(<GitPanel projectPath="/repo" active />);
    });
    await flush();

    const treeBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Tree",
    );
    expect(treeBtn).toBeTruthy();
    await act(async () => {
      treeBtn!.click();
    });
    await flush();

    expect(container.textContent).toContain("feat: add git panel");
    expect(container.textContent).toContain("wt:task-14");

    const commitRow = Array.from(container.querySelectorAll("span")).find(
      (el) => el.textContent?.trim() === "feat: add git panel",
    );
    expect(commitRow).toBeTruthy();
    await act(async () => {
      commitRow!.click();
    });
    await flush();

    expect(container.textContent).toContain("src/features/git/GitPanel.tsx");
  });
});
