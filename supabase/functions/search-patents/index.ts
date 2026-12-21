import { patentPage, lookupOutcome, usablePatentXml, lookupStatus } from "../_shared/lookupOutcome.ts";
import { AI_GATEWAY_URL, aiModel } from "../_shared/aiConfig.ts";
import { KEYWORD_NOUN_RULE } from "../_shared/keywordTerms.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { enforceRateLimit } from "../_shared/rateLimit.ts";
import { supabaseAdmin } from "../_shared/supabaseAdmin.ts";
import { resolveKiprisKey } from "../_shared/kipris.ts";
import { log, withRequestLog, type RequestLogger } from "../_shared/log.ts";
import { classifyTechnology, FIELD_SEARCH_TERMS, isTechnologyFieldId } from "../_shared/technologyFields.ts";
import { createSearchBudget, FIELD_SEARCH_BUDGET_MS, runPool, SEARCH_BUDGET_MS } from "./searchBudget.ts";
import { buildConceptGroups, buildPlanQueries, preserveNegativeNeed, rankNaturalLanguage, sanitizeNlTerms, sanitizeSynonymMap } from "./nlRelevance.ts";

const FN = "search-patents";


// Fetch with a per-attempt timeout
async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 10000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

interface KeywordSearchResult {
  patentId: string;
  ipc?: string;
  title: string;
  titleKo?: string;
  assignee?: string;
  applicant?: string;
  publicationDate?: string;
  applicationDate?: string;
  applicationNumber?: string;
  registrationNumber?: string;
  snippet?: string;
  thumbnail?: string;
  inventors?: string;
  organizationName?: string;
}

// 거절/소멸/취하/포기 등 권리가 유효하지 않은 상태는 검색결과에서 제외
const EXCLUDED_STATUS = /(거절|소멸|취하|포기|무효)/;

// 농업 관련 공공기관 출원인 코드 (id가 있는 기관만 포함 - KIPRIS는 출원인 코드 검색이 가장 정확)
const AGRI_ORGANIZATIONS = [
  { id: "219980050314", name: "농촌진흥청" },
  { id: "219981064455", name: "농림축산검역본부" },
  { id: "219999001749", name: "국립농산물품질관리원" },
  { id: "220040383104", name: "국립종자원" },
];

const AGRI_ORG_IDS = AGRI_ORGANIZATIONS.map(org => org.id);
const AGRI_ORG_NAMES = AGRI_ORGANIZATIONS.map(org => org.name);

// Korean personal name(s): 2-4 hangul chars starting with a common surname.
function isPersonName(s: string): boolean {
  const t = s.trim();
  if (!t) return false;
  // Restrict to common Korean surnames to avoid misclassifying substance/noun
  // keywords like "전통주", "발효주", "청국장" as inventor names.
  const SURNAMES = new Set([
    "김","이","박","최","정","강","조","윤","장","임","한","오","서","신","권",
    "황","안","송","전","홍","유","고","문","양","손","배","백","허","남","심",
    "노","하","곽","성","차","주","우","구","민","진","지","엄","채","원","천",
    "방","공","현","함","변","염","여","추","도","소","석","선","설","마","길",
    "연","위","표","명","기","반","라","왕","금","옥","육","인","맹","제","모"
  ]);
  const isKoreanName = (p: string) =>
    /^[가-힣]{2,4}$/.test(p) && SURNAMES.has(p[0]);
  if (isKoreanName(t)) return true;
  const parts = t.split(/[\s,]+/).filter(Boolean);
  if (parts.length >= 2 && parts.length <= 5 && parts.every(isKoreanName)) return true;
  return false;
}

/**
 * Detect if the input is a natural language problem/question rather than simple keywords.
 * Returns true for sentences like "딸기 저장기간 늘리고 싶음", "스마트팜 자동화 도입 검토"
 */
function isNaturalLanguageQuery(text: string): boolean {
  const trimmed = text.trim();
  // Lists of inventor names ("김철수 이영희 박민수") are handled by inventor search.
  if (isPersonName(trimmed)) return false;
  // If it's very short (1-2 words, no verb endings), treat as keyword
  const words = trimmed.split(/\s+/);
  if (words.length <= 2 && !/[다음임요죠네게려고싶]+$/u.test(trimmed)) {
    return false;
  }
  // Check for sentence-like patterns: verb endings, particles, desire expressions
  const nlPatterns = [
    /[고을를이가에서로의은는]+\s/u, // particles mid-sentence
    /싶[다음어으]/u, // want to
    /하고\s/u, // and do
    /찾[기고아]/u, // find
    /검토/u, // review
    /도입/u, // introduce
    /방법/u, // method
    /어떻게/u, // how
    /늘리/u, // increase
    /줄이/u, // decrease
    /개선/u, // improve
    /해결/u, // solve
    /필요/u, // need
    /가능/u, // possible
    /[?？]/u, // question mark
  ];
  // 3+ words ("음식 기름 제거") describe a need, so rank by concept coverage
  if (words.length >= 3) return true;
  return nlPatterns.some(p => p.test(trimmed));
}

/**
 * Use AI to extract search keywords from a natural language query
 */
