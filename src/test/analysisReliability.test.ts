import { describe, expect, it, vi } from "vitest";
import { isCommentaryTooShort, parseTrl, parseScore, validAssessment } from "../../supabase/functions/analyze-commercialization/scoreValidation";
import { completeResponse, lookupOutcome, lookupStatus, patentPage, usablePatentXml } from "../../supabase/functions/_shared/lookupOutcome";
import { cacheApplicationEvidence, groundApplications, readApplicationEvidence } from "../../supabase/functions/summarize-patent/applicationGrounding";
import { sourceAvailability, assessmentEvidence, leadingIndices, titleDifference } from "@/lib/assessmentEvidence";
import { metaFromPayload } from "@/lib/summaryStream";

describe("평가값 검증", () => {
  it.each(["TRL 5~6", "TRL 5-6", "6.5", 10, 0, null, undefined, "6/7", [6]])("모호한 TRL은 평가 보류 %j", value => expect(parseTrl(value)).toBeNull());
  it.each([6, "TRL 6", "TRL 6/9", "6단계"])("단일 단계 %j", value => expect(parseTrl(value)).toBe(6));
  it("분모와 범위를 점수에 합치지 않는다", () => {
    expect(parseScore("85/100")).toBe(85);
    expect(parseScore("81-89")).toBeNull();
    expect(validAssessment({ technologyScore: 70, businessScore: 80, marketScore: 90 })).toBe(false);
  });
});

describe("조회 결과와 재시도", () => {
  it("정상 0건, 부분 조회, 전부 실패를 구별한다", () => {
    expect([lookupOutcome(3, 0), lookupOutcome(3, 1), lookupOutcome(3, 0, true), lookupOutcome(3, 3)].map(lookupStatus)).toEqual([200,206,206,502]);
    expect(completeResponse(new Response("", { status: 206 }))).toBe(false);
    expect(usablePatentXml("<html>error</html>")).toBe(false);
    expect(usablePatentXml("<successYN>N</successYN><totalCount>0</totalCount>")).toBe(false);
  });
  it("정상 기관은 재사용하고 실패 기관만 다시 호출한다", async () => {
    const empty = () => Promise.resolve(new Response("<totalCount>0</totalCount>"));
    const first = vi.fn(empty);
    const second = vi.fn(empty).mockResolvedValueOnce(new Response("failure", { status: 503 }));
    for (let i = 0; i < 2; i++) {
      await patentPage(["A", "title", "발효"], first);
      await patentPage(["B", "title", "발효"], second);
    }
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
  });
});

describe("원문과 관심특허", () => {
  it("초록을 청구항으로 잘못 인용해도 저장과 스트리밍 모두 초록으로 분류한다", () => {
    const abstract = "본 조성물은 식품 발효에 이용할 수 있다.";
    const result = groundApplications(`[[용도|청구항|식품 발효|${abstract}]]`, { abstract });
    expect(result.content).toContain("초록 기재 용도");
    const meta = readApplicationEvidence(cacheApplicationEvidence(result.content, result.applications), { abstract });
    expect(metaFromPayload("data: " + JSON.stringify({ meta }))?.applications?.[0].source).toBe("abstract");
  });
  it("저장용 원문을 덜어낸 후에도 평가 자료 개수는 같다", () => {
    const full = { claims: ["청구항 1"], description: "기술 설명" };
    const saved = sourceAvailability(full);
    expect(saved).toEqual({ claims: true, explanation: true });
    expect(assessmentEvidence({}, null, saved)).toEqual(assessmentEvidence(full));
  });
  it("동점은 함께 표시하고 결측 시 순위를 유보한다", () => {
    expect(leadingIndices([70, 80, 80])).toEqual([false, true, true]);
    expect(leadingIndices([80, null])).toEqual([false, false]);
    expect(assessmentEvidence({}).label).toBe("평가 보류");
    expect(titleDifference("쌀 발효", "쌀 발효 과자 제조방법")).toEqual(["과자"]);
  });
});

describe("저장된 점수 설명문 재생성 기준", () => {
  const reason = "사료 제조사 대상 통상실시권 이전 방식의 사업화 모델이 도출되어 있어 보통 수준으로 평가된다."; // 프롬프트가 요청하는 40~65자 범위
  const analysis = "신규 유산균주를 활용해 면역 인자를 활성화하는 소재 기술이다. 대량 배양 최적화와 현장 실증이 사업화의 관건이다.";

  it("프롬프트가 요청한 분량의 설명문은 다시 만들지 않는다", () => {
    expect(reason.length).toBeLessThan(70);
    expect(isCommentaryTooShort([reason, reason, reason, analysis])).toBe(false);
  });

  it("비었거나 잘린 설명문만 다시 만든다", () => {
    expect(isCommentaryTooShort([reason, "", reason, analysis])).toBe(true);
    expect(isCommentaryTooShort([reason, reason, "적용 산업이", analysis])).toBe(true);
    expect(isCommentaryTooShort([reason, reason, reason, "신규 유산균주를 활용해"])).toBe(true);
  });
});
