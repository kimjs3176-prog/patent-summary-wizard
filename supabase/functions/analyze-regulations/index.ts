import { lookupOutcome, lookupStatus, completeResponse } from "../_shared/lookupOutcome.ts";
import { AI_GATEWAY_URL, aiModel } from "../_shared/aiConfig.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import {
  AiUnavailableError,
  aiUnavailableResponse,
  fetchAiWithRetry,
} from "../_shared/aiRetry.ts";
import { enforceRateLimit } from "../_shared/rateLimit.ts";
import {
  parseRegulations,
  type RegulationLaw,
  regulationQueries,
  regulationSearchUrl,
  type SearchTarget,
  selectRegulations,
} from "./regulationSearch.ts";
import { log, type RequestLogger, withRequestLog } from "../_shared/log.ts";
import { z } from "npm:zod@3";
import { TtlCache } from "../_shared/ttlCache.ts";

const FN = "analyze-regulations";
const InputSchema = z.object({
  patentNumber: z.string().min(1).max(100),
  patentData: z.object({
    titleKo: z.string().max(10000).optional(),
    title: z.string().max(10000).optional(),
    abstract: z.string().max(100000).optional(),
    claims: z.array(z.string().max(100000)).max(300).optional(),
  }).passthrough(),
});

interface RegulationResult {
  keywords: string[];
  laws: RegulationLaw[];
  summary: string;
}

// 법령 검색명과 검색 선택 규칙이 바뀌면 버전도 올려 이전 결과를 재사용하지 않는다.
const REGULATION_CACHE_VERSION = "official-law-admrul-v2";
const REGULATION_CACHE = new TtlCache<Response>(24 * 60 * 60 * 1000, 100);

