import { describe, expect, it } from "vitest";
import { parseRegulations, regulationSearchUrl, selectRegulations, regulationQueries } from "../../supabase/functions/analyze-regulations/regulationSearch";
import { publicAdministrativeLink } from "../../supabase/functions/analyze-regulations/lawLink";

describe("expanded official regulation search", () => {
  it.each(["고시", "훈령", "예규", "공고", "지침"])("includes current %s with its own public source", (kind) => {
    const hits = parseRegulations({ AdmRulSearch: { admrul: {
      행정규칙명: "식품의 기준 및 규격", 행정규칙종류: kind, 행정규칙일련번호: "2100000270000",
      행정규칙ID: "2000", 시행일자: "20260101", 소관부처명: "식품의약품안전처", 현행연혁구분: "현행",
    } } }, "admrul");
    expect(hits).toEqual([{ name: "식품의 기준 및 규격", kind, lawId: "2000", effectiveDate: "20260101",
      ministry: "식품의약품안전처", link: "https://www.law.go.kr/admRulInfoP.do?admRulSeq=2100000270000" }]);
  });
  it("queries current administrative rules without limiting their kinds", () => {
    const url = new URL(regulationSearchUrl("test-account", "식품의 기준 및 규격", "admrul"));
    expect(url.searchParams.get("target")).toBe("admrul");
    expect(url.searchParams.get("nw")).toBe("1");
    expect(url.searchParams.has("knd")).toBe(false);
    expect(url.searchParams.get("query")).toBe("식품의 기준 및 규격");
    expect(new URL(regulationSearchUrl("test-account", "식품위생법", "law")).searchParams.get("target")).toBe("law");
  });
  it("keeps laws and administrative rules separate even if IDs collide", () => {
    expect(selectRegulations([{ query: "식품위생법", target: "law" }, { query: "식품의 기준 및 규격", target: "admrul" }],
      [[{ name: "식품위생법", lawId: "1" }], [{ name: "식품의 기준 및 규격", lawId: "1", kind: "고시" }]], {})).toHaveLength(2);
  });
  it("selects exact official names ahead of similarly named results and deduplicates", () => {
    const hits = [{ name: "식품위생법 시행령" }, { name: "식품위생법" }];
    const selected = selectRegulations([{ query: "식품위생법", target: "law" }, { query: "식품위생법", target: "law" }], [hits, hits], {});
    expect(selected.map((v) => v.name)).toEqual(["식품위생법"]);
  });
  it("does not expose invented names, API failures or historical rules", () => {
    expect(parseRegulations({ result: "사용자 정보 검증에 실패하였습니다." }, "admrul")).toEqual([]);
    expect(parseRegulations({ AdmRulSearch: { admrul: [{ 행정규칙명: "옛 규칙", 현행연혁구분: "연혁" }, {}] } }, "admrul")).toEqual([]);
    expect(selectRegulations([{ query: "확인되지 않은 고시", target: "admrul" }], [[]], {})).toEqual([]);
  });
  it("removes account details from administrative source links", () => {
    expect(publicAdministrativeLink({ detailLink: "/DRF/lawService.do?OC=private-account&target=admrul&MST=123456" }))
      .toBe("https://www.law.go.kr/admRulInfoP.do?admRulSeq=123456");
    expect(publicAdministrativeLink({ mst: "invalid" })).toBeUndefined();
  });
  it("accepts only bounded distinct search strings", () => {
    expect(regulationQueries([null, 42, "", " 고시 ", "고시", "훈령", "예규", "공고"])).toEqual(["고시", "훈령", "예규"]);
  });
});