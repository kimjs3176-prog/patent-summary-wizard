import { describe, expect, it } from "vitest";
import { buildNtisPatentSearchUrl, extractNtisPatentDetailUrl } from "../../supabase/functions/ntis-patent-link/ntisPatentLink";

const detail = (id: string) => `http://www.ntis.go.kr/outcomes/popup/srchTotlPtnt.do?cmd=get_contents&amp;rstId=${id}&amp;pageCode=TH_PATENT_RST_DTL`;

describe("NTIS 특허 상세 주소", () => {
  it("출원번호가 일치하는 결과에서 rstId를 찾고 https 상세 주소를 만든다", () => {
    const html = `<a href="${detail("PTR-2022-00212526644")}" data-name="resultDetailLink">쌀 호두과자 및 이의 제조 방법</a><div>(10-2022-0178869)</div>`;
    const url = extractNtisPatentDetailUrl(html, "10-2022-0178869");
    expect(url).toContain("https://www.ntis.go.kr/outcomes/popup/srchTotlPtnt.do?");
    expect(url).toContain("rstId=PTR-2022-00212526644");
  });

  it("여러 결과 중 요청한 출원번호가 있는 결과만 고른다", () => {
    const html = `<a href="${detail("PTR-2020-OTHER")}" data-name="resultDetailLink">다른 특허</a><span>10-2020-0000001</span>`
      + `<a href="${detail("PTR-2022-RIGHT")}" data-name="resultDetailLink">요청한 특허</a><span>10-2022-0178869</span>`;
    expect(extractNtisPatentDetailUrl(html, "1020220178869")).toContain("rstId=PTR-2022-RIGHT");
  });

  it("출원번호가 없거나 NTIS 상세가 아닌 주소는 사용하지 않는다", () => {
    expect(extractNtisPatentDetailUrl(`<a href="${detail("PTR-2022-A")}" data-name="resultDetailLink">다른 특허</a>`, "10-2022-0178869")).toBeNull();
    const unsafe = `<a href="https://example.com/outcomes/popup/srchTotlPtnt.do?rstId=PTR-2022-A" data-name="resultDetailLink">특허</a><span>10-2022-0178869</span>`;
    expect(extractNtisPatentDetailUrl(unsafe, "10-2022-0178869")).toBeNull();
  });

  it("대체 검색 주소는 숫자만 있는 출원번호도 NTIS 형식으로 바꾼다", () => {
    expect(buildNtisPatentSearchUrl("1020220178869")).toBe("https://www.ntis.go.kr/ThSearchResultPatentList.do?searchSentence=&searchWord=10-2022-0178869");
  });
});