async function extractKeywordsWithAI(query: string): Promise<{ keywords: string[], originalIntent: string }> {
  const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
  if (!LOVABLE_API_KEY) {
    // Fallback: just use the query as-is
    return { keywords: [query], originalIntent: query };
  }

  try {
    const response = await fetchWithTimeout(AI_GATEWAY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${LOVABLE_API_KEY}`,
      },
      body: JSON.stringify({
        model: aiModel("lite"),
        messages: [
          {
            role: "system",
            content: `You are a Korean agricultural patent search keyword extractor.
Given a user's problem description or question in Korean, extract 2-3 concise technical search keywords for the Korean patent database (KIPRIS).

Rules:
- Output ONLY a JSON object: {"keywords": ["keyword1", "keyword2", ...], "intent": "one-line summary of what user needs"}
- Return keywords in priority order: most important first (e.g. crop name first, then technique)
- Keywords should be technical terms, not conversational phrases
- Focus on the core technology, crop, method, or domain
- Each keyword should be 1-2 words max, ideally single word
- Do NOT include particles or verb endings. ${KEYWORD_NOUN_RULE}
- Keep to 2-3 keywords only for precise AND-combined search
- Think about what patent titles would contain`
          },
          {
            role: "user",
            content: query
          }
        ],
        temperature: 0.3,
        max_tokens: 200,
      }),
    }, 8000);

    if (!response.ok) {
      log("warn", "ai.keywords.failed", { fn: FN, status: response.status });
      return { keywords: [query], originalIntent: query };
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || "";
    
    // Parse JSON from response
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      if (parsed.keywords && Array.isArray(parsed.keywords) && parsed.keywords.length > 0) {
        log("info", "ai.keywords", { fn: FN, keywords: parsed.keywords.length, queryLength: query.length });
        return { 
          keywords: sanitizeNlTerms(parsed.keywords).slice(0, 4),
          originalIntent: parsed.intent || query 
        };
      }
    }
    
    return { keywords: [query], originalIntent: query };
  } catch (error) {
    log("warn", "ai.keywords.error", { fn: FN, error });
    return { keywords: [query], originalIntent: query };
  }
}

/**
 * Use AI to refine an arbitrary search input:
 *  - typo correction (e.g. "딸기 저장기간" -> "딸기 저장")
 *  - synonym expansion (e.g. "스마트팜" -> ["스마트팜","지능형 농장","스마트 농업"])
 *  - classify keywords into MUST (AND) and SHOULD (OR)
 * Returns a list of recommended KIPRIS query strings (each uses `*` for AND inside).
 */
async function recommendQueriesWithAI(
  rawInput: string,
  baseKeywords: string[],
  sentence = false,
): Promise<{ must: string[]; should: string[]; synonyms: Record<string, string[]>; queries: string[]; corrected?: string }> {
  const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
  const maxMust = sentence ? 3 : 2;
  // Conservative fallback: just use base keywords, no synonyms.
  const fallback = () => {
    const cleaned = sanitizeNlTerms(baseKeywords);
    const must = cleaned.slice(0, 2);
    const should = cleaned.slice(2, 4);
    const queries: string[] = [];
    if (must.length > 1) queries.push(must.join("*"));
    for (const k of [...must, ...should]) queries.push(k);
    return { must, should, synonyms: {}, queries: Array.from(new Set(queries)) };
  };
  if (!LOVABLE_API_KEY) return fallback();

  try {
    const response = await fetchWithTimeout(AI_GATEWAY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${LOVABLE_API_KEY}`,
      },
      body: JSON.stringify({
        model: aiModel("lite"),
        messages: [
          {
            role: "system",
            content: `You are a KIPRIS (Korean Patent DB) query optimizer for agricultural patents.
Given a user's raw Korean search input and pre-extracted candidate keywords, output an optimized search plan.

Tasks:
1. Typo correction: fix obvious Korean typos / spacing (e.g. "병해중" -> "병해충", "스마트팜자동화" -> "스마트팜 자동화").
2. Normalize: drop particles, verb endings, generic words ("기간","방법","시스템","기술","개발","제조방법","향상" are too generic and must never be output).
3. Classify keywords:
   - "must": 1-${maxMust} core concepts that MUST appear, in priority order: first the crop / animal / target object, then the problem or purpose, then the core technique.
     Keep every distinct concept the user stated (e.g. "돼지 질병을 빨리 진단" -> ["돼지","질병","진단"]${sentence ? "" : " but at most 2"}).
     Use the short noun stem that patent titles actually use (e.g. "저장기간 늘리기" -> "저장", "빨리 진단" -> "진단", "쌀로 만든" -> "쌀").
   - "synonyms": for each must item except the first, 0-3 synonyms or concrete forms patent titles use instead (e.g. "저장": ["보관","선도유지"]; "간식": ["과자","스낵"]; "질병": ["감염","바이러스","증후군"]; "진단": ["검출","판별"]).
   - "should": leave empty unless a synonym does not belong to one specific must item.
4. Each keyword: 1-3 Korean characters/words, no particles, no punctuation, no English unless it's a standard term. ${KEYWORD_NOUN_RULE}
5. Output ONLY JSON: {"corrected":"<corrected raw input>","must":["..."],"synonyms":{"<must item>":["..."]},"should":["..."]}
   - Synonyms must not be new unrelated topics or generic words.`,
          },
          {
            role: "user",
            content: `원문: "${rawInput}"
추출된 키워드 후보: [${baseKeywords.join(", ")}]`,
          },
        ],
        temperature: 0.2,
        max_tokens: 300,
      }),
    }, 7000);

    if (!response.ok) {
      log("warn", "ai.refine.failed", { fn: FN, status: response.status });
      return fallback();
    }
    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || "";
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return fallback();
    const parsed = JSON.parse(jsonMatch[0]);
    // Generic words ("제조방법", "기술") match almost every patent, so they are dropped.
    const must: string[] = Array.isArray(parsed.must) ? sanitizeNlTerms(parsed.must).slice(0, maxMust) : [];
    const synonyms = sanitizeSynonymMap(parsed.synonyms, must);
    const should: string[] = Array.isArray(parsed.should) ? sanitizeNlTerms(parsed.should).slice(0, 3) : [];
    // Backward-compatible "should": synonyms of the last must item plus any free synonyms.
    const lastSyns = must.length > 0 ? synonyms[must[must.length - 1]] ?? [] : [];
    const shouldAll = sanitizeNlTerms([...lastSyns, ...should]).slice(0, 4);
    const corrected: string | undefined =
      typeof parsed.corrected === "string" && parsed.corrected.trim().length > 0
        ? parsed.corrected.trim()
        : undefined;

    if (must.length === 0) return fallback();

    const uniq = buildPlanQueries(must, synonyms, should);
    log("info", "ai.refine", { fn: FN, must: must.length, synonymGroups: Object.keys(synonyms).length, queries: uniq.length });
    return { must, should: shouldAll, synonyms, queries: uniq, corrected };
  } catch (e) {
    log("warn", "ai.refine.error", { fn: FN, error: e });
    return fallback();
  }
}

