import { describe, expect, it } from "vitest";
import { distinctiveTerm, titleAnchors, scoreSimilarPatent, isSourcePatent } from "../../supabase/functions/recommend-similar-patents/relevancePolicy";

const policy = {
  anchors: titleAnchors("쌀 호두과자 및 이의 제조 방법"),
  vocabulary: ["호두과자", "쌀가루", "반죽", "제조 방법", "제조방법"],
  phrases: ["제조 방법", "호두과자 반죽"],
  negativeTerms: [],
};
const score = (title: string, snippet = "") => scoreSimilarPatent({ title, snippet, relevanceGroup: 5 }, policy).score;

describe("10-2022-0178869 유사 특허 회귀", () => {
  it.each([
    "인삼 중 판말 마커 및 면역 활성이 증가된 인삼 추출물의 제조 방법",
    "소에서 설사병을 유발하는 바이러스에 대한 고도면역혈청, 이를 포함하는 조성물, 이의 제조 방법 및 이를 이용한 예방 및 치료 방법",
    "Clade 2.3.2.1d/2.3.4.4b에 속하는 고병원성 조류 인플루엔자 A 바이러스 예방용 재조합 다가 백신 조성물 및 이의 제조 방법",
    "Y280 계열에 속하는 저병원성 H9N2 조류 인플루엔자 바이러스를 이용한 백신 제조방법",
  ])("제조 방법만 겹치는 무관 특허 제외: %s", (title) => {
    expect(score(title, "본 발명은 조성물 및 이의 제조 방법에 관한 것이다.")).toBe(0);
  });
  it.each([
    "쌀가루를 이용한 호두과자 및 그 제조 방법",
    "수벌 번데기 분말을 함유하는 호두과자용 프리믹스 및 이의 제조 방법",
  ])("호두과자 기능의 관련 특허 유지: %s", (title) => expect(score(title)).toBeGreaterThan(0));
  it("초록에서만 호두과자·반죽이 겹치는 특허 제외", () => {
    expect(score("인삼 추출물 제조 방법", "호두과자 반죽에 적용할 수 있는 쌀가루")).toBe(0);
  });
  it("띄어쓰기 있는 제조 방법도 일반 문구에서 제외", () => {
    expect(distinctiveTerm("제조 방법")).toBe("");
    expect(distinctiveTerm("이의 제조 방법")).toBe("");
    expect(policy.anchors).toEqual(["호두과자"]);
  });
  it("출원번호로 조회해도 동일 특허의 등록번호 제외", () => {
    expect(isSourcePatent(["10-3015952", "1020220178869"], ["10-2022-0178869"])).toBe(true);
    expect(isSourcePatent(["10-1399637", "1020110142567"], ["10-2022-0178869", "10-3015952"])).toBe(false);
  });
  it("짧은 원료 하나나 중첩 단어를 두 개의 기능 근거로 세지 않음", () => {
    const short = { ...policy, anchors: ["미강", "발효미강"], vocabulary: ["미강", "발효미강"] };
    expect(scoreSimilarPatent({ title: "미강 피부 조성물", relevanceGroup: 0 }, short).score).toBe(0);
    const nested = { ...policy, anchors: ["쌀가루", "가루"], vocabulary: ["쌀가루", "가루"] };
    expect(scoreSimilarPatent({ title: "쌀가루 저장 포장", relevanceGroup: 0 }, nested).score).toBe(0);
  });
});