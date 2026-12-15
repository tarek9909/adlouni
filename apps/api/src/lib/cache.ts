/**
 * Small in-memory cache for public catalogue reads (TRD section 18):
 * entries expire after a TTL and are dropped early when an admin change
 * invalidates one of their tags (for example 'catalog' or 'promotions').
 * A promotion starting or ending invalidates by itself because callers pass
 * a TTL no longer than the time to the next promotion change.
 */
interface Entry {
  value: unknown;
  expiresAt: number;
  tags: string[];
}

class TaggedCache {
  private entries = new Map<string, Entry>();
  hits = 0;
  misses = 0;

  get<T>(key: string): T | undefined {
    const e = this.entries.get(key);
    if (!e) {
      this.misses++;
      return undefined;
    }
    if (e.expiresAt <= Date.now()) {
      this.entries.delete(key);
      this.misses++;
      return undefined;
    }
    this.hits++;
    return e.value as T;
  }

  set(key: string, value: unknown, ttlMs: number, tags: string[] = []): void {
    if (ttlMs <= 0) return;
    if (this.entries.size > 5000) this.prune();
    this.entries.set(key, { value, expiresAt: Date.now() + ttlMs, tags });
  }

  private inflight = new Map<string, Promise<unknown>>();
  coalesced = 0;

  /**
   * Cache-aside with request coalescing ("single flight"): when many requests miss the
   * same key at once, only the first loads it and the others await the same promise,
   * so a cold or just-invalidated page does not send a stampede to the database.
   */
  async wrap<T>(key: string, ttlMs: number, tags: string[], load: () => Promise<T>): Promise<T> {
    const hit = this.get<T>(key);
    if (hit !== undefined) return hit;
    const pending = this.inflight.get(key);
    if (pending) {
      this.coalesced++;
      return pending as Promise<T>;
    }
    const gen = this.generation;
    const p = load()
      .then((value) => {
        // an invalidation that happened while loading means this value may be stale: do not store it
        if (gen === this.generation) this.set(key, value, ttlMs, tags);
        return value;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private generation = 0;

  invalidate(...tags: string[]): void {
    this.generation++;
    this.inflight.clear();
    for (const [k, e] of this.entries) if (e.tags.some((t) => tags.includes(t))) this.entries.delete(k);
  }

  clear(): void {
    this.generation++;
    this.inflight.clear();
    this.entries.clear();
  }

  private prune(): void {
    const now = Date.now();
    for (const [k, e] of this.entries) if (e.expiresAt <= now) this.entries.delete(k);
    if (this.entries.size > 5000) this.entries.clear();
  }
}

export const cache = new TaggedCache();

export const TAGS = {
  catalog: 'catalog',
  promotions: 'promotions',
  content: 'content',
  settings: 'settings',
  delivery: 'delivery',
} as const;

/**
 * How long a value that depends on the running promotions may be kept: until the next promotion
 * starts or ends (`nextChangeAt`, from loadPromotions), and at most `max`. A promotion ending is
 * not an edit, so nothing else would drop it. The cache is per process (one server process keeps
 * its own copy), which is why it also has a ceiling.
 */
export const ttlUntil = (nextChangeAt: number, max = 60_000, now = Date.now()) => Math.max(0, Math.min(max, nextChangeAt - now));