serve(withRequestLog(FN, async (req: Request, logger: RequestLogger): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const limited = await enforceRateLimit(req, { bucket: "search-patents", limit: 180, windowSeconds: 300 });
  if (limited) return limited;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return new Response(
        JSON.stringify({ success: false, error: "잘못된 요청입니다." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const { keyword } = body;
    const fieldId = isTechnologyFieldId(body.fieldId) ? body.fieldId : null;

    if (!keyword || typeof keyword !== "string" || keyword.trim().length < 1) {
      return new Response(
        JSON.stringify({ success: false, error: "검색어를 1자 이상 입력해주세요." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (keyword.length > 200) {
      return new Response(
        JSON.stringify({ success: false, error: "검색어는 200자 이내로 입력해주세요." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Allow broader character set for natural language queries
    if (!/^[\w\s가-힣ㄱ-ㅎㅏ-ㅣ\-(),.?!~·]+$/u.test(keyword.trim())) {
      return new Response(
        JSON.stringify({ success: false, error: "검색어에 허용되지 않는 문자가 포함되어 있습니다." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Try site_settings first, then env
    const KIPRIS_API_KEY = await resolveKiprisKey();
    if (!KIPRIS_API_KEY) {
      logger.error("config.missing", { setting: "KIPRIS_API_KEY" });
      return new Response(
        JSON.stringify({ success: false, error: "서비스 일시적 오류입니다. 잠시 후 다시 시도해주세요." }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    logger.info("search.query", { queryLength: keyword.trim().length, words: keyword.trim().split(/\s+/).length, fieldId });

    // === In-memory short-term cache (per-instance) ===
    // Reduces KIPRIS load and latency for repeated searches within a few minutes.
    const cacheKey = `${fieldId ? `field:${fieldId}:` : ""}${keyword.trim().toLowerCase()}`;
    const cached = SEARCH_CACHE.get(cacheKey);
    if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL_MS) {
      logger.info("cache.hit", { ageMs: Date.now() - cached.at });
      return new Response(JSON.stringify(cached.payload), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    logger.info("cache.miss", { fieldId });

    // The same search already running on this instance (double submit, browser retry):
    // join it instead of sending the same KIPRIS fan-out again.
    const running = IN_FLIGHT.get(cacheKey);
    if (running) {
      logger.info("search.joined", { fieldId });
      return (await running).clone();
    }
    const budget = createSearchBudget(fieldId ? FIELD_SEARCH_BUDGET_MS : SEARCH_BUDGET_MS);
    const work = (async (): Promise<Response> => {

    // Determine if this is a natural language query and extract keywords
    const rawInput = keyword.trim();
    let searchKeywords: string[] = [];
    let isNLQuery = false;
    let aiIntent = "";

    // ▼ Perf: the AI planning (keyword extraction + query refinement) runs in the
    // background while stage-1 KIPRIS search fires immediately on the raw input.
    // Previously these two AI calls ran sequentially *before* any network search,
    // adding up to ~15s of dead time to every query.
    const planPromise: Promise<{ queries: string[]; corrected?: string; must: string[]; should: string[]; synonyms: Record<string, string[]> }> = (async () => {
      if (fieldId) return { queries: [rawInput], must: [], should: [], synonyms: {} };
      if (isNaturalLanguageQuery(rawInput)) {
        isNLQuery = true;
        const extraction = await extractKeywordsWithAI(rawInput);
        searchKeywords = sanitizeNlTerms(extraction.keywords);
        aiIntent = extraction.originalIntent;
      } else {
        const words = rawInput.split(/\s+/).filter((w: string) => w.length > 0);
        searchKeywords = words.length > 0 ? words : [rawInput];
      }

      const aiPlan = await recommendQueriesWithAI(rawInput, searchKeywords, isNLQuery);
      const refined = isNLQuery ? preserveNegativeNeed(rawInput, aiPlan) : aiPlan;
      if (refined !== aiPlan) searchKeywords = refined.must;
      let recommendedQueries = refined.queries;
      if (!recommendedQueries || recommendedQueries.length === 0) {
        const fb: string[] = [];
        if (searchKeywords.length > 1) fb.push(searchKeywords.join("*"));
        for (const k of searchKeywords) fb.push(k);
        recommendedQueries = Array.from(new Set(fb));
      }
      return { queries: recommendedQueries, corrected: refined.corrected, must: refined.must || [], should: refined.should || [], synonyms: refined.synonyms || {} };
    })().catch(() => ({ queries: [rawInput] as string[], corrected: undefined, must: [] as string[], should: [] as string[], synonyms: {} as Record<string, string[]> }));

    // 특허 파싱 헬퍼
    const parsePatentsFromXml = (searchText: string, orgName: string): KeywordSearchResult[] => {
      const patents: KeywordSearchResult[] = [];
      let itemMatches = [...searchText.matchAll(/<item>([\s\S]*?)<\/item>/g)];
      if (itemMatches.length === 0) {
        itemMatches = [...searchText.matchAll(/<PatentUtilityInfo>([\s\S]*?)<\/PatentUtilityInfo>/g)];
      }

      for (const match of itemMatches) {
        const itemXml = match[1];
        const getField = (field: string): string | undefined => {
          const cdataMatch = itemXml.match(new RegExp(`<${field}><!\\[CDATA\\[([^\\]]*?)\\]\\]><\\/${field}>`, 'i'));
          if (cdataMatch) return cdataMatch[1].trim();
          const simpleMatch = itemXml.match(new RegExp(`<${field}>([^<]*)<\\/${field}>`, 'i'));
          return simpleMatch ? simpleMatch[1].trim() : undefined;
        };

        const applicationNumber = getField("applicationNumber") || "";
        const registrationNumber = getField("registerNumber") || getField("registrationNumber") || "";
        const inventionTitle = getField("inventionTitle") || "";
        const applicationDate = getField("applicationDate") || "";
        const openDate = getField("openDate") || "";
        const publicationDate = getField("publicationDate") || "";
        const registerDate = getField("registerDate") || "";
        const applicant = getField("applicant") || "";
        const astrtCont = getField("astrtCont") || "";
        const drawing = getField("bigDrawing") || getField("drawing") || "";
        const inventors = getField("inventorName") || getField("inventor") || "";
        const ipc = getField("ipcNumber") || "";
        const registerStatus = getField("registerStatus") || getField("registrationStatus") || "";

        // 거절/소멸 등 무효 상태 특허 제외
        if (registerStatus && EXCLUDED_STATUS.test(registerStatus)) continue;

        let patentId = "";
        let displayNumber = "";

        if (registrationNumber && registrationNumber.length >= 7) {
          const cleanNum = registrationNumber.replace(/[^0-9]/g, "");
          // Preserve original prefix: 10 = 특허, 20 = 실용신안
          const prefix = (cleanNum.length >= 9 && (cleanNum.startsWith("10") || cleanNum.startsWith("20")))
            ? cleanNum.slice(0, 2)
            : "10";
          if (cleanNum.length >= 9 && (cleanNum.startsWith("10") || cleanNum.startsWith("20"))) {
            displayNumber = `${prefix}-${cleanNum.slice(2, 9)}`;
          } else if (cleanNum.length >= 7) {
            displayNumber = `${prefix}-${cleanNum.slice(-7)}`;
          }
          patentId = displayNumber;
        } else if (applicationNumber && applicationNumber.length >= 7) {
          const cleanNum = applicationNumber.replace(/[^0-9]/g, "");
          const prefix = (cleanNum.startsWith("10") || cleanNum.startsWith("20"))
            ? cleanNum.slice(0, 2)
            : "10";
          if (cleanNum.length === 13 && (cleanNum.startsWith("10") || cleanNum.startsWith("20"))) {
            displayNumber = `${prefix}-${cleanNum.slice(2, 6)}-${cleanNum.slice(6)}`;
          } else if (cleanNum.length > 13 && (cleanNum.startsWith("10") || cleanNum.startsWith("20"))) {
            displayNumber = `${prefix}-${cleanNum.slice(2, 6)}-${cleanNum.slice(6, 13)}`;
          } else if (cleanNum.length >= 11) {
            displayNumber = `${prefix}-${cleanNum.slice(0, 4)}-${cleanNum.slice(4, 11)}`;
          } else {
            displayNumber = `${prefix}-${cleanNum}`;
          }
          patentId = displayNumber;
        }

        if (!patentId || !inventionTitle) continue;

        patents.push({
          patentId,
          title: inventionTitle,
          titleKo: inventionTitle,
          applicant,
          assignee: applicant,
          applicationDate: applicationDate ? formatDate(applicationDate) : undefined,
          publicationDate: openDate ? formatDate(openDate) : (publicationDate ? formatDate(publicationDate) : (registerDate ? formatDate(registerDate) : undefined)),
          applicationNumber,
          registrationNumber,
          snippet: astrtCont ? astrtCont.substring(0, 200) + (astrtCont.length > 200 ? "..." : "") : undefined,
          thumbnail: drawing || undefined,
          inventors: inventors || undefined,
          organizationName: orgName,
          ipc: ipc || undefined,
        });
      }
      return patents;
    };

    const rawTrim = rawInput.trim();

    // KIPRIS 호출 통계 — 요청마다 수십 건이 나가므로 건별이 아니라 요청 끝에 한 줄로 기록한다.
    const kiprisStats = { calls: 0, failed: 0, upstreamErrors: 0, hits: 0, slowestMs: 0, statuses: {} as Record<string, number> };

    // KIPRIS 단일 요청 (title 또는 abstract 검색)
    const kiprisSearch = async (
      kw: string,
      org: { id: string; name: string },
      field: "title" | "abstract" | "inventor"
    ): Promise<KeywordSearchResult[]> => {
      try {
        const url = new URL("https://plus.kipris.or.kr/kipo-api/kipi/patUtiModInfoSearchSevice/getAdvancedSearch");
        url.searchParams.set("ServiceKey", KIPRIS_API_KEY);
        url.searchParams.set("inventionTitle", field === "title" ? kw : "");
        url.searchParams.set("astrtCont", field === "abstract" ? kw : "");
        url.searchParams.set("inventors", field === "inventor" ? kw : "");
        // Use the organization NAME (not the applicant-code) for the applicant filter.
        // KIPRIS's applicant-code lookup silently misses some filings that are recorded
        // under legal-name variants like "대한민국(농촌진흥청장)" (e.g. 10-2012-0131498),
        // whereas the name-based match reliably covers all variants.
        url.searchParams.set("applicant", org.name);
        url.searchParams.set("pageNo", "1");
        url.searchParams.set("numOfRows", "50");
        url.searchParams.set("sortSpec", "AD");
        url.searchParams.set("descSort", "true");
        url.searchParams.set("patent", "true");
        url.searchParams.set("utility", "true");
        // Out of time, or KIPRIS has not answered a single call: do not queue more work.
        if (!budget.canStart()) {
          budget.skip();
          return [];
        }
        kiprisStats.calls++;
        const sentAt = Date.now();
        const { status, text } = await patentPage([org.name, field, kw], async () => {
          try {
            return await fetchWithTimeout(url.toString(), {}, budget.attemptMs());
          } catch (e) {
            if (!budget.canRetry()) throw e;
            await new Promise((r) => setTimeout(r, 300));
            return await fetchWithTimeout(url.toString(), {}, budget.attemptMs());
          }
        });
        kiprisStats.slowestMs = Math.max(kiprisStats.slowestMs, Date.now() - sentAt);
        kiprisStats.statuses[status] = (kiprisStats.statuses[status] ?? 0) + 1;
        if (status === 200 && usablePatentXml(text)) {
          const parsed = parsePatentsFromXml(text, org.name);
          kiprisStats.hits += parsed.length;
          budget.record(true);
          return parsed;
        }
        kiprisStats.upstreamErrors++;
        budget.record(false);
      } catch (e) {
        kiprisStats.failed++;
        budget.record(false);
        logger.warn("kipris.search.error", { field, org: org.name, error: e });
      }
      return [];
    };

    // ▼ Stability/Perf: tiered fan-out with early termination
    // 1) Title search for the top query across all orgs (parallel)
    // 2) If insufficient, broaden to remaining queries (title-only)
    // 3) If still insufficient, fall back to abstract on the top query
    // This caps worst-case requests well below the previous N×6×2 pattern.
    const EARLY_EXIT_HITS = 20;
    const MAX_QUERIES = 5;
    const allPatents: KeywordSearchResult[] = [];
    const seenIds = new Set<string>();
    const collect = (arr: KeywordSearchResult[]) => {
      for (const p of arr) {
        if (!seenIds.has(p.patentId)) {
          seenIds.add(p.patentId);
          allPatents.push(p);
        }
      }
    };

    // Field mode (treemap tile): search every broad term of the field, then keep
    // patents whose primary IPC maps to that field so results match the tile's statistics.
    if (fieldId) {
      const terms = FIELD_SEARCH_TERMS[fieldId] ?? [rawTrim];
      const tasks: Array<() => Promise<KeywordSearchResult[]>> = [];
      for (const term of terms) for (const org of AGRI_ORGANIZATIONS) tasks.push(() => kiprisSearch(term, org, "title"));
      for (const term of terms.slice(0, 3)) for (const org of AGRI_ORGANIZATIONS) tasks.push(() => kiprisSearch(term, org, "abstract"));
      await runPool(tasks, collect);
      const matched = allPatents.filter(p => p.ipc && classifyTechnology(p.ipc) === fieldId);
      const unknown = allPatents.filter(p => !p.ipc);
      const relevant = [...matched, ...(matched.length < 10 ? unknown : [])]
        .sort((a, b) => (b.applicationDate || "").localeCompare(a.applicationDate || ""));
      logger.info("search.done", { mode: "field", fieldId, matched: matched.length, candidates: allPatents.length, kipris: kiprisStats, searchMs: budget.elapsed(), skipped: budget.stats.skipped });
      const outcome = lookupOutcome(kiprisStats.calls, kiprisStats.failed + kiprisStats.upstreamErrors, budget.stats.skipped > 0);
      const payload = { ...outcome, patents: relevant.slice(0, 100), keyword: keyword.trim(), totalCount: relevant.length, recommendedQueries: terms, fieldId };
      if (outcome.success && !outcome.partial && relevant.length > 0) SEARCH_CACHE.set(cacheKey, { at: Date.now(), payload });
      return new Response(JSON.stringify(payload), { status: lookupStatus(outcome), headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Stage 1: raw input × all orgs (title) — fired immediately, before the AI plan
    // resolves, so the KIPRIS round-trip overlaps the model latency.
    const stage1Promise = rawTrim
      ? Promise.all(AGRI_ORGANIZATIONS.map(org => kiprisSearch(rawTrim, org, "title")))
      : Promise.resolve([] as KeywordSearchResult[][]);

    // Stage 1b: inventor-name search — if the raw input looks like a Korean personal name
    // (2-4 hangul chars, or space-separated hangul names), also query the `inventors` field.
    if (isPersonName(rawInput)) {
      logger.info("search.inventor", { queryLength: rawInput.length });
      const stageInv = await Promise.all(
        AGRI_ORGANIZATIONS.map(org => kiprisSearch(rawInput, org, "inventor")),
      );
      stageInv.forEach(collect);
    }

    (await stage1Promise).forEach(collect);

    // Resolve the AI query plan (already in flight during stage 1).
    const plan = await planPromise;
    const recommendedQueries = plan.queries;
    const correctedInput = plan.corrected;

    // 띄어쓰기 변형 보정: KIPRIS 제목 검색은 문자열을 그대로 매칭하므로
    // "스마트팜"으로는 "스마트 팜" 표기의 특허가 잡히지 않는다.
    // 붙여쓴 한글 복합어는 AND(`*`) 분할형을, 띄어쓴 입력은 붙여쓴 형태를 함께 시도한다.
    const spacingVariants = (input: string): string[] => {
      const t = input.trim();
      if (!t) return [];
      const out: string[] = [];
      if (/\s/.test(t)) {
        const parts = t.split(/\s+/).filter(Boolean);
        if (parts.every(p => /^[가-힣]+$/.test(p))) {
          out.push(parts.join(""));
          if (parts.length > 1) out.push(parts.join("*"));
        }
      } else if (/^[가-힣]{3,10}$/.test(t)) {
        // 뒤쪽 분할(예: "스마트*팜")이 복합어 경계일 확률이 높아 우선 시도
        for (let i = t.length - 1; i >= 2; i--) {
          out.push(`${t.slice(0, i)}*${t.slice(i)}`);
        }
      }
      return out.slice(0, 3);
    };
    // 문장형 입력은 원문 띄어쓰기 변형("딸기*저장기간*늘리고*싶음")이 의미가 없으므로
    // AI가 뽑은 핵심어 조합만 사용한다.
    const variantQueries = isNLQuery ? [] : Array.from(
      new Set([...spacingVariants(rawTrim), ...(correctedInput ? spacingVariants(correctedInput) : [])]),
    );

    // 복합어 앞부분(예: "스마트팜" -> "스마트")은 같은 기술군 특허를 폭넓게 회수하는
    // 재현율 보조 검색어로 사용한다. 정합도 점수에서는 보조어로만 반영된다.
    const recallTerms = isNLQuery ? [] : Array.from(
      new Set(
        [rawTrim, correctedInput || ""]
          .filter(t => t && !/\s/.test(t) && /^[가-힣]{4,10}$/.test(t))
          .flatMap(t => [t.slice(0, 3), t.slice(0, 2)]),
      ),
    );

    const uniqueQueries = Array.from(
      new Set([
        rawTrim,
        ...(correctedInput && !isNLQuery ? [correctedInput] : []),
        ...variantQueries,
        ...recommendedQueries,
        ...recallTerms,
      ].filter(Boolean)),
    ).slice(0, 10);
    const queriesToTry = uniqueQueries.slice(0, MAX_QUERIES + variantQueries.length + recallTerms.length);

    // Stage 2: remaining queries × all orgs (title), batched 6-at-a-time
    if (allPatents.length < EARLY_EXIT_HITS && queriesToTry.length > 1) {
      const tasks: Array<() => Promise<KeywordSearchResult[]>> = [];
      for (const q of queriesToTry.slice(1)) {
        for (const org of AGRI_ORGANIZATIONS) {
          tasks.push(() => kiprisSearch(q, org, "title"));
        }
      }
      await runPool(tasks, collect, () => allPatents.length < EARLY_EXIT_HITS);
    }

    // Stage 3: abstract search — title alone misses many filings where the keyword
    // only appears in the abstract/claims. Keyword mode runs it for the top 2 queries
    // when results are thin; sentence mode always runs it for the precise AI keyword
    // combinations (the raw sentence never appears in an abstract).
    const nlAbsQueries = isNLQuery ? recommendedQueries.slice(0, 2) : [];
    if (nlAbsQueries.length > 0 || (allPatents.length < EARLY_EXIT_HITS && queriesToTry.length > 0)) {
      const absQueries = nlAbsQueries.length > 0 ? nlAbsQueries : queriesToTry.slice(0, 2);
      const tasks: Array<() => Promise<KeywordSearchResult[]>> = [];
      for (const q of absQueries) {
        for (const org of AGRI_ORGANIZATIONS) {
          tasks.push(() => kiprisSearch(q, org, "abstract"));
        }
      }
      await runPool(tasks, collect, () => nlAbsQueries.length > 0 || allPatents.length < EARLY_EXIT_HITS);
    }

    // Stage 4: per-token recall net — multi-word inputs (e.g. "기능성 식품 건강")
    // are AND-matched by KIPRIS and return very few hits. Search each token
    // separately (title + abstract) so the relevance ranker has enough candidates.
    // Sentence mode uses the AI concepts instead of raw words ("늘리고", "싶음").
    const inputTokens = isNLQuery
      ? sanitizeNlTerms([...plan.must, ...plan.should, ...searchKeywords]).slice(0, 5)
      : Array.from(
        new Set(
          [rawTrim, correctedInput || ""]
            .join(" ")
            .split(/\s+/)
            .map(t => t.trim())
            .filter(t => t.length >= 2),
        ),
      ).slice(0, 4);
    if (allPatents.length < EARLY_EXIT_HITS && inputTokens.length > 1) {
      const tasks: Array<() => Promise<KeywordSearchResult[]>> = [];
      for (const t of inputTokens) {
        for (const org of AGRI_ORGANIZATIONS) {
          tasks.push(() => kiprisSearch(t, org, "title"));
        }
      }
      for (const t of inputTokens.slice(0, 2)) {
        for (const org of AGRI_ORGANIZATIONS) {
          tasks.push(() => kiprisSearch(t, org, "abstract"));
        }
      }
      await runPool(tasks, collect, () => allPatents.length < EARLY_EXIT_HITS * 2);
    }

    // Exclude patents that have exceeded the 20-year term from application date
    // (patents expire 20 years after filing; those are no longer enforceable).
    const now = Date.now();
    const TWENTY_YEARS_MS = 20 * 365.25 * 24 * 60 * 60 * 1000;
    const parseKrDate = (s?: string): number | null => {
      if (!s) return null;
      const digits = s.replace(/[^0-9]/g, "");
      if (digits.length < 8) return null;
      const y = Number(digits.slice(0, 4));
      const m = Number(digits.slice(4, 6)) - 1;
      const d = Number(digits.slice(6, 8));
      if (!y || Number.isNaN(m) || !d) return null;
      const t = Date.UTC(y, m, d);
      return Number.isFinite(t) ? t : null;
    };
    const activePatents = allPatents.filter((p) => {
      // Prefer explicit application date; fall back to applicationNumber year (YYYY in positions 2-6 of 13-digit AN).
      let appMs = parseKrDate(p.applicationDate);
      if (appMs === null && p.applicationNumber) {
        const digits = p.applicationNumber.replace(/[^0-9]/g, "");
        if (digits.length >= 6) {
          const y = Number(digits.slice(2, 6));
          if (y >= 1970 && y <= 2100) appMs = Date.UTC(y, 0, 1);
        }
      }
      if (appMs === null) return true; // unknown date -> keep
      return now - appMs < TWENTY_YEARS_MS;
    });
    const expiredCount = allPatents.length - activePatents.length;

    // ── Relevance filter ──────────────────────────────────────────────
    // Broadened queries (synonyms, abstract fallback, single-term safety nets)
    // can surface patents that have nothing to do with the user's input
    // (e.g. "무알콜" matching an abstract that merely mentions "알코올").
    // Score every hit against the original input and drop the non-matches.
    const normalize = (s: string) =>
      (s || "")
        .toLowerCase()
        .replace(/[\s·・.,()\[\]{}<>"'`~!?:;/\\|-]/g, "")
        // spelling variants
        .replace(/알코올/g, "알콜")
        // "무알콜" 계열만 동일어 처리 (의학용어 "비알콜성"은 별개 개념이므로 제외)
        .replace(/논알콜|무알콜성/g, "무알콜");

    // 다어절 입력("기능성 식품 건강")은 붙여쓴 원문이 제목에 그대로 나올 일이
    // 거의 없으므로, 개별 어절도 핵심어로 함께 평가해 후보가 과도하게 잘리지 않게 한다.
    const coreTerms = Array.from(
      new Set(
        [rawInput, correctedInput || "", ...inputTokens, ...plan.must]
          .map(t => normalize(t))
          .filter(t => t.length >= 2),
      ),
    );
    const synTerms = Array.from(
      new Set(
        [...plan.should, ...recallTerms]
          .map(t => normalize(t))
          .filter(t => t.length >= 2 && !coreTerms.includes(t)),
      ),
    );

    const rawNorm = normalize(correctedInput || rawInput);

    // 검색 의도를 좁히지 못하는 일반 특허 상용어 (가중치 축소용)
    const GENERIC_TERMS = [
      "제조방법", "제조", "방법", "조성물", "용도", "이용", "장치", "시스템",
      "물질", "성분", "기술", "개발", "제품", "사용", "포함", "관한",
    ].map(t => normalize(t));

    const countOcc = (hay: string, needle: string): number => {
      if (!needle) return 0;
      let n = 0, i = 0;
      while ((i = hay.indexOf(needle, i)) !== -1) { n++; i += needle.length; }
      return n;
    };

    // ── IDF 가중치: 후보 전체에 흔한 단어는 변별력이 없으므로 감점 ─────────
    const docsFor = (t: string) =>
      activePatents.reduce((n, p) => {
        const hay = normalize(`${p.titleKo || p.title || ""} ${p.snippet || ""}`);
        return hay.includes(t) ? n + 1 : n;
      }, 0);
    const N = Math.max(activePatents.length, 1);
    const weightOf = new Map<string, number>();
    for (const t of [...coreTerms, ...synTerms]) {
      const df = Math.max(docsFor(t), 1);
      // 흔할수록 0에 수렴, 희소할수록 1에 수렴
      let w = Math.log(N / df) / Math.log(N + 1);
      w = Math.max(0.15, Math.min(1, w));
      if (GENERIC_TERMS.includes(t)) w *= 0.35;
      if (t.length <= 2) w *= 0.8; // 2글자 단어는 다른 낱말에 우연히 포함되기 쉬움
      weightOf.set(t, w);
    }

    const scoreOf = (p: KeywordSearchResult): number => {
      const title = normalize(p.titleKo || p.title || "");
      const abs = normalize(p.snippet || "");
      let best = 0;
      let titleHits = 0;
      let absHits = 0;
      let weighted = 0;
      for (const t of coreTerms) {
        const w = weightOf.get(t) ?? 0.5;
        if (title.includes(t)) {
          titleHits++;
          weighted += w;
          best = Math.max(best, 3);
        } else if (abs.includes(t)) {
          absHits++;
          weighted += w * 0.4;
          best = Math.max(best, 2);
        }
      }
      if (best === 0) {
        for (const t of synTerms) {
          if (title.includes(t)) best = Math.max(best, 1.5);
          else if (abs.includes(t)) best = Math.max(best, 1);
        }
        return best;
      }

      // ── Fine-grained ranking within the same tier ────────────────────
      let bonus = 0;
      // 입력어 원문이 제목에 그대로 등장하면 가장 강한 신호
      if (rawNorm && title.includes(rawNorm)) {
        bonus += 0.8;
        // 제목 앞쪽에 등장할수록 주제어일 가능성이 높음
        const pos = title.indexOf(rawNorm) / Math.max(title.length, 1);
        bonus += (1 - pos) * 0.3;
      }
      // 핵심어 커버리지(여러 핵심어가 동시에 걸릴수록 정합)
      if (coreTerms.length > 0) {
        bonus += ((titleHits + absHits * 0.4) / coreTerms.length) * 0.6;
      }
      // 변별력 있는(희소한) 핵심어에 걸린 경우 가산
      if (coreTerms.length > 0) {
        bonus += Math.min(weighted / coreTerms.length, 1) * 0.5;
      }
      // 보조어(동의어)까지 함께 걸리면 주제 정합성이 높음
      let synHits = 0;
      for (const t of synTerms) if (title.includes(t) || abs.includes(t)) synHits++;
      if (synTerms.length > 0) bonus += Math.min(synHits / synTerms.length, 1) * 0.3;
      // 초록 내 반복 언급 = 주제로 다루고 있음 (스치듯 1회 언급과 구분)
      let absFreq = 0;
      for (const t of coreTerms) absFreq += countOcc(abs, t);
      bonus += Math.min(absFreq, 5) * 0.06;
      // 제목이 짧고 핵심어가 차지하는 비중이 클수록 초점이 명확
      if (titleHits > 0 && title.length > 0 && rawNorm) {
        bonus += Math.min(rawNorm.length / title.length, 0.5) * 0.4;
      }
      // 제목/초록이 비어 신뢰할 수 없는 레코드는 소폭 감점
      if (!title || !abs) bonus -= 0.3;
      return best + Math.max(-0.3, Math.min(bonus, 1.9));
    };

    let relevant = activePatents;
    // 문장형 검색: 대화체 어절이 아니라 AI가 뽑은 핵심 개념을 몇 개 충족하는지로 순위를 매긴다.
    const conceptGroups = isNLQuery ? buildConceptGroups(plan.must, plan.should, searchKeywords, plan.synonyms) : [];
    if (conceptGroups.length > 0) {
      relevant = rankNaturalLanguage(activePatents, conceptGroups);
    } else if (coreTerms.length > 0 || synTerms.length > 0) {
      const scored = activePatents
        .map(p => ({ p, s: scoreOf(p) }))
        // 동의어가 초록에만 스치듯 등장하는 경우(1점)는 오탐이 많아 제외
        .filter(x => x.s >= 1.5)
        .sort((a, b) => b.s - a.s);
      if (scored.length > 0) {
        // If any result matches a core term, discard synonym-only matches.
        const hasCore = scored.some(x => x.s >= 2);
        let kept = scored.filter(x => (hasCore ? x.s >= 2 : true));
        // 상위 결과 대비 지나치게 낮은 점수(=약한 매칭)는 신뢰도가 낮아 제외
        if (kept.length > 0) {
          const topScore = kept[0].s;
          if (topScore >= 3) {
            const floor = Math.max(2, topScore - 1.6);
            const strong = kept.filter(x => x.s >= floor);
            // 과도한 축소 방지: 최소 5건은 유지
            if (strong.length >= Math.min(5, kept.length)) kept = strong;
          }
        }
        // 핵심어 정확 일치 결과가 너무 적으면(복합어·신조어 검색) 같은 기술군의
        // 보조어 일치 결과를 뒤에 덧붙여 최소한의 탐색 폭을 확보한다.
        if (kept.length < 10) {
          const keptSet = new Set(kept.map(x => x.p.patentId));
          const extra = scored.filter(x => !keptSet.has(x.p.patentId)).slice(0, 30 - kept.length);
          kept = [...kept, ...extra];
        }
        relevant = kept.map(x => x.p);
      } else {
        relevant = [];
      }
    }

    const topPatents = relevant.slice(0, 100);
    logger.info("search.done", {
      mode: isNLQuery ? "sentence" : "keyword",
      queries: uniqueQueries.length,
      corrected: Boolean(correctedInput && correctedInput !== rawInput),
      conceptGroups: conceptGroups.length,
      candidates: allPatents.length,
      expired: expiredCount,
      relevant: relevant.length,
      returned: topPatents.length,
      kipris: kiprisStats,
      searchMs: budget.elapsed(),
      skipped: budget.stats.skipped,
    });

    const outcome = lookupOutcome(kiprisStats.calls, kiprisStats.failed + kiprisStats.upstreamErrors, budget.stats.skipped > 0);
    const payload = {
      ...outcome,
      patents: topPatents,
      keyword: keyword.trim(),
      totalCount: relevant.length,
      expiredExcluded: expiredCount,
      recommendedQueries: uniqueQueries,
      ...(correctedInput && correctedInput !== rawInput ? { correctedInput } : {}),
      mustKeywords: plan.must,
      shouldKeywords: plan.should,
      ...(isNLQuery ? {
        isNaturalLanguage: true,
        extractedKeywords: searchKeywords,
        intent: aiIntent,
        // Report-only: how many retrieved (active) patents the relevance filter above dropped.
        droppedByRelevance: Math.max(0, activePatents.length - relevant.length),
      } : {}),
    };

    // Cache only successful, non-empty responses
    if (outcome.success && !outcome.partial && topPatents.length > 0) {
      SEARCH_CACHE.set(cacheKey, { at: Date.now(), payload });
      // Bound cache size to avoid memory growth
      if (SEARCH_CACHE.size > 200) {
        const oldestKey = SEARCH_CACHE.keys().next().value;
        if (oldestKey) SEARCH_CACHE.delete(oldestKey);
      }
    }

    return new Response(JSON.stringify(payload), {
      status: lookupStatus(outcome),
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
    })();
    IN_FLIGHT.set(cacheKey, work);
    try {
      return (await work).clone();
    } finally {
      if (IN_FLIGHT.get(cacheKey) === work) IN_FLIGHT.delete(cacheKey);
    }
  } catch (error) {
    logger.error("request.error", { error });
    return new Response(
      JSON.stringify({ success: false, error: "서버 오류가 발생했습니다. 잠시 후 다시 시도해주세요." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}));

// Per-instance LRU-ish cache for search responses (15 minutes)
const SEARCH_CACHE_TTL_MS = 15 * 60 * 1000;
const SEARCH_CACHE = new Map<string, { at: number; payload: unknown }>();
/** Searches currently running on this instance, by cache key. Bodies stay unread; callers get a clone. */
const IN_FLIGHT = new Map<string, Promise<Response>>();

// 날짜 포맷팅: 20231015 -> 2023.10.15
function formatDate(dateStr: string): string {
  if (!dateStr || dateStr.length !== 8) return dateStr;
  return `${dateStr.slice(0, 4)}.${dateStr.slice(4, 6)}.${dateStr.slice(6, 8)}`;
}
