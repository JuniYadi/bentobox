import { expect, test } from "bun:test";
import { parseInlineRoute } from "./parser";

const parse = (text: string) => parseInlineRoute(text, ["codex", "claude"], ["cheaper"]);

test("[ADR-0012.D1] parses harness routes and removes their token", () => {
  expect(parse("Please @codex/gpt-6.1 solve it")).toEqual({ routes: [{ kind: "harness", harness: "codex", model: "gpt-6.1", effort: null }], promptText: "Please  solve it" });
  expect(parse("@codex/vendor/model:high go").routes).toEqual([{ kind: "harness", harness: "codex", model: "vendor/model", effort: "high" }]);
});

test("[ADR-0012.D2] accepts advertised effort tokens and rejects malformed variants", () => {
  for (const effort of ["low", "medium", "high", "xhigh", "minimal", "HIGH"]) {
    expect(parse(`@codex/model:${effort} work`).routes).toEqual([{ kind: "harness", harness: "codex", model: "model", effort }]);
  }
  expect(parse("@codex/model:low:high work")).toEqual({ routes: [], promptText: "@codex/model:low:high work" });
});

test("[ADR-0012.D1] does not count plain mentions as routes", () => {
  expect(parse("@file @codex/model work @src/App.tsx")).toEqual({ routes: [{ kind: "harness", harness: "codex", model: "model", effort: null }], promptText: "@file  work @src/App.tsx" });
});

test("[ADR-0012.D1] parses known team names", () => {
  expect(parse("@team:cheaper do it")).toEqual({ routes: [{ kind: "team", name: "cheaper" }], promptText: " do it" });
});

test("[ADR-0012.D1] leaves unknown mentions alone", () => {
  for (const text of ["@unknown/model hi", "@src/App.tsx", "@file", "@team:unknown"]) {
    expect(parse(text)).toEqual({ routes: [], promptText: text });
  }
});

test("[ADR-0012.D4] parses two harness routes and removes both tokens", () => {
  expect(parse("@codex/gpt-6.1-terra  @claude/sonnet kalian berdua ada saran?")).toEqual({
    routes: [
      { kind: "harness", harness: "codex", model: "gpt-6.1-terra", effort: null },
      { kind: "harness", harness: "claude", model: "sonnet", effort: null },
    ],
    promptText: "   kalian berdua ada saran?",
  });
});

test("[ADR-0012.D4] mixes harness and team routes in order of appearance", () => {
  expect(parse("@team:cheaper and @codex/model:high task")).toEqual({
    routes: [{ kind: "team", name: "cheaper" }, { kind: "harness", harness: "codex", model: "model", effort: "high" }],
    promptText: " and  task",
  });
});

test("[ADR-0012.D4] collapses identical routes and removes every token", () => {
  expect(parse("@codex/model @team:cheaper @codex/model @team:cheaper go")).toEqual({
    routes: [{ kind: "harness", harness: "codex", model: "model", effort: null }, { kind: "team", name: "cheaper" }],
    promptText: "    go",
  });
  expect(parse("@codex/model:high @codex/model go").routes).toHaveLength(2);
});

test("[ADR-0012.D4] parses three or more routes without a cap", () => {
  const parsed = parse("@codex/a @claude/b @team:cheaper @codex/c:low review");
  expect(parsed.routes).toEqual([
    { kind: "harness", harness: "codex", model: "a", effort: null },
    { kind: "harness", harness: "claude", model: "b", effort: null },
    { kind: "team", name: "cheaper" },
    { kind: "harness", harness: "codex", model: "c", effort: "low" },
  ]);
  expect(parsed.promptText).toBe("    review");
  expect(parsed.error).toBeUndefined();
});

test("[ADR-0012.D4] ignores routes in fenced code and keeps unknown mentions and punctuation", () => {
  const fence = "```\n@claude/x\n```";
  expect(parse(`@codex/a, @file\n${fence}\n(@claude/b). go`)).toEqual({
    routes: [{ kind: "harness", harness: "codex", model: "a", effort: null }, { kind: "harness", harness: "claude", model: "b", effort: null }],
    promptText: `, @file\n${fence}\n(). go`,
  });
});

test("[ADR-0012.D1] preserves multiline prompt formatting and fenced code", () => {
  const body = "fix this:\n\n```ts\n    const value = 1;\n\n    run(value);\n```";
  expect(parse(`@team:cheaper ${body}`)).toEqual({ routes: [{ kind: "team", name: "cheaper" }], promptText: ` ${body}` });
});

test("[ADR-0012.D1] retains punctuation after a route", () => {
  for (const [token, punctuation, effort] of [["@codex/gpt-6.1:high.", ".", "high"], ["@codex/gpt-6.1:high,", ",", "high"], ["@codex/gpt-6.1,", ",", null], ["@codex/gpt-6.1:", ":", null]] as const) {
    expect(parse(`${token} work`)).toEqual({ routes: [{ kind: "harness", harness: "codex", model: "gpt-6.1", effort }], promptText: `${punctuation} work` });
  }
  expect(parse("Use (@codex/gpt-6.1) now")).toEqual({ routes: [{ kind: "harness", harness: "codex", model: "gpt-6.1", effort: null }], promptText: "Use () now" });
});

test("[ADR-0012.D1] leaves routes inside fenced blocks unchanged", () => {
  const text = "Example:\n```text\n@codex/gpt-6.1:high\n```\nThen continue.";
  expect(parse(text)).toEqual({ routes: [], promptText: text });
  expect(parse(`${text}\n@team:cheaper fix`)).toEqual({ routes: [{ kind: "team", name: "cheaper" }], promptText: `${text}\n fix` });
});

test("[ADR-0012.D1] requires exact team names and leaves omitted effort null", () => {
  expect(parseInlineRoute("@team:Default work", ["codex"], ["default-orchestrator"])).toEqual({ routes: [], promptText: "@team:Default work" });
  expect(parse("@codex/gpt-6.1 work").routes).toEqual([{ kind: "harness", harness: "codex", model: "gpt-6.1", effort: null }]);
});

test("[ADR-0020.D1] removes only the route token and preserves all other text", () => {
  const routes = [{ kind: "team" as const, name: "cheaper" }];
  for (const [input, expected] of [["  @team:cheaper\n  hello \n", "  \n  hello \n"], ["  hello\t@team:cheaper  ", "  hello\t  "], ["@team:cheaper", ""]]) {
    expect(parse(input)).toEqual({ routes, promptText: expected });
  }
});
