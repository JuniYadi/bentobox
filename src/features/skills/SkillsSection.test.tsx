import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";

GlobalRegistrator.register();
let createRoot: typeof CreateRoot;
let SkillsSection: typeof import("./SkillsSection").SkillsSection;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ SkillsSection } = await import("./SkillsSection"));
});

afterAll(() => GlobalRegistrator.unregister());

describe("[ADR-0085.D5] SkillsSection", () => {
  test("renders skills and project override badge", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <SkillsSection
          projectPath="/tmp/repo"
          listSkills={async () => [
            {
              name: "tdd",
              description: "Project TDD workflow",
              scope: "project",
              folder_name: "tdd",
              overrides_user: true,
              files: ["checklist.md"],
            },
          ]}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).toContain("tdd");
    expect(container.textContent).toContain("overrides user");
    expect(container.textContent).toContain("checklist.md");
    act(() => root.unmount());
    container.remove();
  });
});
