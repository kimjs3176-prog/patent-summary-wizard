import { describe, expect, it, vi } from "vitest";
import { searchConsortiumPage } from "../../supabase/functions/consortium-patents/searchAllOrgs";
import { CONSORTIUM_ORGS, orgNames } from "../../supabase/functions/_shared/consortiumOrgs";

const patent = { applicationNumber: "1020190018667", applicant: "충북대학교 산학협력단", applicationDate: "2019.02.18", status: "등록" };

describe("consortium applicant-scoped search", () => {
  it("queries all 51 institutions and aliases directly, including an old blockchain patent", async () => {
    const fetch = vi.fn(async (applicant: string) => ({ total: applicant === patent.applicant ? 1 : 0, items: applicant === patent.applicant ? [patent] : [] }));
    const result = await searchConsortiumPage(1, 20, fetch);
    expect(new Set(fetch.mock.calls.map(([name]) => name))).toEqual(new Set(CONSORTIUM_ORGS.flatMap(orgNames)));
    expect(fetch.mock.calls.every(([name]) => Boolean(name))).toBe(true);
    expect(result.items).toEqual([patent]);
    expect(result.hasMore).toBe(false);
  });
  it("advances beyond page 50 and stops at the actual last page", async () => {
    const fetch = vi.fn(async () => ({ total: 1020, items: [] }));
    expect((await searchConsortiumPage(50, 20, fetch)).hasMore).toBe(true);
    expect((await searchConsortiumPage(51, 20, fetch)).hasMore).toBe(false);
    expect(fetch).toHaveBeenLastCalledWith(expect.any(String), 51, 20);
  });
  it("filters unrelated and expired applicants and deduplicates joint applicants", async () => {
    const result = await searchConsortiumPage(1, 20, async () => ({ total: 3, items: [patent, { ...patent, applicationNumber: "2", applicant: "충북대학교병원" }, { ...patent, applicationNumber: "3", status: "소멸" }] }));
    expect(result.items).toEqual([patent]);
  });
  it("rejects a failed institution lookup instead of reporting no matches", async () => {
    await expect(searchConsortiumPage(1, 20, async () => { throw new Error("upstream failed"); })).rejects.toThrow("upstream failed");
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