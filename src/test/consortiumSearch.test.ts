import { describe, expect, it, vi } from "vitest";
import { CONSORTIUM_SEARCH_NAMES, SEARCH_BATCH_SIZE, searchConsortiumPage, validConsortiumCursor, type ConsortiumCursor } from "../../supabase/functions/consortium-patents/searchAllOrgs";
import { CONSORTIUM_ORGS, orgNames } from "../../supabase/functions/_shared/consortiumOrgs";

const patent = { applicationNumber: "1020190018667", applicant: "충북대학교 산학협력단", applicationDate: "2019.02.18", status: "등록" };

describe("consortium applicant-scoped search", () => {
  it("queries all 51 institutions and aliases directly, including an old blockchain patent", async () => {
    const fetch = vi.fn(async (applicant: string) => ({ total: applicant === patent.applicant ? 1 : 0, items: applicant === patent.applicant ? [patent] : [] }));
    const found = [];
    let cursor: ConsortiumCursor | undefined;
    do {
      const result = await searchConsortiumPage(1, 20, fetch, { cursor });
      found.push(...result.items);
      cursor = result.cursor ?? undefined;
    } while (cursor);
    expect(new Set(fetch.mock.calls.map(([name]) => name))).toEqual(new Set(CONSORTIUM_ORGS.flatMap(orgNames)));
    expect(fetch.mock.calls.every(([name]) => Boolean(name))).toBe(true);
    expect(found).toEqual([patent]);
    expect(fetch).toHaveBeenCalledTimes(CONSORTIUM_SEARCH_NAMES.length);
  });
  it("advances beyond page 50 and stops at the actual last page", async () => {
    const fetch = vi.fn(async () => ({ total: 1020, items: [] }));
    expect((await searchConsortiumPage(50, 20, fetch, { batchSize: CONSORTIUM_SEARCH_NAMES.length })).hasMore).toBe(true);
    expect((await searchConsortiumPage(51, 20, fetch, { batchSize: CONSORTIUM_SEARCH_NAMES.length })).hasMore).toBe(false);
    expect(fetch).toHaveBeenLastCalledWith(expect.any(String), 51, 20);
  });
  it("filters unrelated and expired applicants and deduplicates joint applicants", async () => {
    const result = await searchConsortiumPage(1, 20, async () => ({ total: 3, items: [patent, { ...patent, applicationNumber: "2", applicant: "충북대학교병원" }, { ...patent, applicationNumber: "3", status: "소멸" }] }));
    expect(result.items).toEqual([patent]);
  });
  it("retains successful hits and retries a failed scope at the same page", async () => {
    const fetch = vi.fn(async (name: string) => {
      if (name === CONSORTIUM_SEARCH_NAMES[0]) throw new Error("failed");
      return { total: 1, items: [patent] };
    });
    const first = await searchConsortiumPage(1, 20, fetch, { batchSize: CONSORTIUM_SEARCH_NAMES.length });
    expect(first.items).toEqual([patent]);
    expect(first.progress.failed).toBe(1);
    expect(first.hasMore).toBe(true);
    expect(first.cursor?.pending).toEqual([{ scope: 0, page: 1, failed: true }]);
    const retry = vi.fn(async () => ({ total: 1, items: [patent] }));
    const recovered = await searchConsortiumPage(2, 20, retry, { cursor: first.cursor ?? undefined });
    expect(retry).toHaveBeenCalledExactlyOnceWith(CONSORTIUM_SEARCH_NAMES[0], 1, 20);
    expect(recovered.hasMore).toBe(false);
    expect(recovered.progress.failed).toBe(0);
    expect(recovered.progress.completed).toBe(CONSORTIUM_SEARCH_NAMES.length);
  });
  it("keeps all-failed searches unfinished instead of treating them as no matches", async () => {
    const result = await searchConsortiumPage(1, 20, async () => { throw new Error("failed"); });
    expect(result.items).toEqual([]);
    expect(result.progress.failed).toBe(8);
    expect(result.progress.completed).toBe(0);
    expect(result.hasMore).toBe(true);
    expect(result.cursor?.pending).toHaveLength(CONSORTIUM_SEARCH_NAMES.length);
  });
  it("limits first response to eight scopes and advances beyond an empty unfinished batch", async () => {
    const fetch = vi.fn(async (name: string) => { void name; return { total: 0, items: [] }; });
    const first = await searchConsortiumPage(1, 20, fetch, { keyword: "블록체인" });
    expect(fetch).toHaveBeenCalledTimes(8);
    expect(SEARCH_BATCH_SIZE).toBe(8);
    expect(first.hasMore).toBe(true);
    expect(first.progress.completed).toBe(8);
    fetch.mockClear();
    await searchConsortiumPage(2, 20, fetch, { keyword: "블록체인", cursor: first.cursor ?? undefined });
    expect(fetch.mock.calls.map(([name]) => name)).toEqual(CONSORTIUM_SEARCH_NAMES.slice(8, 16));
  });
  it("only requests the next page of the scope that still has matches", async () => {
    const first = await searchConsortiumPage(1, 20, async (name) => ({ total: name === CONSORTIUM_SEARCH_NAMES[0] ? 21 : 0, items: [] }), { batchSize: CONSORTIUM_SEARCH_NAMES.length });
    const fetch = vi.fn(async () => ({ total: 21, items: [patent] }));
    const last = await searchConsortiumPage(2, 20, fetch, { cursor: first.cursor ?? undefined });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(CONSORTIUM_SEARCH_NAMES[0], 2, 20);
    expect(last.hasMore).toBe(false);
    expect(last.total).toBe(21);
  });
  it("rejects cursor scopes outside the consortium and cursors for a different keyword", async () => {
    const first = await searchConsortiumPage(1, 20, async () => ({ total: 0, items: [] }), { keyword: "블록체인" });
    expect(validConsortiumCursor(first.cursor, "블록체인")).toBe(true);
    expect(validConsortiumCursor(first.cursor, "식품")).toBe(false);
    expect(validConsortiumCursor({ ...first.cursor, pending: [{ scope: 999, page: 1, failed: false }] }, "블록체인")).toBe(false);
    expect(validConsortiumCursor({ ...first.cursor, pending: [{ scope: 0, page: -1, failed: false }] }, "블록체인")).toBe(false);
    expect(validConsortiumCursor({ ...first.cursor, pending: [{ scope: 0, page: 1, failed: false }, { scope: 0, page: 1, failed: false }] }, "블록체인")).toBe(false);
    const fetch = vi.fn();
    await expect(searchConsortiumPage(2, 20, fetch, { keyword: "식품", cursor: first.cursor ?? undefined })).rejects.toThrow("Invalid search cursor");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("bounds concurrency to four upstream queries", async () => {
    let active = 0, peak = 0;
    await searchConsortiumPage(1, 20, async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active--;
      return { total: 0, items: [] };
    });
    expect(peak).toBe(4);
  });
});