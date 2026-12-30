const NTIS_ORIGIN = "https://www.ntis.go.kr";
const NTIS_DETAIL_PATH = "/outcomes/popup/srchTotlPtnt.do";

export function ntisPatentDigits(value: string): string {
  return value.replace(/\D/g, "");
}

export function normalizeNtisPatentNumber(value: string): string {
  const digits = ntisPatentDigits(value);
  if (digits.length === 13) return `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6)}`;
  if (digits.length === 9) return `${digits.slice(0, 2)}-${digits.slice(2)}`;
  return value.trim();
}

export function buildNtisPatentSearchUrl(patentNumber: string): string {
  const url = new URL("/ThSearchResultPatentList.do", NTIS_ORIGIN);
  url.searchParams.set("searchSentence", "");
  url.searchParams.set("searchWord", normalizeNtisPatentNumber(patentNumber));
  return url.toString();
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/gi, "'")
    .replace(/&#x0?27;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

/** Extract the NTIS-owned result id only from the result whose text contains the requested patent number. */
export function extractNtisPatentDetailUrl(html: string, patentNumber: string): string | null {
  const targetDigits = ntisPatentDigits(patentNumber);
  if (targetDigits.length < 8) return null;

  const anchorPattern = /<a\b[^>]*\bdata-name\s*=\s*["']resultDetailLink["'][^>]*>/gi;
  const anchors = [...html.matchAll(anchorPattern)];
  for (let i = 0; i < anchors.length; i++) {
    const anchor = anchors[i];
    const start = anchor.index ?? 0;
    const end = anchors[i + 1]?.index ?? Math.min(html.length, start + 20_000);
    const resultText = decodeHtmlEntities(html.slice(start, end).replace(/<[^>]*>/g, " "));
    if (!ntisPatentDigits(resultText).includes(targetDigits)) continue;

    const href = anchor[0].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href) continue;
    try {
      const url = new URL(decodeHtmlEntities(href), NTIS_ORIGIN);
      const rstId = url.searchParams.get("rstId") ?? "";
      if (url.hostname !== "www.ntis.go.kr" || url.pathname !== NTIS_DETAIL_PATH) return null;
      if (!/^[A-Za-z0-9-]{3,100}$/.test(rstId)) return null;
      url.protocol = "https:";
      url.port = "";
      url.searchParams.set("cmd", "get_contents");
      if (!url.searchParams.get("pageCode")) url.searchParams.set("pageCode", "TH_PATENT_RST_DTL");
      return url.toString();
    } catch {
      return null;
    }
  }
  return null;
}
