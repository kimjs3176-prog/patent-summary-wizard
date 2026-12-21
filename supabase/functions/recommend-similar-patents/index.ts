import { patentPage, lookupOutcome, usablePatentXml, lookupStatus, completeResponse } from "../_shared/lookupOutcome.ts";
import { AI_GATEWAY_URL, aiModel } from "../_shared/aiConfig.ts";
import {
  cleanKeywordTerm,
  KEYWORD_NOUN_RULE,
} from "../_shared/keywordTerms.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { enforceRateLimit } from "../_shared/rateLimit.ts";
import { resolveKiprisKey } from "../_shared/kipris.ts";
import { type RequestLogger, withRequestLog } from "../_shared/log.ts";
import {
  distinctiveTerm,
  familyTerms,
  isSourcePatent,
  scoreSimilarPatent,
  titleAnchors,
  titleSubjects,
} from "./relevancePolicy.ts";
import { TtlCache } from "../_shared/ttlCache.ts";

const FN = "recommend-similar-patents";
// 추천 프롬프트나 relevancePolicy가 바뀌면 버전도 올려 이전 추천을 재사용하지 않는다.
const RECOMMENDATION_CACHE_VERSION = "title-grounded-v1";
const RECOMMENDATION_CACHE = new TtlCache<Response>(6 * 60 * 60 * 1000, 100);

