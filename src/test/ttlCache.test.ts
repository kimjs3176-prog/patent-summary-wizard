import { describe, expect, it, vi } from "vitest";
import { TtlCache } from "../../supabase/functions/_shared/ttlCache";

describe("TtlCache", () => {
  it("reuses a successful value during its TTL", async () => {
    let now = 1_000;
    const cache = new TtlCache<string>(10_000, 10, () => now);
    const load = vi.fn(async () => "결과");
    await expect(cache.getOrLoad("특허", load)).resolves.toBe("결과");
    now += 9_999;
    await expect(cache.getOrLoad("특허", load)).resolves.toBe("결과");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("loads again after the TTL expires", async () => {
    let now = 1_000;
    const cache = new TtlCache<number>(10_000, 10, () => now);
    const load = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    await expect(cache.getOrLoad("특허", load)).resolves.toBe(1);
    now += 10_000;
    await expect(cache.getOrLoad("특허", load)).resolves.toBe(2);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("coalesces simultaneous identical loads", async () => {
    const cache = new TtlCache<string>(10_000);
    let release!: (value: string) => void;
    const load = vi.fn(() => new Promise<string>((resolve) => { release = resolve; }));
    const first = cache.getOrLoad("같은 요청", load);
    const second = cache.getOrLoad("같은 요청", load);
    await Promise.resolve();
    release("한 번만 조회");
    await expect(Promise.all([first, second])).resolves.toEqual(["한 번만 조회", "한 번만 조회"]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("lets every caller clone and read a cached Response body", async () => {
    const cache = new TtlCache<Response>(10_000);
    const load = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
    const first = (await cache.getOrLoad("응답", load, (response) => response.ok)).clone();
    const second = (await cache.getOrLoad("응답", load, (response) => response.ok)).clone();
    await expect(first.json()).resolves.toEqual({ success: true });
    await expect(second.json()).resolves.toEqual({ success: true });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("does not cache a rejected load", async () => {
    const cache = new TtlCache<string>(10_000);
    const load = vi.fn().mockRejectedValueOnce(new Error("일시 오류")).mockResolvedValueOnce("재시도 성공");
    await expect(cache.getOrLoad("특허", load)).rejects.toThrow("일시 오류");
    await expect(cache.getOrLoad("특허", load)).resolves.toBe("재시도 성공");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does not retain a response rejected by the cache predicate", async () => {
    const cache = new TtlCache<string>(10_000);
    const load = vi.fn(async () => "<successYN>N</successYN>");
    await cache.getOrLoad("실패한 원문", load, (xml) => !xml.includes("successYN>N"));
    await cache.getOrLoad("실패한 원문", load, (xml) => !xml.includes("successYN>N"));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("evicts the least recently used value above its limit", async () => {
    const cache = new TtlCache<string>(10_000, 2);
    const load = vi.fn(async (key: string) => key);
    await cache.getOrLoad("A", () => load("A"));
    await cache.getOrLoad("B", () => load("B"));
    expect(cache.get("A")).toBe("A");
    await cache.getOrLoad("C", () => load("C"));
    expect(cache.get("B")).toBeUndefined();
    expect(cache.get("A")).toBe("A");
    expect(cache.get("C")).toBe("C");
  });
});
