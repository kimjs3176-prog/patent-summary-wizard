/** Content budgets, not display truncation: preserve complete facts in every output. */
export const SUMMARY_SECTIONS = [
  "기술분야", "발명요약 및 특징", "관련시장 동향", "농산업활용 가능성", "상용화전망",
] as const;

export function getSectionBudgets(settings: Record<string, number> = {}) {
  return SUMMARY_SECTIONS.map((title) => {
    const raw = settings[title];
    const level = Number.isFinite(raw) ? Math.max(1, Math.min(10, raw)) : 5;
    // Respect individual settings without allowing one section to dominate the report.
    const target = Math.round((520 + (level - 5) * 8) / 10) * 10;
    return { title, minChars: target - 60, maxChars: target + 60 };
  });
}

export function buildSectionBalanceInstruction(settings: Record<string, number> = {}) {
  const budgets = getSectionBudgets(settings);
  return `\n\n[섹션 분량 균형 — 최우선 준수]
- 제목·마크다운 기호를 제외한 본문 글자 수(공백 포함)를 기준으로 다음 범위를 목표로 작성한다.
${budgets.map(({ title, minChars, maxChars }) => `- ${title}: ${minChars}~${maxChars}자, 6~8문장.`).join("\n")}
- 다섯 섹션의 본문 분량을 비슷하게 유지한다. 상용화전망만 더 길게 쓰거나 기술분야를 반복 설명으로 늘리지 않는다.
- 발명요약은 해결수단·작동원리·차별적 효과, 시장은 기준연도·기준값·CAGR·환산값·출처, 활용은 적용 현장·효과, 상용화는 기술완성도·경로·수요처·수익모델·양산 제약·인허가·경쟁 비교·성공조건을 우선 보존한다.
- 관련 요소는 연결된 문장에 통합한다. 상용화전망의 요소별로 별도 문장을 늘리거나 다른 섹션의 배경·시장·효과를 재서술하지 않는다.
- 최저 기준: 어떤 섹션도 ${SECTION_MIN_CHARS}자 미만으로 끝내지 않는다. 원문 근거가 적으면 원문에 있는 성분·공정 조건·작동 원리·시험 지표를 쉬운 말로 풀어 설명하고, 적용 현장·수요처·양산과 인허가 과제를 구체적으로 연결해 채운다. 반복·막연한 전망·확인되지 않은 수치로 채우는 것은 금지.
- 전송 전 다섯 섹션의 분량을 비교해 긴 섹션의 중복 표현만 정리한다. 핵심 수치·단위·산출 근거·출처·기술 고유명사나 문장 끝을 잘라내지 않는다.`;
}

/** Hard floor per section body (chars incl. spaces, markdown removed); below it the summary is topped up once. */
export const SECTION_MIN_CHARS = 380;

function bodyLength(body: string) {
  return body.replace(/<!--[\s\S]*?-->/g, "").replace(/[*#>`]/g, "").replace(/\s+/g, " ").trim().length;
}

/** Section bodies keyed by their canonical title (spacing in headings ignored). */
export function measureSections(content: string) {
  const norm = (t: string) => t.replace(/\s+/g, "");
  const found: Record<string, number> = {};
  const parts = content.split(/^#{2,3}\s*/m).slice(1);
  for (const part of parts) {
    const nl = part.indexOf("\n");
    const head = norm(nl < 0 ? part : part.slice(0, nl));
    const title = SUMMARY_SECTIONS.find((t) => head.startsWith(norm(t)));
    if (title) found[title] = bodyLength(nl < 0 ? "" : part.slice(nl + 1));
  }
  return found;
}

/** Sections missing or under the floor. */
export function findShortSections(content: string, min = SECTION_MIN_CHARS) {
  const lens = measureSections(content);
  return SUMMARY_SECTIONS.filter((t) => (lens[t] ?? 0) < min).map((t) => ({ title: t, chars: lens[t] ?? 0 }));
}

/** Top-up asks only for the short sections, so the wait is a fraction of a full rewrite. */
export function buildExpansionInstruction(short: { title: string; chars: number }[], min = SECTION_MIN_CHARS) {
  return `위 요약서에서 다음 섹션이 최저 분량(${min}자)에 못 미칩니다: ${short.map((s) => `${s.title}(${s.chars}자)`).join(", ")}.
이 섹션만 "## 제목" 줄과 본문으로 다시 출력하세요. 다른 섹션은 출력하지 않습니다. 같은 문체·볼드 규칙으로 ${min + 80}자 안팎이 되도록 원문에 있는 성분·조건·원리·지표를 쉬운 말로 풀고 적용 현장·수요처·과제를 구체적으로 연결해 보완합니다. 기존 섹션의 수치·출처·(AI 추정치) 표기는 그대로 유지하고, 원문에 없는 수치·효과·시험 결과는 추가하지 마세요. 설명 없이 해당 섹션만 출력하세요.`;
}

const SECTION_TOP_UP_MAX_CHARS = 900;

/** Once the main text has ended, a top-up still running is waited for at most this long, then dropped. */
export const TOP_UP_GRACE_MS = 6000;

function splitSections(content: string) {
  const norm = (t: string) => t.replace(/\s+/g, "");
  return content.split(/^(?=#{2,3}\s)/m).map((part) => {
    const nl = part.indexOf("\n");
    const head = nl < 0 ? part : part.slice(0, nl);
    const body = nl < 0 ? "" : part.slice(nl + 1);
    const title = /^#{2,3}\s/.test(head)
      ? SUMMARY_SECTIONS.find((t) => norm(head.replace(/^#+/, "")).startsWith(norm(t)))
      : undefined;
    return { part, head, body, title };
  });
}

/**
 * Replace only the requested sections with the model's longer rewrite. A reply that is shorter,
 * runaway-long or about another section is ignored, so a top-up can never make a summary worse.
 */
export function mergeToppedUpSections(content: string, reply: string, targets: readonly string[]) {
  const rewritten = new Map<string, string>();
  for (const s of splitSections(reply)) {
    if (s.title && targets.includes(s.title) && !rewritten.has(s.title)) rewritten.set(s.title, s.body.trim());
  }
  if (!rewritten.size) return content;
  return splitSections(content).map((s) => {
    const next = s.title ? rewritten.get(s.title) : undefined;
    if (!next) return s.part;
    const len = bodyLength(next);
    if (len <= bodyLength(s.body) || len > SECTION_TOP_UP_MAX_CHARS) return s.part;
    const tail = s.body.match(/\s*$/)?.[0] ?? "";
    return `${s.head}\n${next}${tail || "\n"}`;
  }).join("");
}

/**
 * Short sections that are already finished in a partly streamed summary: a section counts as finished
 * once the next heading has started (or, with `ended`, when the whole text is in). `upTo` is the text
 * through that section, so its top-up can start while the rest is still being written.
 */
export function finishedShortSections(partial: string, ended = false, min = SECTION_MIN_CHARS) {
  const parts = splitSections(partial);
  const out: { title: string; chars: number; upTo: string }[] = [];
  let upTo = "";
  parts.forEach((s, i) => {
    upTo += s.part;
    if (!s.title || (!ended && i === parts.length - 1)) return;
    const chars = bodyLength(s.body);
    if (chars < min && !out.some((o) => o.title === s.title)) out.push({ title: s.title, chars, upTo });
  });
  return out;
}
