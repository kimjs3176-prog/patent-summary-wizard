/**
 * 요약서(1열 구성): 화면은 위에서 아래로 한 줄, 인쇄·PDF는 A4 두 쪽.
 *   1쪽: 머리(명칭·기본정보·키워드) → 점수·TRL → 기술 분야 → 도면 → 발명 요약 → 농산업 활용
 *   2쪽: 시장 동향 → 상용화 전망 → 예상 규제 → 비슷한 특허 → 종합 의견
 * 요약서 절은 제목(kicker)으로 자리를 정하고, 어디에도 안 맞는 절은 2쪽 마지막 본문에 붙인다.
 */
export type DatasheetSlot = "tech" | "invention" | "use" | "market" | "biz" | "extra";

const SLOT_OF: Record<string, DatasheetSlot> = { "기술 분야": "tech", "발명 요약": "invention", "농산업 활용": "use", "시장 동향": "market", "상용화 전망": "biz" };

export function datasheetSlots(kickers: string[]): Record<DatasheetSlot, number[]> {
  const out: Record<DatasheetSlot, number[]> = { tech: [], invention: [], use: [], market: [], biz: [], extra: [] };
  kickers.forEach((k, i) => {
    const slot = SLOT_OF[k];
    // 같은 자리에 두 번째 절이 오면 덮어쓰지 않고 마지막에 붙인다
    if (slot && out[slot].length === 0) out[slot].push(i);
    else out.extra.push(i);
  });
  return out;
}

/**
 * Fit the print surface at one type size. Only opt-in extras are omitted, and
 * only while a sheet overflows. The on-screen report and its evidence stay intact.
 */
export function fitDatasheet(root: HTMLElement | null): void {
  if (!root) return;
  unfitDatasheet(root);
  const sheets = Array.from(root.querySelectorAll<HTMLElement>(".ds-sheet"));
  let needsExtraSpace = false;
  for (const sheet of sheets) {
    const body = sheet.querySelector<HTMLElement>(".ds-body");
    if (!body) continue;
    const over = () => body.scrollHeight > body.clientHeight + 1 || sheet.scrollHeight > sheet.clientHeight + 1;
    if (!over()) continue;
    const note = body.ownerDocument.createElement("p");
    note.className = "ds-compact-note";
    note.textContent = "분량을 줄인 요약본입니다. 생략된 내용은 웹 요약서에서 확인하세요.";
    body.append(note);

    const omit = (node: HTMLElement) => node.classList.add("ds-print-omitted");
    const visible = (node: HTMLElement) => node.getClientRects().length > 0;
    // Keep the first two related patents and the regulatory citations/disclaimer.
    const related = Array.from(body.querySelectorAll<HTMLElement>(".ds-related > ul > li")).slice(2).reverse();
    const explanations = Array.from(body.querySelectorAll<HTMLElement>("[data-ds-print-extra='regulation-detail']")).reverse();
    let omitted = false;
    for (const node of [...related, ...explanations]) {
      if (!over()) break;
      if (visible(node)) { omit(node); omitted = true; }
    }

    // Remove whole trailing paragraphs, preferring sections with more detail.
    // Section headings, lead sentences, market figures, sources, and caveats are not candidates.
    const sections = Array.from(body.querySelectorAll<HTMLElement>(".ds-text"))
      .map(section => Array.from(section.querySelectorAll<HTMLElement>("[data-ds-print-extra='prose']")).filter(visible));
    while (over()) {
      const group = sections.reduce<HTMLElement[]>((best, group) => group.length > best.length ? group : best, []);
      const node = group.pop();
      if (!node) break;
      omit(node);
      omitted = true;
    }
    if (!omitted) note.remove();
    if (over()) {
      // Exceptional input: show all content without tiny text, clipping or a false 1/2 footer.
      unfitDatasheet(root);
      needsExtraSpace = true;
      break;
    }
  }
  if (needsExtraSpace) {
    for (const sheet of sheets) sheet.classList.add("ds-free");
  }
}

/** Restore the exact screen content after the native print dialog closes. */
export function unfitDatasheet(root: HTMLElement | null): void {
  root?.querySelectorAll(".ds-sheet.ds-free").forEach(sheet => sheet.classList.remove("ds-free"));
  root?.querySelectorAll(".ds-print-omitted").forEach(node => node.classList.remove("ds-print-omitted"));
  root?.querySelectorAll(".ds-compact-note").forEach(note => note.remove());
}
