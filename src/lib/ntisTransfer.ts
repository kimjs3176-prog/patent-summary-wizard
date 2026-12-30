import { supabase } from "@/integrations/supabase/client";
import { parseIpNumber } from "@/lib/ipNumber";

const NTIS_ORIGIN = "https://www.ntis.go.kr";
const NTIS_DETAIL_PATH = "/outcomes/popup/srchTotlPtnt.do";

export function normalizeNtisPatentNumber(value: string): string {
  return parseIpNumber(value)?.normalized ?? value.trim();
}

export function ntisPatentSearchUrl(patentNumber: string): string {
  const url = new URL("/ThSearchResultPatentList.do", NTIS_ORIGIN);
  url.searchParams.set("searchSentence", "");
  url.searchParams.set("searchWord", normalizeNtisPatentNumber(patentNumber));
  return url.toString();
}

/** In-app page that a new tab opens; it resolves the NTIS detail and navigates itself. */
export const NTIS_TRANSFER_ROUTE = "/ntis-transfer";

export function ntisTransferPath(patentNumber: string): string {
  return `${NTIS_TRANSFER_ROUTE}?patent=${encodeURIComponent(normalizeNtisPatentNumber(patentNumber))}`;
}

export function isSafeNtisDetailUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && url.hostname === "www.ntis.go.kr"
      && url.pathname === NTIS_DETAIL_PATH
      && /^[A-Za-z0-9-]{3,100}$/.test(url.searchParams.get("rstId") ?? "");
  } catch {
    return false;
  }
}

/** Resolve the NTIS-owned result id on the server; null means use the patent-number search instead. */
export async function resolveNtisPatentDetail(patentNumber: string): Promise<string | null> {
  const normalized = normalizeNtisPatentNumber(patentNumber);
  const { data, error } = await supabase.functions.invoke("ntis-patent-link", {
    body: { patentNumber: normalized },
  });
  if (error) throw error;
  if (!data || data.success !== true) throw new Error("NTIS 상세 조회에 실패했습니다.");
  return data.found && typeof data.detailUrl === "string" && isSafeNtisDetailUrl(data.detailUrl)
    ? data.detailUrl
    : null;
}