// AI calls go only through the Lovable AI Gateway (OpenAI-compatible).
async function callAIChatCompletions(
  payload: Record<string, unknown> & { model: string },
  init: { signal?: AbortSignal } = {},
): Promise<Response> {
  const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
  return await fetch(AI_GATEWAY_URL, {
    method: "POST",
    signal: init.signal,
    headers: {
      Authorization: `Bearer ${LOVABLE_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

// Fetch with timeout + retry for flaky upstreams (KIPRIS occasionally resets)
async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  opts: { timeoutMs?: number; retries?: number } = {},
): Promise<Response> {
  const { timeoutMs = 12000, retries = 2 } = opts;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: ctrl.signal });
      clearTimeout(timer);
      // Retry on transient 5xx
      if (!res.ok && res.status >= 500 && attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      // A timed-out call is not sent again: the repeat would wait out the same slow upstream.
      if (attempt === retries || ctrl.signal.aborted) break;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

serve(
  withRequestLog(
    FN,
    async (req: Request, logger: RequestLogger): Promise<Response> => {
      if (req.method === "OPTIONS") {
        return new Response(null, { headers: corsHeaders });
      }

      const limited = await enforceRateLimit(req, {
        bucket: "recommend-similar-patents",
        limit: 90,
        windowSeconds: 300,
      });
      if (limited) return limited;

      try {
        const body = await req.json();
        // 프롬프트에 들어가는 값은 길이를 자른다 (아주 긴 값으로 비싼 호출을 만들지 못하게)
        const title = String(body?.title ?? "").slice(0, 300),
          abstract = String(body?.abstract ?? "").slice(0, 3000),
          patentNumber = body?.patentNumber;
        const classifications: string[] = Array.isArray(body?.classifications)
          ? body.classifications.slice(0, 20).map((c: unknown) =>
            String(c).slice(0, 40)
          )
          : [];
        const sourceNumbers = [
          patentNumber,
          ...(Array.isArray(body?.sourcePatentNumbers)
            ? body.sourcePatentNumbers.slice(0, 4)
            : []),
        ]
          .filter((n): n is string =>
            typeof n === "string" && /^[0-9-]{7,20}$/.test(n)
          );

        if (!title && !abstract) {
          return new Response(
            JSON.stringify({
              success: false,
              error: "특허 제목 또는 초록이 필요합니다.",
            }),
            {
              status: 400,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            },
          );
        }

        const cacheKey = JSON.stringify({
          version: RECOMMENDATION_CACHE_VERSION,
          patentNumber: typeof patentNumber === "string"
            ? patentNumber.replace(/\D/g, "")
            : "",
          title: title.trim(), abstract, classifications, sourceNumbers,
        });
        const cached = RECOMMENDATION_CACHE.get(cacheKey);
        if (cached) {
          logger.info("cache.hit", { scope: "recommendation" });
          return cached.clone();
        }

        // 성공한 추천만 저장하고, 진행 중인 같은 추천은 하나의 AI·KIPRIS 작업으로 합친다.
        return (await RECOMMENDATION_CACHE.getOrLoad(cacheKey, async () => {
          const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
          if (!LOVABLE_API_KEY) {
            return new Response(
              JSON.stringify({
                success: false,
                error: "AI 서비스가 설정되지 않았습니다.",
              }),
              {
                status: 503,
                headers: { ...corsHeaders, "Content-Type": "application/json" },
              },
            );
          }

          // Step 1: Use AI to generate search queries for similar patents
          const classInfo = classifications?.length > 0
            ? `IPC 분류: ${classifications.join(", ")}`
            : "";
          const prompt =
            `다음 한국 특허와 기술적으로 유사한 특허를 KIPRIS에서 찾기 위한 정보를 생성하세요.

특허 제목: ${title || "없음"}
초록: ${(abstract || "").substring(0, 800)}
${classInfo}

【매우 중요한 규칙】
1. 반드시 위 제목·초록에 실제로 등장하는 명사·기술용어만 사용하세요. 본문에 없는 단어를 만들지 마세요.
2. 특허가 실제로 다루는 "물리적 장치/구성/공정/성분/작용원리"에 집중하세요.
   - 예: "탈모기"는 도계(닭) 공정의 깃털 제거 기계입니다. 두피/모발과 무관합니다.
3. 산업 분야가 전혀 다른 일반어(조성물·추출물·프리바이오틱스 등)는 산업이 실제로 그것이 아닌 이상 사용 금지.
4. 각 키워드는 2~8자의 한국어 명사·복합명사. 조사·동사·서술어 금지. ${KEYWORD_NOUN_RULE}

JSON만 출력:
{
  "queries": [["k1","k2"], ["k3","k4"], ["k5","k6"]],
  "corePhrases": ["복합명사1","복합명사2","복합명사3"],
  "negativeTerms": ["오탐유발어1","오탐유발어2"],
  "subjects": ["대상1"],
  "family": ["같은갈래1","같은갈래2","같은갈래3"],
  "techDomain": "산업/기술 분야 한 단어"
}
- queries 1세트: 핵심 장치/구성/성분 키워드
- queries 2세트: 핵심 공정/기능/작용 키워드
- queries 3세트: 동일 산업분야의 유사 대상 키워드
- corePhrases: 3~4개, 이 특허를 특정하는 복합명사(예: "깃털제거장치", "발효미강추출물")
- negativeTerms: 2~4개, 같은 단어이지만 다른 의미로 해석될 수 있어 걸러야 할 반대 도메인어(예: 탈모기→"두피","모발")
- subjects: 1~2개, 제목에 그대로 있는 주재료·작물·가축·대상 명사(예: "쌀 호두과자"→"쌀", "마늘 파종기"→"마늘"). 없으면 [].
- family: 2~5개, 같은 대상으로 만드는 같은 갈래의 제품·장치·기능 명사(2~6자, 이 특허의 것 포함). 예: 호두과자→"과자","쿠키","케이크","제빵"; 파종기→"파종기","정식기","이식기"; 검출용 프라이머→"프라이머","검출","진단". "식품","제품","장치"처럼 넓은 말 금지.`;

          const recCtrl = new AbortController();
          const recTimer = setTimeout(() => recCtrl.abort(), 30000);
          let aiResponse: Response;
          try {
            aiResponse = await callAIChatCompletions(
              {
                model: aiModel("lite"),
                messages: [
                  {
                    role: "system",
                    content:
                      "You are a Korean patent search expert. Output only valid JSON.",
                  },
                  { role: "user", content: prompt },
                ],
                temperature: 0.3,
                max_tokens: 450,
              },
              { signal: recCtrl.signal },
            );
          } finally {
            clearTimeout(recTimer);
          }

          if (!aiResponse.ok) {
            logger.error("ai.queries.failed", { status: aiResponse.status });
            return new Response(
              JSON.stringify({ success: false, error: "AI 추천 서비스 오류" }),
              {
                status: 500,
                headers: { ...corsHeaders, "Content-Type": "application/json" },
              },
            );
          }

          const aiData = await aiResponse.json();
          const aiContent = aiData.choices?.[0]?.message?.content || "";
          const jsonMatch = aiContent.match(/\{[\s\S]*\}/);

          let searchQueries: string[][] = [];
          let corePhrases: string[] = [];
          let negativeTerms: string[] = [];
          let subjectsRaw: string[] = [];
          let familyRaw: string[] = [];
          if (jsonMatch) {
            try {
              const parsed = JSON.parse(jsonMatch[0]);
              searchQueries = parsed.queries || [];
              corePhrases = Array.isArray(parsed.corePhrases)
                ? parsed.corePhrases.filter((s: unknown) =>
                  typeof s === "string"
                )
                : [];
              negativeTerms = Array.isArray(parsed.negativeTerms)
                ? parsed.negativeTerms.filter((s: unknown) =>
                  typeof s === "string"
                )
                : [];
              subjectsRaw = Array.isArray(parsed.subjects)
                ? parsed.subjects.filter((s: unknown) => typeof s === "string")
                  .slice(0, 2)
                : [];
              familyRaw = Array.isArray(parsed.family)
                ? parsed.family.filter((s: unknown) => typeof s === "string")
                  .slice(0, 5)
                : [];
            } catch {
              logger.warn("ai.queries.unparsable", {
                contentLength: aiContent.length,
              });
            }
          }

          // Validate AI keywords: each must appear in source title or abstract.
          // Drops hallucinated terms (e.g. "추출물" for a feather-removal apparatus patent).
          const sourceText = `${title || ""} ${abstract || ""}`.toLowerCase();
          const validateKw = (kw: string) => {
            const k = (kw || "").trim();
            if (k.length < 2) return false;
            return sourceText.includes(k.toLowerCase());
          };
          searchQueries = searchQueries
            .map((
              set,
            ) => (Array.isArray(set)
              ? set.filter((kw): kw is string => typeof kw === "string").map(
                cleanKeywordTerm,
              ).filter(validateKw)
              : [])
            )
            .filter((set) => set.length > 0);
          corePhrases = corePhrases.map(distinctiveTerm).filter(validateKw);
          negativeTerms = negativeTerms.map(cleanKeywordTerm).filter(Boolean);

          // Extract meaningful source-title anchors; never substitute a shortened title.
          const titleTokens = titleAnchors(title);
          // Subjects must be words of the source title; family terms are sibling products,
          // admitted only together with a subject in the candidate title.
          const subjects = titleSubjects(title, subjectsRaw);
          const family = subjects.length ? familyTerms(familyRaw) : [];

          if (searchQueries.length === 0 && titleTokens.length) {
            const sorted = [...titleTokens].sort((a, b) => b.length - a.length);
            searchQueries = [sorted.slice(0, 3)];
          }

          // Build the canonical "grounding vocabulary" used to filter result titles later.
          // Generic 도메인어(조성물·유효성분·추출물 등)는 제외해 무관 특허(예: 일반 건강기능 조성물)가
          // 단어 하나 겹친다고 통과되는 것을 방지.
          const groundingVocab = new Set<string>();
          for (const t of titleTokens) groundingVocab.add(t);
          for (const set of searchQueries) {
            for (const k of set) {
              if (distinctiveTerm(k)) groundingVocab.add(k);
            }
          }
          for (const p of corePhrases) {
            if (p && p.length >= 3) groundingVocab.add(p);
          }

          logger.info("ai.queries", {
            queries: searchQueries.length,
            corePhrases: corePhrases.length,
            negativeTerms: negativeTerms.length,
            vocab: groundingVocab.size,
          });

          // Step 2: Search KIPRIS with generated queries
          const KIPRIS_API_KEY = await resolveKiprisKey();

          if (!KIPRIS_API_KEY) {
            return new Response(
              JSON.stringify({
                success: false,
                error: "KIPRIS API 키가 설정되지 않았습니다.",
              }),
              {
                status: 503,
                headers: { ...corsHeaders, "Content-Type": "application/json" },
              },
            );
          }

          interface SimilarPatent {
            patentId: string;
            title: string;
            assignee?: string;
            publicationDate?: string;
            snippet?: string;
            thumbnail?: string;
            relevanceGroup: number;
          }

          const allPatents: SimilarPatent[] = [];
          // KIPRIS 호출 통계 — 건별 로그 대신 요청 끝에 한 줄로 기록한다.
          const kiprisStats = {
            calls: 0,
            failed: 0,
            upstreamErrors: 0,
            items: 0,
            statuses: {} as Record<string, number>,
            fallbacks: [] as string[],
          };

          // Same institutes and the same name-based applicant filter as search-patents:
          // an unscoped title search returns the 20 newest filings nationwide, which are
          // mostly companies, so the institutes' own related patents never arrived.
          const AGRI_ORGANIZATION_NAMES = [
            "농촌진흥청",
            "농림축산검역본부",
            "국립농산물품질관리원",
            "국립종자원",
          ];

          const searchKipris = async (
            keywords: string[],
            groupIndex: number,
            operator: "*" | "+",
            applicantFilter: string,
          ): Promise<SimilarPatent[]> => {
            const kw = keywords.slice(0, operator === "+" ? 5 : 3).join(
              operator,
            );
            const results: SimilarPatent[] = [];

            try {
              const url = new URL(
                "https://plus.kipris.or.kr/kipo-api/kipi/patUtiModInfoSearchSevice/getAdvancedSearch",
              );
              url.searchParams.set("ServiceKey", KIPRIS_API_KEY);
              url.searchParams.set("inventionTitle", kw);
              url.searchParams.set("applicant", applicantFilter);
              url.searchParams.set("astrtCont", "");
              url.searchParams.set("pageNo", "1");
              url.searchParams.set("numOfRows", "50");
              url.searchParams.set("sortSpec", "AD");
              url.searchParams.set("descSort", "true");
              url.searchParams.set("patent", "true");
              url.searchParams.set("utility", "true");

              kiprisStats.calls++;
              const { status, text } = await patentPage([applicantFilter, "title", kw], () =>
                // 13s, not 8s: a slow-but-alive KIPRIS answers in 9~15s (see search-patents/searchBudget.ts).
                fetchWithRetry(url.toString(), {}, { timeoutMs: 13000, retries: 1 }));
              kiprisStats.statuses[status] = (kiprisStats.statuses[status] ?? 0) + 1;
              if (status !== 200 || !usablePatentXml(text)) {
                const errMatch = text.match(/<resultMsg>([^<]*)<\/resultMsg>/);
                kiprisStats.upstreamErrors++;
                logger.warn("kipris.search.error", {
                  status,
                  resultMsg: errMatch?.[1] || "",
                  scoped: Boolean(applicantFilter),
                });
                return results;
              }

              const itemMatches = [
                ...text.matchAll(/<item>([\s\S]*?)<\/item>/g),
              ];
              kiprisStats.items += itemMatches.length;
              for (const match of itemMatches) {
                const itemXml = match[1];
                const getField = (field: string): string | undefined => {
                  const cdataMatch = itemXml.match(
                    new RegExp(
                      `<${field}><!\\[CDATA\\[([^\\]]*?)\\]\\]><\\/${field}>`,
                      "i",
                    ),
                  );
                  if (cdataMatch) return cdataMatch[1].trim();
                  const simpleMatch = itemXml.match(
                    new RegExp(`<${field}>([^<]*)<\\/${field}>`, "i"),
                  );
                  return simpleMatch ? simpleMatch[1].trim() : undefined;
                };

                const applicationNumber = getField("applicationNumber") || "";
                const registrationNumber = getField("registerNumber") ||
                  getField("registrationNumber") || "";
                const inventionTitle = getField("inventionTitle") || "";
                const applicant = getField("applicant") || "";
                const astrtCont = getField("astrtCont") || "";
                const drawing = getField("bigDrawing") || getField("drawing") ||
                  "";
                const openDate = getField("openDate") || "";
                const registerDate = getField("registerDate") || "";

                let displayNumber = "";
                if (registrationNumber) {
                  const cleanNum = registrationNumber.replace(/[^0-9]/g, "");
                  if (cleanNum.length >= 9 && cleanNum.startsWith("10")) {
                    displayNumber = `10-${cleanNum.slice(2, 9)}`;
                  } else if (cleanNum.length >= 7) {
                    displayNumber = `10-${cleanNum.slice(-7)}`;
                  }
                } else if (applicationNumber) {
                  const cleanNum = applicationNumber.replace(/[^0-9]/g, "");
                  if (cleanNum.length === 13 && cleanNum.startsWith("10")) {
                    displayNumber = `10-${cleanNum.slice(2, 6)}-${
                      cleanNum.slice(6)
                    }`;
                  } else if (cleanNum.length >= 11) {
                    displayNumber = `10-${cleanNum.slice(0, 4)}-${
                      cleanNum.slice(4, 11)
                    }`;
                  } else {
                    displayNumber = `10-${cleanNum}`;
                  }
                }

                if (!displayNumber || !inventionTitle) continue;

                // Skip the current patent
                if (
                  isSourcePatent([
                    displayNumber,
                    applicationNumber,
                    registrationNumber,
                  ], sourceNumbers)
                ) continue;

                const dateStr = openDate || registerDate;
                results.push({
                  patentId: displayNumber,
                  title: inventionTitle,
                  assignee: applicant || undefined,
                  publicationDate: dateStr
                    ? `${dateStr.slice(0, 4)}.${dateStr.slice(4, 6)}.${
                      dateStr.slice(6, 8)
                    }`
                    : undefined,
                  snippet: astrtCont
                    ? astrtCont.substring(0, 200) +
                      (astrtCont.length > 200 ? "..." : "")
                    : undefined,
                  thumbnail: drawing || undefined,
                  relevanceGroup: groupIndex,
                });
              }
            } catch (e) {
              kiprisStats.failed++;
              logger.warn("kipris.search.failed", { operator, error: e });
            }

            return results;
          };

          // Query plan, each run for every institute: the AI keyword sets (AND), each
          // distinctive source-title anchor on its own (호두과자, 화상병균, 프라이머), and the
          // sibling-product family as one OR query (과자+쿠키+케이크). The admission gate
          // below decides relevance, so broad retrieval cannot add unrelated patents.
          const anchorQueries = [...titleTokens].sort((x, y) =>
            y.length - x.length
          ).slice(0, 2).map((t) => [t]);
          const plan: {
            keywords: string[];
            group: number;
            operator: "*" | "+";
          }[] = [
            // Broad, reliable queries first so a slow KIPRIS round never drops them.
            ...anchorQueries.map((q) => ({
              keywords: q,
              group: 3,
              operator: "*" as const,
            })),
            ...(family.length
              ? [{ keywords: family, group: 4, operator: "+" as const }]
              : []),
            ...searchQueries.map((q, i) => ({
              keywords: q,
              group: i,
              operator: "*" as const,
            })),
          ];
          const seenQueries = new Set<string>();
          const tasks: (() => Promise<SimilarPatent[]>)[] = [];
          for (const q of plan) {
            const key = `${q.operator}${q.keywords.join("|")}`;
            if (seenQueries.has(key)) continue;
            seenQueries.add(key);
            for (const org of AGRI_ORGANIZATION_NAMES) {
              tasks.push(() =>
                searchKipris(q.keywords, q.group, q.operator, org)
              );
            }
          }
          // Six at a time, like search-patents, to stay polite to KIPRIS. The client gives
          // up after 30 s, so later batches (anchors, family) are skipped past the budget.
          let incomplete = false;
          const startedAt = Date.now();
          const RETRIEVAL_BUDGET_MS = 18000;
          for (let i = 0; i < tasks.length; i += 6) {
            if (i > 0 && Date.now() - startedAt > RETRIEVAL_BUDGET_MS) {
              incomplete = true;
              kiprisStats.fallbacks.push(`budget:${i}/${tasks.length}`);
              break;
            }
            for (
              const results of await Promise.all(
                tasks.slice(i, i + 6).map((fn) => fn()),
              )
            ) allPatents.push(...results);
          }

          // Fallback: nothing at all — broaden the AI keyword sets to OR.
          if (allPatents.length === 0 && searchQueries.length) {
            kiprisStats.fallbacks.push("or");
            const orTasks = searchQueries.flatMap((q, i) =>
              AGRI_ORGANIZATION_NAMES.map((org) => () =>
                searchKipris(q, i, "+", org)
              )
            );
            for (
              let i = 0;
              i < orTasks.length;
              i += 6
            ) {
              if (Date.now() - startedAt >= RETRIEVAL_BUDGET_MS) { incomplete = true; break; }
              for (
                const results of await Promise.all(
                  orTasks.slice(i, i + 6).map((fn) => fn()),
                )
              ) allPatents.push(...results);
            }
          }

          // Every retrieval path uses the same title-grounded admission gate.
          const policy = {
            anchors: titleTokens,
            vocabulary: [...groundingVocab],
            phrases: corePhrases,
            negativeTerms,
            subjects,
            family,
          };
          const scored = allPatents
            .map((p) => {
              return { p, ...scoreSimilarPatent(p, policy) };
            })
            .filter((x) => x.score > 0);

          // Dedupe by patentId, keeping highest score
          const byId = new Map<
            string,
            { p: SimilarPatent; score: number; matched: string[] }
          >();
          for (const s of scored) {
            const existing = byId.get(s.p.patentId);
            if (!existing || s.score > existing.score) {
              byId.set(s.p.patentId, s);
            }
          }
          const ranked = [...byId.values()].sort((a, b) => b.score - a.score);
          const topPatents = ranked.slice(0, 12).map((r) => ({
            ...r.p,
            matchedKeywords: r.matched.slice(0, 4),
            relevanceScore: Math.round(r.score * 10) / 10,
          }));
          const uniquePatents = ranked;

          logger.info("recommend.done", {
            candidates: allPatents.length,
            scored: scored.length,
            unique: uniquePatents.length,
            returned: topPatents.length,
            kipris: kiprisStats,
          });

          const outcome = lookupOutcome(kiprisStats.calls, kiprisStats.failed + kiprisStats.upstreamErrors, incomplete);
          return new Response(
            JSON.stringify({
              ...outcome,
              patents: topPatents,
              searchQueries: searchQueries.map((q) => q.join(" + ")),
              corePhrases,
              negativeTerms,
              subjects,
              family,
              totalCount: uniquePatents.length,
            }),
            { status: lookupStatus(outcome), headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }, completeResponse)).clone();
      } catch (error) {
        logger.error("request.error", { error });
        return new Response(
          JSON.stringify({
            success: false,
            error: "서버 오류가 발생했습니다.",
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
