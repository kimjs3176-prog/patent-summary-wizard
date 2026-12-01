import { cleanKeywordTerm } from "../_shared/keywordTerms.ts";

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9가-힣]/g, "");
const GENERIC = new Set([
  "방법", "장치", "시스템", "기술", "이용", "위한", "관한", "관련", "포함", "제공",
  "그리고", "또는", "있는", "되는", "사용", "통해", "통한", "및", "이를", "이의", "그",
  "조성물", "유효성분", "추출물", "혼합물", "함유", "기능성", "건강기능", "화합물",
  "제조방법", "제조", "성분", "원료", "재료", "물질", "용액", "용도", "발명",
  "예방", "치료", "개선", "효과", "방제", "처리", "품종",
]);

export function distinctiveTerm(raw: string): string {
  const term = cleanKeywordTerm(raw);
  const key = normalize(term);
  if (key.length < 2 || GENERIC.has(key)) return "";
  // Spaced/compound boilerplate (e.g. '이의 제조 방법') must never ground similarity.
  const parts = term.split(/\s+/).filter(Boolean);
  if (parts.every((p) => GENERIC.has(normalize(p)))) return "";
  return term;
}

export function titleAnchors(title: string): string[] {
  return [...new Set(title.replace(/[\[\](),.·\-/]/g, " ").split(/\s+/)
    .filter((t) => !/(?:하는|되는|않는|않은|하여|하고)$/.test(t))
    .map(distinctiveTerm).filter(Boolean))];
}

function independentMatches(terms: string[], text: string): string[] {
  const matches = [...new Set(terms.map(normalize).filter((t) => t && text.includes(t)))];
  return matches.filter((t) => !matches.some((other) => other !== t && other.includes(t)));
}

/** Abstract-only overlap and boilerplate are never enough, including broad search fallbacks. */
export function scoreSimilarPatent(
  candidate: { title: string; snippet?: string; relevanceGroup: number },
  policy: { anchors: string[]; vocabulary: string[]; phrases: string[]; negativeTerms: string[] },
): { score: number; matched: string[] } {
  const title = normalize(candidate.title);
  const snippet = normalize(candidate.snippet || "");
  if (policy.negativeTerms.some((n) => normalize(n).length >= 2 && title.includes(normalize(n)))) {
    return { score: 0, matched: [] };
  }
  const anchors = independentMatches(policy.anchors, title);
  // One specific compound (호두과자, 깃털제거…) or two independent title concepts.
  // A lone short/material word cannot qualify a different function from its abstract.
  if (!anchors.some((a) => a.length >= 4) && anchors.length < 2) return { score: 0, matched: [] };

  let score = 0;
  const matched: string[] = [];
  for (const raw of [...new Set(policy.vocabulary)]) {
    const term = distinctiveTerm(raw);
    if (!term) continue;
    const key = normalize(term);
    if (title.includes(key)) { score += key.length * 2; matched.push(term); }
    else if (snippet.includes(key)) { score += key.length; matched.push(term); }
  }
  for (const raw of policy.phrases) {
    const term = distinctiveTerm(raw);
    if (term && title.includes(normalize(term))) score += normalize(term).length * 3;
  }
  return { score: Math.max(0, score - candidate.relevanceGroup * 0.1), matched };
}

export function isSourcePatent(candidateNumbers: string[], sourceNumbers: string[]): boolean {
  const digits = (n: string) => n.replace(/[^0-9]/g, "");
  const sources = new Set(sourceNumbers.map(digits).filter(Boolean));
  return candidateNumbers.some((n) => sources.has(digits(n)));
}