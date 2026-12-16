import { describe, expect, it } from "vitest";
import { finishedShortSections, getSectionBudgets, SUMMARY_SECTIONS } from "../../supabase/functions/summarize-patent/sectionBalance";

describe("summary section balance budgets", () => {
  it("gives all five sections equal default budgets", () => {
    const budgets = getSectionBudgets();
    expect(budgets.map((b) => b.title)).toEqual([...SUMMARY_SECTIONS]);
    expect(new Set(budgets.map((b) => b.minChars)).size).toBe(1);
    expect(new Set(budgets.map((b) => b.maxChars)).size).toBe(1);
  });

  it("honors individual settings while keeping the target spread under 30 percent", () => {
    const budgets = getSectionBudgets({ "기술분야": 1, "상용화전망": 10 });
    const targets = budgets.map((b) => (b.minChars + b.maxChars) / 2);
    expect(targets[0]).toBeLessThan(targets[4]);
    expect(Math.max(...targets) / Math.min(...targets)).toBeLessThanOrEqual(1.3);
  });

  it("handles malformed and out-of-range saved settings with bounded budgets", () => {
    expect(getSectionBudgets({ "기술분야": NaN })).toEqual(getSectionBudgets());
    expect(getSectionBudgets({ "상용화전망": 100 })).toEqual(getSectionBudgets({ "상용화전망": 10 }));
    expect(getSectionBudgets({ "기술분야": -100 })).toEqual(getSectionBudgets({ "기술분야": 1 }));
  });
});
import { findShortSections, SECTION_MIN_CHARS } from "../../supabase/functions/summarize-patent/sectionBalance";

describe("summary section floor", () => {
  const doc = (len: number, short?: string) => SUMMARY_SECTIONS
    .map((t) => `## ${t}\n\n${"가".repeat(t === short ? len : 500)}`).join("\n\n");

  it("sets the floor at 380 characters", () => {
    expect(SECTION_MIN_CHARS).toBe(380);
  });

  it("flags a section under the floor, like the rabbit-meat summary's ~300-char sections", () => {
    expect(findShortSections(doc(300, "농산업활용 가능성"))).toEqual([{ title: "농산업활용 가능성", chars: 300 }]);
  });

  it("passes when every section meets the floor", () => {
    expect(findShortSections(doc(380, "상용화전망"))).toEqual([]);
  });

  it("treats a missing section as short and ignores markdown and hidden evidence", () => {
    const content = doc(0).replace(/## 상용화전망[\s\S]*$/, "") + `## 상용화전망\n\n**${"나".repeat(370)}**<!--${"x".repeat(50)}-->`;
    expect(findShortSections(content)).toEqual([{ title: "상용화전망", chars: 370 }]);
    expect(findShortSections(doc(0).replace(/## 기술분야\n\n가+/, ""))[0].title).toBe("기술분야");
  });
});

import { mergeToppedUpSections } from "../../supabase/functions/summarize-patent/sectionBalance";

describe("summary section top-up merge", () => {
  const base = `## 기술분야\n\n${"가".repeat(270)}\n\n## 발명요약 및 특징\n\n${"나".repeat(500)}\n\n## 상용화전망\n\n${"다".repeat(500)}\n`;

  it("부족한 섹션만 더 긴 본문으로 바꾸고 나머지는 그대로 둔다", () => {
    const merged = mergeToppedUpSections(base, `## 기술분야\n\n${"라".repeat(450)}`, ["기술분야"]);
    expect(findShortSections(merged).map((s) => s.title)).not.toContain("기술분야");
    expect(merged).toContain("나".repeat(500));
    expect(merged.endsWith(`## 상용화전망\n\n${"다".repeat(500)}\n`)).toBe(true);
  });

  it("더 짧거나 지나치게 길거나 요청하지 않은 섹션의 답은 버린다", () => {
    expect(mergeToppedUpSections(base, `## 기술분야\n\n${"라".repeat(100)}`, ["기술분야"])).toBe(base);
    expect(mergeToppedUpSections(base, `## 기술분야\n\n${"라".repeat(2000)}`, ["기술분야"])).toBe(base);
    expect(mergeToppedUpSections(base, `## 상용화전망\n\n${"라".repeat(600)}`, ["기술분야"])).toBe(base);
    expect(mergeToppedUpSections(base, "보완할 내용이 없습니다.", ["기술분야"])).toBe(base);
  });
});

describe("본문 작성 중 분량 보완 시작 시점", () => {
  const long = "가".repeat(400);
  const short = "나".repeat(300);

  it("다음 제목이 시작된 섹션만 끝난 것으로 보고, 쓰는 중인 마지막 섹션은 건드리지 않는다", () => {
    const partial = `## 기술분야\n${short}\n\n## 발명요약 및 특징\n${long}\n\n## 관련시장 동향\n짧게 쓰는 중`;
    const found = finishedShortSections(partial);
    expect(found.map((s) => s.title)).toEqual(["기술분야"]);
    expect(found[0].chars).toBe(300);
    expect(found[0].upTo).toBe(`## 기술분야\n${short}\n\n`);
  });

  it("본문이 끝나면 마지막 섹션도 확인한다", () => {
    const done = `## 기술분야\n${long}\n\n## 상용화전망\n${short}`;
    expect(finishedShortSections(done)).toEqual([]);
    expect(finishedShortSections(done, true).map((s) => s.title)).toEqual(["상용화전망"]);
  });
});
