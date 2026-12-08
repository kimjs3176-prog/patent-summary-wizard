/**
 * Small per-instance TTL cache with in-flight request coalescing.
 * Failed loads are never cached, so the next caller can retry immediately.
 */
export class TtlCache<T> {
  private readonly values = new Map<string, { at: number; value: T }>();
  private readonly pending = new Map<string, Promise<T>>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 100,
    private readonly now: () => number = Date.now,
  ) {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new Error("TTL must be positive");
    }
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
      throw new Error("maxEntries must be positive");
    }
  }

  get(key: string): T | undefined {
    const hit = this.values.get(key);
    if (!hit) return undefined;
    if (this.now() - hit.at >= this.ttlMs) {
      this.values.delete(key);
      return undefined;
    }
    // Refresh insertion order so the bounded map evicts the least recently used value.
    this.values.delete(key);
    this.values.set(key, hit);
    return hit.value;
  }

  set(key: string, value: T): void {
    this.values.delete(key);
    this.values.set(key, { at: this.now(), value });
    while (this.values.size > this.maxEntries) {
      const oldest = this.values.keys().next().value;
      if (oldest === undefined) break;
      this.values.delete(oldest);
    }
  }

  async getOrLoad(
    key: string,
    load: () => Promise<T>,
    shouldCache: (value: T) => boolean = () => true,
  ): Promise<T> {
    const cached = this.get(key);
    if (cached !== undefined) return cached;
    const running = this.pending.get(key);
    if (running) return running;

    const request = Promise.resolve().then(load).then((value) => {
      if (shouldCache(value)) this.set(key, value);
      return value;
    });
    this.pending.set(key, request);
    try {
      return await request;
    } finally {
      if (this.pending.get(key) === request) this.pending.delete(key);
    }
  }
}
