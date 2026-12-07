import { describe, expect, test } from "bun:test";
import { GitHubCache, githubItemKey, githubListKey } from "./cache";

describe("[ADR-0068.D4] GitHub cache", () => {
  test("uses fresh data, forces a refresh, and preserves identical values", async () => {
    const cache = new GitHubCache();
    const key = githubItemKey("/repo", "issue", 1);
    let calls = 0;
    const fetch = async () => { calls++; return { title: "Issue" }; };
    const first = await cache.refetch(key, fetch);
    expect((await cache.refetch(key, fetch)).value).toBe(first.value);
    expect(calls).toBe(1);
    expect((await cache.refetch(key, fetch, { force: true })).value).toBe(first.value);
    expect(calls).toBe(2);
  });
  test("invalidates only a matching prefix and retains data on failure", async () => {
    const cache = new GitHubCache();
    const key = githubListKey("/repo", "pr", "open", false, "");
    cache.set(key, [1]);
    cache.set(githubListKey("/other", "pr", "open", false, ""), [2]);
    cache.invalidate(["/repo", "list"]);
    expect(cache.get(key)?.invalidated).toBe(true);
    expect(cache.get(githubListKey("/other", "pr", "open", false, ""))?.invalidated).toBe(false);
    await expect(cache.refetch(key, async () => { throw new Error("offline"); })).rejects.toThrow("offline");
    expect(cache.get(key)?.value).toEqual([1]);
  });
  test("an invalidation during an initial request is not lost", async () => {
    const cache = new GitHubCache();
    const key = githubItemKey("/repo", "pr", 2);
    let resolve!: (value: string) => void;
    const pending = cache.refetch(key, () => new Promise<string>((done) => { resolve = done; }));
    await Promise.resolve();
    cache.invalidate(["/repo", "item"]);
    resolve("old");
    expect((await pending).invalidated).toBe(true);
    expect((await cache.refetch(key, async () => "new")).value).toBe("new");
  });
});