async function callAI(prompt: string): Promise<string> {
  const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");

  const payload = {
    model: aiModel("lite"),
    messages: [
      {
        role: "system",
        content:
          "You are a Korean regulatory expert. Reply strictly in JSON, no code fences.",
      },
      { role: "user", content: prompt },
    ],
    temperature: 0.3,
  };

  const r = await fetchAiWithRetry(AI_GATEWAY_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${LOVABLE_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const j = await r.json();
  return j.choices?.[0]?.message?.content ?? "";
}

function extractJson(text: string): any {
  if (!text) return null;
  const cleaned = text.replace(/^```json\s*/i, "").replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {}
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      return JSON.parse(m[0]);
    } catch {}
  }
  return null;
}

async function fetchLawSearch(url: string): Promise<any | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const text = await res.text();
        try {
          return JSON.parse(text);
        } catch {
          log("warn", "law.search.non_json", { fn: FN, bytes: text.length });
          return null; // e.g. account verification message; retrying won't help
        }
      }
      log("warn", "law.search.http_error", {
        fn: FN,
        status: res.status,
        attempt: attempt + 1,
      });
    } catch (e) {
      log("warn", "law.search.error", {
        fn: FN,
        error: e,
        attempt: attempt + 1,
      });
    }
    await new Promise((r) => setTimeout(r, 600));
  }
  return null;
}

const lawHits = new TtlCache<RegulationLaw[]>(5 * 60_000, 200);
async function searchLaw(oc: string, query: string, target: SearchTarget) {
  return lawHits.getOrLoad(JSON.stringify([target, query]), async () => {
    const data = await fetchLawSearch(regulationSearchUrl(oc, query, target));
    const root = target === "law" ? data?.LawSearch : data?.AdmRulSearch;
    const hits = parseRegulations(data, target);
    if (!hits.length && !/^0$/.test(String(root?.totalCnt ?? root?.totalCount))) {
      throw new Error("공식 조회 응답 확인 실패");
    }
    return hits;
  });
}

serve(
  withRequestLog(
    FN,
    async (req: Request, logger: RequestLogger): Promise<Response> => {
      if (req.method === "OPTIONS") {
        return new Response("ok", {
          headers: corsHeaders,
        });
      }

      const limited = await enforceRateLimit(req, {
        bucket: "analyze-regulations",
        limit: 60,
        windowSeconds: 300,
      });
      if (limited) return limited;

      try {
        const OC = Deno.env.get("LAW_GO_KR_OC");
        if (!OC) {
          logger.error("config.missing", { setting: "LAW_GO_KR_OC" });
          return new Response(
            JSON.stringify({
              success: false,
              error: "LAW_GO_KR_OC not configured",
            }),
            {
              status: 500,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            },
          );
        }

        const input = InputSchema.safeParse(
          await req.json().catch(() => null),
        );
        if (!input.success) {
          return new Response(
            JSON.stringify({
              success: false,
              error: "patentNumber and patentData required",
            }),
            {
              status: 400,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            },
          );
        }
        const { patentNumber, patentData } = input.data;
        const cacheKey = JSON.stringify([REGULATION_CACHE_VERSION, patentNumber,
          (patentData.titleKo || patentData.title || "").slice(0, 300),
          patentData.abstract?.slice(0, 1500), patentData.claims?.[0]?.slice(0, 800)]);
        const cached = REGULATION_CACHE.get(cacheKey);
        if (cached) {
          logger.info("cache.hit", { scope: "regulation" });
          return cached.clone();
        }

        // Response.clone()으로 각 요청에 본문을 따로 전달해 진행 중인 동일 분석도 한 번만 실행한다.
        return (await REGULATION_CACHE.getOrLoad(cacheKey, async () => {
          const title = String(patentData.titleKo || patentData.title || "")
            .slice(0, 300);
          const abstract = (patentData.abstract || "").slice(0, 1500);
          const claim0 = Array.isArray(patentData.claims)
            ? patentData.claims[0]?.slice(0, 800) || ""
            : "";

          const prompt =
            `다음 특허를 사업화할 때 관련될 수 있는 대한민국 법령과 행정규칙의 검색명을 추출해줘.

[특허 제목] ${title}
[요약] ${abstract}
[대표 청구항] ${claim0}

요구사항:
- 실제 사업화(제품 출시, 인허가, 유통, 안전관리, 환경, 시험)에 관련된 대한민국 법령 및 행정규칙을 구분
- 농약관리법, 종자산업법, 비료관리법, 식품위생법, 축산물위생관리법, 사료관리법, 화학물질관리법, 전기용품및생활용품안전관리법 등 실제 존재하는 법령명 사용
- keywords: 법률·시행령·시행규칙의 실제 정식 명칭 3개 이내, 우선순위 순
- administrativeKeywords: 고시·훈령·예규·공고·지침의 실제 정식 명칭 3개 이내, 우선순위 순. 예: 식품의 기준 및 규격, 식품첨가물의 기준 및 규격, 건강기능식품의 기준 및 규격. 특허 분야와 무관한 예시는 넣지 말 것
- 불확실한 행정규칙 명칭을 만들어내지 말고, 정식 명칭을 모르면 해당 제품·인허가의 짧고 구체적인 검색어를 사용할 것
- 법령명을 administrativeKeywords에 반복하지 말 것
- reasons에는 두 목록의 모든 검색명별로 이 특허와 연관되는 이유를 한 문장(50자 이내)
- 전체 규제 개요를 2문장으로 요약

JSON 형식:
{
  "keywords": ["법령명1", "법령명2", ...],
  "administrativeKeywords": ["행정규칙명1", "행정규칙명2", ...],
  "reasons": {"법령명1": "관련 이유", ...},
  "summary": "전체 규제 개요 2문장"
}`;

          const aiStartedAt = Date.now();
          const aiRaw = await callAI(prompt);
          const parsedJson = extractJson(aiRaw);
          if (!parsedJson || !Array.isArray(parsedJson.keywords) || !Array.isArray(parsedJson.administrativeKeywords)) throw new Error("검색어 분석 실패");
          const parsed = parsedJson;
          const lawKeywords = regulationQueries(parsed.keywords);
          const administrativeKeywords = regulationQueries(
            parsed.administrativeKeywords,
          );
          const keywords = [...lawKeywords, ...administrativeKeywords];
          const reasons = parsed.reasons && typeof parsed.reasons === "object"
            ? parsed.reasons
            : {};
          logger.info("ai.done", {
            durationMs: Date.now() - aiStartedAt,
            parsed: Boolean(parsedJson),
            lawNames: keywords.length,
          });

          // Both official collections are queried, without restricting administrative rule kind.
          const queries = [
            ...lawKeywords.map((query) => ({ query, target: "law" as const })),
            ...administrativeKeywords.map((query) => ({
              query,
              target: "admrul" as const,
            })),
          ];
          const lawStartedAt = Date.now();
          const settled = await Promise.allSettled(
            queries.map(({ query, target }) => searchLaw(OC, query, target)),
          );
          const results = settled.map(r => r.status === "fulfilled" ? r.value : []);
          const outcome = queries.length ? lookupOutcome(queries.length, settled.filter(r => r.status === "rejected").length)
            : { success: true, partial: false };
          logger.info("law.search", {
            durationMs: Date.now() - lawStartedAt,
            queries: keywords.length,
            matched: results.filter((hits) => hits.length > 0).length,
          });
          const laws = selectRegulations(queries, results, reasons);

          const result: RegulationResult = {
            keywords,
            laws,
            summary: parsed.summary || "",
          };

          return new Response(JSON.stringify({ ...outcome, ...result }), {
            status: lookupStatus(outcome),
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }, completeResponse)).clone();
      } catch (e) {
        logger.error("request.error", { error: e });
        if (e instanceof AiUnavailableError) {
          return aiUnavailableResponse(corsHeaders);
        }
        return new Response(
          JSON.stringify({
            success: false,
            error: "규제 분석을 하지 못했습니다. 잠시 후 다시 시도해 주세요.",
          }),
          {
            status: 500,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          },
        );
      }
    },
  ),
);
