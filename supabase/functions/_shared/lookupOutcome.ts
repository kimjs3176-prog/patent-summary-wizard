import { TtlCache } from "./ttlCache.ts";

/** Keep upstream outages distinct from an authoritative empty result. */
export function lookupOutcome(calls: number, failures: number, incomplete = false) {
  if (!calls || failures >= calls) return { success: false, partial: false, error: "외부 조회에 실패했습니다. 잠시 후 다시 시도해 주세요." };
  return { success: true, partial: incomplete || failures > 0 };
}
export function usablePatentXml(xml: string) {
  return !/<successYN>\s*N\s*<\/successYN>/i.test(xml) &&
    (/<item>[\s\S]*?<\/item>/i.test(xml) || /<totalCount>\s*0\s*<\/totalCount>/i.test(xml));
}
export function completeResponse(response: Response) {
  return response.status === 200;
}
export function lookupStatus(outcome: ReturnType<typeof lookupOutcome>) {
  return !outcome.success ? 502 : outcome.partial ? 206 : 200;
}

/** Retry only missing upstream requests when the same plan runs on this instance.
 * Scope keys by applicant, field and terms. Never include the service key. */
const pages = new TtlCache<{ status: number; text: string }>(120_000, 120);
export function patentPage(scope: string[], load: () => Promise<Response>) {
  return pages.getOrLoad(JSON.stringify(["kipris-v1", ...scope]), async () => {
    const res = await load();
    return { status: res.status, text: await res.text() };
  }, page => page.status === 200 && page.text.length <= 250_000 && usablePatentXml(page.text));
}
