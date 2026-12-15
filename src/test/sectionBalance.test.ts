import { describe, expect, it } from "vitest";
import { getSectionBudgets, SUMMARY_SECTIONS } from "../../supabase/functions/summarize-patent/sectionBalance";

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
