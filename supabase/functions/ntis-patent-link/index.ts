import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "https://deno.land/x/zod@v3.23.8/mod.ts";
import { TtlCache } from "../_shared/ttlCache.ts";
import { buildNtisPatentSearchUrl, extractNtisPatentDetailUrl, ntisPatentDigits } from "./ntisPatentLink.ts";

const BodySchema = z.object({
  patentNumber: z.string().trim().min(4).max(40),
});

type Resolution = { found: boolean; detailUrl: string | null };
const cache = new TtlCache<Resolution>(24 * 60 * 60 * 1000, 500);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ success: false, error: "허용되지 않는 요청입니다." }, 405);

  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ success: false, error: "출원번호를 확인해 주세요." }, 400);
  const patentNumber = parsed.data.patentNumber;
  const digits = ntisPatentDigits(patentNumber);
  if (!/^[0-9-]+$/.test(patentNumber) || digits.length < 8 || digits.length > 20) {
    return json({ success: false, error: "출원번호 형식이 올바르지 않습니다." }, 400);
  }

  const searchUrl = buildNtisPatentSearchUrl(patentNumber);
  try {
    const result = await cache.getOrLoad(`v1:${digits}`, async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      try {
        const response = await fetch(searchUrl, {
          signal: controller.signal,
          redirect: "follow",
          headers: {
            Accept: "text/html,application/xhtml+xml",
            "Accept-Language": "ko-KR,ko;q=0.9",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
          },
        });
        if (!response.ok) throw new Error(`NTIS responded ${response.status}`);
        const html = await response.text();
        const detailUrl = extractNtisPatentDetailUrl(html, patentNumber);
        return { found: !!detailUrl, detailUrl };
      } finally {
        clearTimeout(timer);
      }
    }, (value) => value.found);

    return json({ success: true, ...result, searchUrl });
  } catch (error) {
    console.warn("[ntis-patent-link] lookup failed", error instanceof Error ? error.message : error);
    return json({ success: false, error: "NTIS 상세를 찾는 중 오류가 발생했습니다.", searchUrl }, 502);
  }
});
