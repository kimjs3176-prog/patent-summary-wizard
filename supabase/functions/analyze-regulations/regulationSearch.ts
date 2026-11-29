import { publicLawLink, publicAdministrativeLink } from "./lawLink.ts";

export type SearchTarget = "law" | "admrul";
export interface RegulationLaw {
  name: string;
  ministry?: string;
  effectiveDate?: string;
  lawId?: string;
  link?: string;
  kind?: string;
  reason?: string;
}

export function regulationSearchUrl(oc: string, query: string, target: SearchTarget): string {
  const url = new URL("https://www.law.go.kr/DRF/lawSearch.do");
  url.search = new URLSearchParams({ OC: oc, target, type: "JSON", display: "5", query,
    ...(target === "admrul" ? { nw: "1", search: "1" } : {}) }).toString();
  return url.toString();
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function text(value: unknown): string | undefined {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() || undefined : undefined;
}

export function parseRegulations(data: unknown, target: SearchTarget): RegulationLaw[] {
  const root = record(data);
  const raw = target === "law" ? record(root.LawSearch).law : record(root.AdmRulSearch).admrul;
  return (Array.isArray(raw) ? raw : raw ? [raw] : []).flatMap((value) => {
    const row = record(value);
    const administrative = target === "admrul";
    const name = text(row[administrative ? "행정규칙명" : "법령명한글"]) || (!administrative ? text(row["법령명"]) : undefined);
    // Do not turn API errors, missing names or historical rules into current regulations.
    if (!name || (administrative && text(row["현행연혁구분"]) === "연혁")) return [];
    return [{
      name,
      ministry: text(row["소관부처명"]),
      effectiveDate: text(row["시행일자"]),
      lawId: text(row[administrative ? "행정규칙ID" : "법령ID"]),
      kind: text(row[administrative ? "행정규칙종류" : "법령구분명"]) || (administrative ? "행정규칙" : "법령"),
      link: administrative
        ? publicAdministrativeLink({ mst: row["행정규칙일련번호"], detailLink: row["행정규칙상세링크"] })
        : publicLawLink({ mst: row["법령일련번호"], effectiveDate: row["시행일자"], detailLink: row["법령상세링크"] }),
    }];
  });
}

export function regulationQueries(value: unknown, limit = 3): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === "string")
    .map((v) => v.trim().slice(0, 100)).filter(Boolean))].slice(0, limit) : [];
}

export function selectRegulations(queries: { query: string; target: SearchTarget }[], results: RegulationLaw[][],
  reasons: Record<string, unknown>): RegulationLaw[] {
  const seen = new Set<string>();
  return queries.flatMap(({ query, target }, index) => {
    const hits = results[index] || [];
    const compact = (s: string) => s.replace(/\s/g, "");
    const top = hits.find((hit) => compact(hit.name) === compact(query)) || hits[0];
    if (!top) return []; // Only official search hits are presented; no invented fallback names.
    const key = `${target}:${top.lawId || top.name}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ ...top, reason: typeof reasons[query] === "string" ? String(reasons[query]).slice(0, 200) : "" }];
  });
}