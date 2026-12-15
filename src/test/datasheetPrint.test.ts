// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { fitDatasheet, unfitDatasheet } from "@/lib/datasheet";

function fixture(capacity: number) {
  const root = document.createElement("div");
  root.innerHTML = `<section class="ds-sheet">
    <div class="ds-body"><section class="ds-text"><p class="ds-lead">핵심</p>
      <p id="detail" data-ds-print-extra="prose">상세 문단 전체</p>
      <aside>원문 근거</aside></section>
    <section class="ds-related"><ul><li>1</li><li>2</li><li id="extra">3</li></ul></section>
    <p class="ds-use-note">근거 확인 필요</p></div></section>`;
  const body = root.querySelector(".ds-body")!;
  const detail = root.querySelector("#detail")!;
  const extra = root.querySelector("#extra")!;
  for (const element of [detail, extra]) {
    Object.defineProperty(element, "getClientRects", { value: () => [1] });
  }
  Object.defineProperty(body, "clientHeight", { get: () => capacity });
  Object.defineProperty(body, "scrollHeight", {
    get: () => 40 + (detail.classList.contains("ds-print-omitted") ? 0 : 50)
      + (extra.classList.contains("ds-print-omitted") ? 0 : 20)
      + (body.querySelector(".ds-compact-note") ? 5 : 0),
  });
  return { root, detail, extra };
}

describe("readable two-sheet export", () => {
  it("keeps all content when the sheet fits", () => {
    const { root } = fixture(120);
    fitDatasheet(root);
    expect(root.querySelector(".ds-compact-note, .ds-print-omitted, .ds-free")).toBeNull();
  });

  it("keeps the lead and evidence, removes only detail, and restores it after printing", () => {
    const { root, detail, extra } = fixture(60);
    fitDatasheet(root);
    fitDatasheet(root);
    expect(root.querySelectorAll(".ds-compact-note")).toHaveLength(1);
    expect(detail.classList.contains("ds-print-omitted")).toBe(true);
    expect(extra.classList.contains("ds-print-omitted")).toBe(true);
    expect(root.querySelector(".ds-lead")?.textContent).toBe("핵심");
    expect(root.querySelector("aside")?.textContent).toBe("원문 근거");
    expect(root.querySelector(".ds-use-note")?.textContent).toBe("근거 확인 필요");
    expect(root.querySelector(".ds-free")).toBeNull();
    unfitDatasheet(root);
    expect(root.querySelector(".ds-compact-note, .ds-print-omitted, .ds-free")).toBeNull();
    expect(detail.textContent).toBe("상세 문단 전체");
  });

  it("uses a non-clipping fallback when even essential content cannot fit", () => {
    const { root } = fixture(20);
    fitDatasheet(root);
    expect(root.querySelector(".ds-sheet.ds-free")).not.toBeNull();
    expect(root.querySelector(".ds-compact-note, .ds-print-omitted")).toBeNull();
  });
});
