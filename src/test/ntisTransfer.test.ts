import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: invokeMock } },
}));

import { isSafeNtisDetailUrl, ntisPatentSearchUrl, ntisTransferPath, resolveNtisPatentDetail } from "@/lib/ntisTransfer";

const DETAIL = "https://www.ntis.go.kr/outcomes/popup/srchTotlPtnt.do?cmd=get_contents&rstId=PTR-2022-00212526644&pageCode=TH_PATENT_RST_DTL";

describe("NTIS 기술이전 이동", () => {
  beforeEach(() => invokeMock.mockReset());

  it("찾은 NTIS 상세 주소를 반환한다", async () => {
    invokeMock.mockResolvedValue({ data: { success: true, found: true, detailUrl: DETAIL }, error: null });
    await expect(resolveNtisPatentDetail("10-2022-0178869")).resolves.toBe(DETAIL);
    expect(invokeMock).toHaveBeenCalledWith("ntis-patent-link", { body: { patentNumber: "10-2022-0178869" } });
  });

  it("식별자를 못 찾으면 null로 돌아가 검색 결과를 대체 사용한다", async () => {
    invokeMock.mockResolvedValue({ data: { success: true, found: false, detailUrl: null }, error: null });
    await expect(resolveNtisPatentDetail("10-2022-0178869")).resolves.toBeNull();
  });

  it("NTIS가 아닌 상세 주소는 버린다", async () => {
    invokeMock.mockResolvedValue({ data: { success: true, found: true, detailUrl: "https://example.com/?rstId=PTR-2022-A" }, error: null });
    await expect(resolveNtisPatentDetail("10-2022-0178869")).resolves.toBeNull();
    expect(isSafeNtisDetailUrl(DETAIL)).toBe(true);
  });

  it("조회 오류는 그대로 알려 대체 안내를 띄운다", async () => {
    invokeMock.mockResolvedValue({ data: null, error: new Error("upstream") });
    await expect(resolveNtisPatentDetail("10-2022-0178869")).rejects.toThrow("upstream");
  });

  it("대체 검색 주소와 서버 조회는 숫자만 있는 번호를 NTIS 형식으로 바꾼다", async () => {
    expect(ntisPatentSearchUrl("1020220178869")).toContain("searchWord=10-2022-0178869");
    invokeMock.mockResolvedValue({ data: { success: true, found: false, detailUrl: null }, error: null });
    await resolveNtisPatentDetail("1020220178869");
    expect(invokeMock).toHaveBeenCalledWith("ntis-patent-link", { body: { patentNumber: "10-2022-0178869" } });
  });
  it("새 창은 우리 사이트의 이동 화면을 출원번호 형식으로 연다", () => {
    expect(ntisTransferPath("1020220173032")).toBe("/ntis-transfer?patent=10-2022-0173032");
  });
});
