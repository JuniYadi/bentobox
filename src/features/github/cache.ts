/** @adr ADR-0068.D4 */
export const GITHUB_STALE_MS = 60_000;
export type GitHubCacheKey = readonly (string | number | boolean | null)[];
export interface CacheEntry<T> { value: T; updatedAt: number; invalidated: boolean }

/** In-memory cache shared by GitHub tabs. Keys are arrays so prefixes have clear boundaries. */
/** @adr ADR-0068.D4 */
export class GitHubCache {
  private entries = new Map<string, { key: GitHubCacheKey; entry: CacheEntry<unknown> }>();
  private pending = new Map<string, Promise<unknown>>();
  private generations = new Map<string, number>();
  private listeners = new Set<(prefix: GitHubCacheKey) => void>();
  private id(key: GitHubCacheKey) { return JSON.stringify(key); }
  clear(): void { this.entries.clear(); this.pending.clear(); this.generations.clear(); }
  subscribe(listener: (prefix: GitHubCacheKey) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  get<T>(key: GitHubCacheKey): CacheEntry<T> | undefined {
    return this.entries.get(this.id(key))?.entry as CacheEntry<T> | undefined;
  }
  set<T>(key: GitHubCacheKey, value: T): CacheEntry<T> {
    const old = this.get<T>(key);
    const unchanged = old !== undefined && JSON.stringify(old.value) === JSON.stringify(value);
    const entry = { value: unchanged ? old.value : value, updatedAt: Date.now(), invalidated: false };
    this.entries.set(this.id(key), { key: [...key], entry });
    return entry;
  }
  invalidate(prefix: GitHubCacheKey): void {
    const keys = new Set([...this.entries.keys(), ...this.pending.keys()]);
    for (const id of keys) {
      const key = JSON.parse(id) as GitHubCacheKey;
      if (prefix.every((part, index) => key[index] === part)) {
        const entry = this.entries.get(id)?.entry;
        if (entry) entry.invalidated = true;
        this.generations.set(id, (this.generations.get(id) ?? 0) + 1);
      }
    }
    for (const listener of this.listeners) listener(prefix);
  }
  async refetch<T>(key: GitHubCacheKey, fetcher: () => Promise<T>, options: { force?: boolean } = {}): Promise<CacheEntry<T>> {
    const current = this.get<T>(key);
    if (!options.force && current && !current.invalidated && Date.now() - current.updatedAt < GITHUB_STALE_MS) return current;
    const id = this.id(key);
    const existing = this.pending.get(id) as Promise<CacheEntry<T>> | undefined;
    if (existing) {
      const entry = await existing;
      return entry.invalidated ? this.refetch(key, fetcher, { force: true }) : entry;
    }
    const generation = this.generations.get(id) ?? 0;
    const request = Promise.resolve().then(fetcher).then((value) => {
      const entry = this.set(key, value);
      if ((this.generations.get(id) ?? 0) !== generation) entry.invalidated = true;
      return entry;
    }).finally(() => { this.pending.delete(id); });
    this.pending.set(id, request);
    return request;
  }
}

/** @adr ADR-0068.D4 */
export const githubCache = new GitHubCache();
/** @adr ADR-0068.D4 */
export const githubListKey = (project: string, kind: string, state: string, assigned: boolean, query: string): GitHubCacheKey => [project, "list", kind, state, assigned, query];
/** @adr ADR-0068.D4 */
export const githubItemKey = (project: string, kind: string, number: number): GitHubCacheKey => [project, "item", kind, number];
/** @adr ADR-0072.D2 */
export const githubDiffKey = (project: string, number: number): GitHubCacheKey => [project, "diff", number];
