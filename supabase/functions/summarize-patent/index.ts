import { AI_GATEWAY_URL, aiModel } from "../_shared/aiConfig.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { corsHeaders } from "../_shared/cors.ts";
import { enforceRateLimit } from "../_shared/rateLimit.ts";
import { supabaseAdmin } from "../_shared/supabaseAdmin.ts";
import { loadServerPatentData } from "../_shared/patentSource.ts";
import { claimToRef, currentSeoulYear, extractGlobalClaims, extractMarketClaims, formatKrwEok, formatUsdEok, hasRequiredMarketFigures, isTrustedRef, isUsableRef, pickTrustedRef, reconcileMarketSection, refStatus, type MarketClaim, type MarketRef } from "./marketConsistency.ts";
import { fetchKosisRef, findSeries } from "./kosis.ts";
import { buildExpansionInstruction, buildSectionBalanceInstruction, findShortSections, mergeToppedUpSections , finishedShortSections, TOP_UP_GRACE_MS } from "./sectionBalance.ts";
import { stripUnsupportedEffectFigures } from "./summaryGrounding.ts";
import { APPLICATION_GROUNDING_INSTRUCTION, cacheApplicationEvidence, groundApplications, readApplicationEvidence } from "./applicationGrounding.ts";
import { BOLD_RULES, countBoldBySection, tidyBold } from "./boldPolicy.ts";
import { loadAnalysisCases, recordAnalysisCase } from "../_shared/analysisCases.ts";
import { CASE_POLICY_VERSION } from "../_shared/analysisCasePolicy.ts";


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

async function callAISummaryCompletions(
  payload: Record<string, unknown> & { model: string },
  init: { signal?: AbortSignal } = {},
): Promise<Response> {
  // Summaries are long and streamed. Personal Gemini's non-streaming summary path
  // routinely exceeded the 8s timeout and aborted mid-flight. Route summary requests
  // directly to the Lovable AI Gateway with streaming enabled — far more reliable.
  const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
  return await fetch(AI_GATEWAY_URL, {
    method: "POST",
    signal: init.signal,
    headers: {
      "Lovable-API-Key": LOVABLE_API_KEY ?? "",
      "X-Lovable-AIG-SDK": "edge-fetch",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

// AbortController-based timeout for fetch
async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 60000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

interface PatentData {
  title?: string;
  abstract?: string;
  inventors?: string[];
  assignee?: string;
  filingDate?: string;
  publicationDate?: string;
  claims?: string[];
  patentNumber?: string;
  applicationNumber?: string;
  classifications?: string[];
  description?: string;
}

// 같은 시장은 항상 같은 기준값·CAGR·전망값으로 표기되도록 표준값 테이블(market_reference)로 통일하고,
// 공식(KOSIS)·관리자 승인값이 아닌 수치에는 기관명 대신 "(AI 추정치)"를 단다.
const MARKET_SECTION_RE = /(##\s*관련시장\s*동향[^\n]*\n)([\s\S]*?)(?=\n##\s|$)/;
type StoredMarketRef = MarketRef & { created_at?: string };

function normalizeRef(row: StoredMarketRef): StoredMarketRef {
  return { ...row, base_year: Number(row.base_year), base_value_eok: Number(row.base_value_eok), cagr: Number(row.cagr), status: refStatus(row) };
}

async function loadRefs(keys: string[]): Promise<Map<string, StoredMarketRef>> {
  const map = new Map<string, StoredMarketRef>();
  if (!keys.length) return map;
  const { data, error } = await supabaseAdmin().from("market_reference").select("*").in("market_key", keys);
  if (error) throw error;
  for (const row of (data || []) as StoredMarketRef[]) map.set(row.market_key, normalizeRef(row));
  return map;
}

// 처음 나온 AI 시장값은 '검증 전(ai_pending)'으로만 저장한다(출처 없음). 같은 시장이 다시 나오면 같은 수치를 쓰게 하는 용도이며
// 공식값으로 승격되지 않는다. 동시에 다른 요청이 먼저 저장했으면 그 값을 쓴다.
async function registerPendingRef(claim: MarketClaim): Promise<StoredMarketRef | null> {
  const fresh = claimToRef(claim);
  if (!fresh) return null;
  const supabase = supabaseAdmin();
  const { error } = await supabase.from("market_reference").insert({ ...fresh, status: "ai_pending", source: null });
  if (error) {
    const { data: again } = await supabase.from("market_reference").select("*").eq("market_key", claim.key).maybeSingle();
    return again ? normalizeRef(again as StoredMarketRef) : fresh;
  }
  console.log(`[MARKET-REF] pending ${claim.key} ${claim.baseYear} ${claim.baseEok} CAGR ${claim.cagr}%`);
  return fresh;
}

// 국가통계(KOSIS)에 등록된 국내 시장이면 공식 통계값을 우선 사용한다(30일마다 갱신).
async function refreshKosisRef(claim: MarketClaim, ref: StoredMarketRef | undefined): Promise<StoredMarketRef | undefined> {
  const series = findSeries(claim.key);
  const kosisKey = Deno.env.get("KOSIS_SERVICE_KEY");
  if (!series || !kosisKey) return ref;
  const stale = !ref || refStatus(ref) !== "official" ||
    (ref.created_at && Date.now() - new Date(ref.created_at).getTime() > 30 * 86400_000);
  if (!stale) return ref;
  const official = await fetchKosisRef(claim.key, series, kosisKey);
  if (!official) return ref;
  const now = new Date().toISOString();
  await supabaseAdmin().from("market_reference").upsert({ ...official, status: "official", verified_at: now, created_at: now }, { onConflict: "market_key" });
  console.log(`[MARKET-REF] KOSIS ${claim.key} ${official.base_year} ${official.base_value_eok}억 CAGR ${official.cagr}%`);
  return normalizeRef({ ...official, status: "official", verified_at: now, created_at: now });
}

// 공식·승인 표준값 전체 (키가 다르게 저장된 같은 시장을 시장명·통계표로 찾을 때 쓴다)
async function loadTrustedRefs(): Promise<MarketRef[]> {
  const { data, error } = await supabaseAdmin().from("market_reference").select("*").limit(500);
  if (error) throw error;
  return ((data || []) as StoredMarketRef[]).map(normalizeRef).filter(isTrustedRef);
}
// 두 시장 키가 같은 KOSIS 통계표·분류를 쓰는가
const sameSeries = (a: string, b: string) => { const s = findSeries(a); return !!s && s === findSeries(b); };

async function resolveMarketRefs(section: string, targetYear: number): Promise<MarketRef[]> {
  const domestic = extractMarketClaims(section, targetYear);
  const global = extractGlobalClaims(section, targetYear);
  if (!domestic.length && !global.length) return [];
  const [refs, trusted] = await Promise.all([
    loadRefs([...domestic, ...global].map((c) => c.key)),
    loadTrustedRefs().catch((e) => { console.error("[MARKET-REF] trusted load", e); return [] as MarketRef[]; }),
  ]);
  for (const claim of domestic) {
    let ref: MarketRef | undefined = await refreshKosisRef(claim, refs.get(claim.key));
    // KOSIS 갱신이 실패했거나 같은 키에 검증 전 값만 있어도, 같은 시장의 공식·승인값이 있으면 그 값을 쓴다
    ref = pickTrustedRef(claim.key, ref, trusted, sameSeries);
    if (!ref) ref = (await registerPendingRef(claim)) ?? undefined;
    if (ref) refs.set(claim.key, ref as StoredMarketRef);
  }
  for (const claim of global) {
    const picked = pickTrustedRef(claim.key, refs.get(claim.key), trusted);
    if (picked) { refs.set(claim.key, picked as StoredMarketRef); continue; }
    const ref = await registerPendingRef(claim);
    if (ref) refs.set(claim.key, ref);
  }
  return [...refs.values()];
}

async function unifyMarketFigures(content: string): Promise<string> {
  const m = content.match(MARKET_SECTION_RE);
  if (!m) return content;
  const targetYear = currentSeoulYear();
  let refs: MarketRef[] = [];
  try {
    refs = await resolveMarketRefs(m[2], targetYear);
  } catch (e) {
    // 표준값을 못 읽어도 출처 표기 규칙((AI 추정치))은 그대로 적용한다.
    console.error("[MARKET-REF] error", e);
  }
  try {
    const section = reconcileMarketSection(m[2], refs, { targetYear, exempt: MARKET_FALLBACK_TEXTS });
    return content.replace(MARKET_SECTION_RE, (_x, h) => h + section);
  } catch (e) {
    console.error("[MARKET-REF] reconcile error", e);
    return content;
  }
}

// 이미 저장된 표준 시장값을 AI에게 미리 알려 처음부터 같은 시장명·수치를 쓰게 한다.
// 공식·승인값만 출처와 함께 '표준값'으로 주고, 검증 전 AI 추정값은 출처 없이 '참고용 추정치'로만 준다.
async function loadMarketRefInstruction(): Promise<string> {
  try {
    const { data } = await supabaseAdmin()
      .from("market_reference")
      .select("label, market_key, base_year, base_value_eok, cagr, source, status")
      .order("market_key")
      .limit(300);
    if (!data?.length) return "";
    const refs = (data as StoredMarketRef[]).map(normalizeRef).filter(isUsableRef);
    const line = (r: MarketRef, withSource: boolean) => {
      const usd = String(r.market_key).startsWith("글로벌");
      const amt = usd ? formatUsdEok(r.base_value_eok) : `${formatKrwEok(r.base_value_eok)} 원`;
      return `- ${r.label}: ${r.base_year}년 ${amt}, 연평균 ${r.cagr}%${withSource ? ` (출처: ${r.source})` : ""}`;
    };
    const trusted = refs.filter(isTrustedRef).slice(0, 120);
    const pending = refs.filter((r) => !isTrustedRef(r)).slice(0, 60);
    let out = "";
    if (trusted.length) {
      out += `\n\n[표준 시장값 — 최우선 준수]\n아래는 공식 통계 또는 관리자 검증을 거친 시장 표준값이다. 이 특허의 상위 시장이 아래 목록 중 하나에 해당하면 시장명을 목록과 똑같이 쓰고, 기준연도·규모·연평균 성장률·출처를 그대로 사용한다. 비슷한 이름의 새 시장을 만들지 말고 가장 가까운 목록 시장을 우선 선택한다.\n${trusted.map((r) => line(r, true)).join("\n")}`;
    }
    if (pending.length) {
      out += `\n\n[참고용 추정치(검증 전)]\n아래는 이전 요약에서 AI가 추정한 값으로 출처가 확인되지 않았다. 같은 시장을 다룰 때는 시장명과 수치를 그대로 써서 일관성을 유지하되, 이 수치에는 기관명·보고서명·발행연도 같은 출처 괄호를 절대 붙이지 말고 해당 문장 끝에 "(AI 추정치)"라고만 표기한다.\n${pending.map((r) => line(r, false)).join("\n")}`;
    }
    return out;
  } catch {
    return "";
  }
}

/** 표준 참고 문단의 첫 구절. 캐시된 요약서가 대체 문단을 썼는지 판별하는 데 쓴다. */
const MARKET_FALLBACK_MARKERS = [
  "본 기술의 상위 시장은 농업·공공안전 드론 솔루션 시장으로 정의할 수 있으며",
  "본 기술의 상위 시장은 농식품 스마트 기술 및 관련 응용 솔루션 시장으로 정의할 수 있으며",
];
export function isMarketFallbackText(content: string): boolean {
  return MARKET_FALLBACK_MARKERS.some((m) => content.includes(m));
}

// 운영자가 작성해 둔 고정 문단(공개 자료 인용). 출처 표기 보정 대상에서 제외한다.
const MARKET_FALLBACK_DRONE = `본 기술의 상위 시장은 농업·공공안전 드론 솔루션 시장으로 정의할 수 있으며, 국내 드론 산업은 2022년 약 8,406억 원에서 정부 목표 기준 2032년 약 3.9조 원 규모로 확대되는 흐름이다(국토교통부 「제2차 드론산업발전 기본계획」, 2023). 이를 2026년 현재 시점으로 환산하면 약 1.45조 원 규모에 해당하고, 2022~2032년 목표치의 내재 성장률은 연평균 약 16.6%로 추정된다(국토교통부 「제2차 드론산업발전 기본계획」, 2023). 또한 글로벌 농업용 드론 시장은 2024년 약 USD 54억 규모에서 2030년까지 연평균 약 28.6% 성장할 것으로 전망되어, 유해 생물 탐지·방제용 특수 드론의 세부 시장 확장 여지가 있다(Grand View Research 「Agriculture Drone Market Size Report」, 2024).`;
const MARKET_FALLBACK_SMART = `본 기술의 상위 시장은 농식품 스마트 기술 및 관련 응용 솔루션 시장으로 정의할 수 있으며, 국내 스마트농업 관련 시장은 2024년 약 7,000억 원 수준에서 2026년 약 9,000억 원 규모로 확대되는 흐름이다(농림축산식품부 「스마트농업 육성정책 자료」, 2024). 기준연도 시장규모에 정책 보급 확대와 민간 솔루션 도입률을 반영하면 연평균 성장률은 약 12.0% 수준으로 추정되며, 정밀 모니터링·자동화·데이터 기반 의사결정 수요가 세부 시장 성장을 견인한다(농림축산식품부 「스마트농업 육성정책 자료」, 2024). 글로벌 스마트농업 시장도 2024년 약 USD 180억 규모에서 2030년까지 연평균 약 13.4% 성장할 것으로 전망되어, 특허 기술의 응용 시장은 농가 단위 실증과 공공 보급 사업을 통해 확대될 수 있다(MarketsandMarkets 「Smart Agriculture Market Global Forecast」, 2024).`;
const MARKET_FALLBACK_TEXTS = [MARKET_FALLBACK_DRONE, MARKET_FALLBACK_SMART];

function buildMarketFallback(data: PatentData): string {
  const sourceText = `${data.title || ""} ${data.abstract || ""} ${(data.classifications || []).join(" ")}`;
  return /드론|무인\s*비행|항공영상|B64U|B64C/i.test(sourceText) ? MARKET_FALLBACK_DRONE : MARKET_FALLBACK_SMART;
}

function ensureMarketFigures(content: string, data: PatentData): string {
  if (hasRequiredMarketFigures(content)) return content;
  const fallback = buildMarketFallback(data);
  if (/##\s*관련시장\s*동향/.test(content)) {
    return content.replace(/(##\s*관련시장\s*동향[\s\S]*?)(?=\n##\s|$)/, (section) => `${section.trimEnd()}\n\n${fallback}\n`);
  }
  return `${content.trimEnd()}\n\n## 관련시장 동향\n${fallback}\n`;
}

// "관련시장 동향" 섹션의 본문(### 출처 이전)을 단일 문단으로 강제 병합한다.
function mergeMarketParagraphs(content: string): string {
  return content.replace(/(##\s*관련시장\s*동향[^\n]*\n)([\s\S]*?)(?=\n##\s|$)/, (_m: string, header: string, body: string) => {
    // 본문과 출처 블록을 분리
    const sourceIdx = body.search(/\n###\s*출처/);
    const mainPart = sourceIdx >= 0 ? body.slice(0, sourceIdx) : body;
    const tailPart = sourceIdx >= 0 ? body.slice(sourceIdx) : "";
    // 본문 내 모든 줄바꿈(빈 줄 포함)을 단일 공백으로 합쳐 한 문단으로 구성
    const merged = mainPart
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .join(" ")
      .replace(/\s{2,}/g, " ")
      .trim();
    return `${header}${merged}${tailPart ? `\n\n${tailPart.replace(/^\n+/, "")}` : "\n"}`;
  });
}

// "관련시장 동향" 섹션에서 레거시 [^N] 각주 + "### 출처" 블록을
// 본문 내 괄호 출처 표기로 변환한다. (예: "...이다[^1]" + "[^1]: A, 2024" → "...이다(A, 2024)")
// 출처 블록이 없으면 본문의 [^N]만 제거한다.
function inlineMarketCitations(content: string): string {
  return content.replace(/(##\s*관련시장\s*동향[^\n]*\n)([\s\S]*?)(?=\n##\s|$)/, (_m: string, header: string, body: string) => {
    const sourceMatch = body.match(/\n+###\s*출처[^\n]*\n([\s\S]*)$/);
    const sourcesRaw = sourceMatch ? sourceMatch[1] : "";
    const mainPart = sourceMatch ? body.slice(0, body.indexOf(sourceMatch[0])) : body;

    const sourceMap = new Map<string, string>();
    const sourceLineRe = /\[\^(\d+)\]\s*:\s*([^\n]+)/g;
    let sm: RegExpExecArray | null;
    while ((sm = sourceLineRe.exec(sourcesRaw)) !== null) {
      // 정리: 앞뒤 공백/쉼표 정돈
      const cleaned = sm[2].trim().replace(/[、,，]\s*$/, "");
      sourceMap.set(sm[1], cleaned);
    }

    // 본문의 [^N]을 (source) 로 치환. 매핑 없으면 제거.
    const newMain = mainPart.replace(/\s*\[\^(\d+)\]/g, (_full: string, n: string) => {
      const src = sourceMap.get(n);
      return src ? `(${src})` : "";
    }).replace(/\s+([.,。、])/g, "$1").replace(/\s{2,}/g, " ").trimEnd();

    return `${header}${newMain}\n`;
  });
}

// 상용화 전망에서는 권리 존속기간을 평가 근거로 서술하지 않는다.
// 생성 직후뿐 아니라 이전 캐시에도 적용해 기간 관련 문장이 다시 노출되지 않게 한다.
function stripDurationFromCommercialization(content: string): string {
  const durationPattern = /(?:특허\s*)?(?:존속|잔존|보호|권리|유효)\s*(?:기간|연한|수명)|잔여\s*(?:보호|권리)?\s*(?:기간|연수|수명)|출원(?:일)?\s*(?:후|로부터)\s*\d+\s*년|\d+\s*년\s*(?:이상\s*)?(?:남아|남았|남은|경과)|권리\s*만료|특허\s*만료|만료\s*(?:시점|예정|임박)/i;

  return content.replace(
    /(##\s*상용화\s*전망[^\n]*\n)([\s\S]*?)(?=\n##\s|$)/i,
    (_match, header: string, body: string) => {
      const sentences = body
        .replace(/\r/g, "")
        .split(/(?<=[.!?。])\s+|\n+/)
        .map((sentence) => sentence.trim())
        .filter((sentence) => sentence && !durationPattern.test(sentence));
      return `${header}${sentences.join(" ").replace(/\s{2,}/g, " ").trim()}\n`;
    },
  );
}

const getSupabaseClient = supabaseAdmin;

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const limited = await enforceRateLimit(req, { bucket: "summarize-patent", limit: 60, windowSeconds: 300 });
  if (limited) return limited;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return new Response(
        JSON.stringify({ error: "잘못된 요청입니다." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const { patentNumber, patentData, forceRegenerate } = body;

    if (!patentNumber || typeof patentNumber !== "string") {
      return new Response(
        JSON.stringify({ error: "특허 등록번호를 입력해주세요." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const trimmedPatent = patentNumber.trim();
    if (trimmedPatent.length > 50 || !/^[0-9A-Za-z가-힣\-\s제호]+$/.test(trimmedPatent)) {
      return new Response(
        JSON.stringify({ error: "유효하지 않은 특허 번호 형식입니다." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 재생성은 캐시를 건너뛰어 매번 유료 생성이 일어나므로 별도의 더 엄격한 한도를 둔다.
    if (forceRegenerate) {
      const regenLimited = await enforceRateLimit(req, { bucket: "summarize-regenerate", limit: 6, windowSeconds: 3600 });
      if (regenLimited) return regenLimited;
    }

    // 원문은 서버 캐시(patent_data_cache)에서만 읽는다. 요청 본문의 patentData는 모든 사용자가 보는
    // 공유 캐시를 오염시킬 수 있으므로 무시한다(클라이언트 호환을 위해 필드 자체는 받아들인다).
    if (patentData) console.log(`[summary] client patentData ignored for ${trimmedPatent}; using server source`);
    const requestStartedAt = Date.now();
    // 설정은 원문 조회와 동시에 읽는다(둘은 서로 의존하지 않는다).
    const settingsPromise = (async () => {
      try {
        const { data } = await getSupabaseClient()
          .from("site_settings")
          .select("key, value")
          .in("key", ["summary_ai_prompt_extra", "summary_max_tokens", "summary_section_lengths"]);
        return data;
      } catch (e) {
        console.error("Failed to read custom settings:", e);
        return null;
      }
    })();
    const pd = (await loadServerPatentData(req, trimmedPatent)) as PatentData | null;

    // 가드: 실제 특허 데이터가 없으면 AI가 가짜 요약을 만들어내므로 즉시 실패한다.
    const hasUsableData = !!(
      pd && (
        (pd.title && pd.title.trim().length > 1) ||
        (pd.abstract && pd.abstract.trim().length > 20) ||
        (Array.isArray(pd.claims) && pd.claims.some((c) => typeof c === "string" && c.trim().length > 20)) ||
        (pd.description && pd.description.trim().length > 50)
      )
    );
    if (!hasUsableData) {
      console.warn(`[summary] refused: missing patentData for ${trimmedPatent}`);
      return new Response(
        JSON.stringify({
          error: "특허 원문 데이터를 가져오지 못해 요약을 생성할 수 없습니다. 잠시 후 다시 시도해 주세요.",
        }),
        { status: 422, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Read custom prompt additions, total max tokens, model, and per-section length settings.
    let customPromptExtra = "";
    let maxTokens = 4000;
    // 긴 요약은 스트리밍 경로에서 본문이 중간에 닫히는 사례가 있어 기본 Gateway 모델의 비스트리밍 완료 후 전송으로 안정화한다.
    const summaryModel = aiModel("main");
    let sectionLengthSettings: Record<string, number> = {};
    try {
      const settings = await settingsPromise;
      if (settings) {
        for (const row of settings) {
          if (row.key === "summary_ai_prompt_extra" && row.value) customPromptExtra = row.value;
          if (row.key === "summary_max_tokens" && row.value) {
            const parsed = parseInt(row.value, 10);
            if (!isNaN(parsed) && parsed >= 500 && parsed <= 16000) maxTokens = Math.max(6000, Math.min(parsed, 12000));
          }
          if (row.key === "summary_section_lengths" && row.value) {
            try {
              const parsed = JSON.parse(row.value);
              for (const [key, value] of Object.entries(parsed)) {
                const n = Number(value);
                if (key && Number.isFinite(n)) sectionLengthSettings[key] = Math.max(1, Math.min(10, Math.round(n)));
              }
            } catch { /* ignore invalid setting */ }
          }
        }
      }
    } catch (e) {
      console.error("Failed to read custom settings:", e);
    }

    // promptVersion: bump when system prompt structure (section names, instructions) changes
    // v20: 시장 수치 신뢰 수준(공식·승인 표준값만 출처, 검증 전 값은 (AI 추정치)) + 기준연도를 올해(한국 시간)로 계산
    // v21: 원문 근거 규칙(원문에 없는 효과 수치·시험·실증 서술 금지, 직접 시장 우선, 예시 수치 제거) + 서버 원문으로 프롬프트 구성
    // v22: 비전문가도 읽기 쉬운 서술(쉬운 말·짧은 문장·용어 풀이·분류 코드 대신 분야명) — 원문의 사실·수치·성분은 그대로
    // v26: 섹션 최저 분량(SECTION_MIN_CHARS) — 미달 시 1회 보완 생성
    const promptVersion = `v29-application-source-${CASE_POLICY_VERSION}`;
    const settingsSignature = JSON.stringify({ customPromptExtra, maxTokens, aiModel: summaryModel, sectionLengthSettings, promptVersion });
    let signatureHash = 0;
    for (let i = 0; i < settingsSignature.length; i++) signatureHash = ((signatureHash << 5) - signatureHash + settingsSignature.charCodeAt(i)) | 0;
    const summaryAnalysisMode = `detailed_${Math.abs(signatureHash).toString(36)}`;
    const SUMMARY_CACHE_VERSION = "v10-nonstream";

    // 참고 사례 조회는 캐시 확인과 동시에 시작한다(저장본·새 생성 양쪽에서 쓴다).
    const casePromise = loadAnalysisCases(trimmedPatent, pd as PatentData);

    // Force regeneration only skips the cache read; the stored summary is replaced
    // after a complete new summary is generated, so public callers cannot wipe it.
    // Check cache first, scoped to settings that affect generated content.
    if (!forceRegenerate) try {
      const supabase = getSupabaseClient();
      const { data: cached } = await supabase
        .from("patent_ai_cache")
        .select("summary_content, cache_version, created_at")
        .eq("patent_number", trimmedPatent)
        .eq("analysis_mode", summaryAnalysisMode)
        .maybeSingle();

      if (cached?.summary_content && (cached.cache_version || "v1") === SUMMARY_CACHE_VERSION) {
        console.log(`[CACHE HIT] ${trimmedPatent}`);
        const evidence = readApplicationEvidence(cached.summary_content, pd);
        const content = await unifyMarketFigures(stripUnsupportedEffectFigures(stripDurationFromCommercialization(evidence.content), pd));
        // Cached output does not use other cases as input. Keep its audit off the response path.
        const audit = casePromise
          .then((context) => recordAnalysisCase(context, trimmedPatent, "summary", content, undefined, true))
          .catch(() => console.warn("[ANALYSIS CASES] cached summary audit unavailable"));
        const runtime = (globalThis as typeof globalThis & {
          EdgeRuntime?: { waitUntil(task: Promise<unknown>): void };
        }).EdgeRuntime;
        try {
          if (runtime) runtime.waitUntil(audit);
          else await audit;
        } catch {
          // Local hosts may provide a stub that cannot keep background tasks alive.
          await audit;
        }
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            // 생성 정보(모델·저장 시각·대체 문단 여부)를 먼저 보내 화면이 신뢰 표식을 그릴 수 있게 한다.
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({
              meta: { model: summaryModel, cached: true, generatedAt: cached.created_at ?? null, promptVersion, marketFallback: isMarketFallbackText(content), applications: evidence.applications, unverifiedApplications: evidence.unverified },
            })}\n\n`));
            const chunkSize = 50;
            for (let i = 0; i < content.length; i += chunkSize) {
              const chunk = content.slice(i, i + chunkSize);
              const sseData = JSON.stringify({
                choices: [{ delta: { content: chunk } }],
              });
              controller.enqueue(encoder.encode(`data: ${sseData}\n\n`));
            }
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            controller.close();
          },
        });
        return new Response(stream, {
          headers: { ...corsHeaders, "Content-Type": "text/event-stream" },
        });
      } else if (cached) {
        // 새 요약이 같은 키로 덮어쓰므로 따로 지우며 기다리지 않는다.
        console.log(`[CACHE STALE] ${trimmedPatent} version=${cached.cache_version} — regenerating`);
      }
    } catch (cacheErr) {
      console.error("Cache read error (continuing without cache):", cacheErr);
    }

    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) {
      console.error("[CONFIG] LOVABLE_API_KEY not configured");
      return new Response(
        JSON.stringify({ error: "서비스 일시적 오류입니다. 잠시 후 다시 시도해주세요." }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Build the prompt from the server-side original (pd), never from the request body: the body's
    // patentData is ignored for caching above, and a client that omits it would otherwise leave the
    // model with no source text at all (a summary invented from the number alone).
    let patentContext = "";
    if (pd) {
      const data = pd as PatentData;
      const parts: string[] = [];
      parts.push(`번호: ${data.patentNumber || data.applicationNumber || patentNumber}`);
      if (data.title) parts.push(`명칭: ${data.title}`);
      if (data.assignee) parts.push(`출원인: ${data.assignee}`);
      if (data.filingDate) parts.push(`출원일: ${data.filingDate}`);
      if (data.classifications?.length) parts.push(`IPC: ${data.classifications.slice(0, 3).join(", ")}`);
      patentContext = parts.join("\n");

      if (data.abstract) {
        patentContext += `\n\n초록:\n${data.abstract.substring(0, 750)}`;
      }
      if (data.claims) {
        const claimsArr: string[] = Array.isArray(data.claims)
          ? (data.claims as unknown as string[])
          : String(data.claims)
              .split(/\n\s*(?=청구항\s*\d+|\d+\.\s)/)
              .map((s) => s.trim())
              .filter(Boolean);
        if (claimsArr.length) {
          patentContext += `\n\n청구항:\n${claimsArr.slice(0, 8).map((c, i) => `${i + 1}. ${String(c).substring(0, 700)}`).join("\n")}`;
        }
      }
      if (data.description) {
        patentContext += `\n\n설명(일부):\n${data.description.substring(0, 1200)}`;
      }
    }

    const lengthInstruction = buildSectionBalanceInstruction(sectionLengthSettings);
    const [caseContext, sectionLengthInstruction] = await Promise.all([
      casePromise,
      loadMarketRefInstruction(),
    ]);
    const marketYear = currentSeoulYear();

    const systemPrompt = `한국 특허 기술 분석 전문가. 제공된 특허 데이터만으로 5개 섹션 보고서를 작성한다.
사용 섹션은 정확히 다음 5개이며 순서를 지킨다: ## 기술분야 / ## 발명요약 및 특징 / ## 관련시장 동향 / ## 농산업활용 가능성 / ## 상용화전망. 다른 ## 섹션 추가 금지, "특허 기본 정보"·헤더·작성일 금지.

[문체]
- 평서형 해라체만 사용: "~한다 / ~있다 / ~된다 / ~이다 / ~할 수 있다 / ~로 평가된다". "~습니다/합니다/입니다/됩니다" 등 합쇼체 절대 금지.
- 한 문장 40~70자, 한 문장에는 한 가지 내용만 쓴다. 80자를 넘으면 나눈다. 한 섹션에서 동일 종결어미 3회 연속 금지.

[쉬운 서술 — 반드시 준수]
- 독자는 특허·전공 지식이 없는 농업인·창업자·일반 국민이다. 중학생도 이해할 수 있는 말로 쓴다.
- 어려운 한자어·업계 용어는 쉬운 우리말로 쓴다(예: 시비 → 비료 주기, 부숙 → 썩혀서 익히기, 생육 → 자라는 정도, 내병성 → 병에 잘 견디는 성질). 꼭 필요한 전문용어(성분명·균주명·공정명)는 그대로 쓰되 처음 나올 때 괄호로 짧게 풀이한다.
- 국제특허분류(IPC) 코드(예: A01N 63/10)는 본문에 쓰지 않는다. 대신 "미생물 농약", "유기질 비료"처럼 분야 이름으로 쓴다.
- "~에 기여한다", "~을 도모한다", "~의 고도화" 같은 막연한 행정 문투 대신 무엇이 어떻게 좋아지는지를 구체적으로 쓴다.
- 쉽게 쓰더라도 특허의 객관적 사실은 바꾸지 않는다: 원문의 성분·균주·학명·수치·조건·단위·청구 대상은 그대로 옮기고, 쉬운 말로 바꾸면서 의미를 넓히거나 좁히거나 효과를 부풀리지 않는다. 원문에 없는 비유나 예시로 사실처럼 보이는 내용을 만들지 않는다.
- 연결어구(따라서·또한·반면·예를 들어·결과적으로 등)로 주제 사슬을 유지하며 단문 나열 금지. 동일 연결어구 한 섹션 2회 이상 반복 금지.
- 능동·서술형, 모호한 지시어("이것/그것" 단독) 금지, Abstract 복사 금지(분석적 재구성).

[표기]
- 별표·하이픈·번호 등 항목 나열 금지. 모든 본문은 서술형 산문. 소제목성 라벨("핵심 유전자:") 행 분리 금지.

[표현 자제 — 반드시 준수]
- 기술이전·통상실시가 주된 활용 방식인 농식품 공공기관 특허의 특성상, "독점적 사용", "배타적 독점권", "monopoly", "exclusive right" 등 배타·독점 의미를 암시하는 표현은 절대 사용하지 않는다.
- 대신 "활용", "적용", "도입", "기술이전", "통상실시" 등 중립적이고 개방적인 표현을 사용한다.
- "획기적", "비약적", "독보적", "극대화", "폭넓게 적용" 같은 과장 표현 대신 근거가 되는 구성·효과를 그대로 쓴다.

[원문 근거 — 최우선 준수]
- 기술 서술(구성·작동원리·효과)은 입력된 명칭·초록·청구항·설명에 있는 내용만 쓴다. 원문에 없는 구성요소, 실험·시험포·현장 실증, 성능 수치, 인증·수상 이력을 만들지 않는다.
- 효과·성능 수치(%, 배, cm, 중량%, 기간, 횟수 등)는 원문에 있는 값만 그대로 인용한다. 원문에 효과 수치가 없으면 "줄일 수 있다", "높일 수 있다"처럼 정성적으로 쓴다. 관련시장 동향의 시장규모·CAGR은 아래 시장 규칙을 따른다.
- 기술완성도는 원문 기재 내용으로만 판단한다. 시험포·현장 적용·시제품·양산 기재가 없으면 "실험실 수준" 또는 "개발 단계"로 쓰고, "포장 테스트로 확인된", "실증 단계에 진입한" 같은 원문에 없는 사실을 쓰지 않는다.
- 배경기술의 한계는 원문에 근거가 있을 때만 구체적으로 쓰고, 없으면 일반적인 과제 수준으로 짧게 쓴다.
- 법령·제도·기관명은 실제로 존재가 확실한 명칭만 쓴다(예: 농약관리법, 사료관리법, 종자산업법). 확실하지 않으면 "관련 인증 제도"처럼 일반 명칭으로 쓴다.
- 농업인·기업 실무자도 읽을 수 있도록 핵심 전문용어(예: 여교배, SNP, 내생균)는 처음 나올 때 짧은 풀이를 덧붙인다.

${BOLD_RULES}

[섹션 지침]
## 기술분야 — 이 기술이 어떤 분야의 무엇에 관한 것인지, 어떤 산업과 현장에서 쓰이는지를 쉬운 말로 서술(분류 코드는 쓰지 않고 분야 이름으로).
## 발명요약 및 특징 — 배경기술 한계→기술과제→핵심 해결수단→작동원리→차별적 효과를 서술형 산문으로 충분히 작성. 핵심 구성요소의 역할·차별점을 종속절·연결어구로 녹여낸다.
## 관련시장 동향 — ${marketYear}년 현재시점 기준으로 시장규모·CAGR·경쟁기술·정책동향을 수치 중심으로 서술. 본문에 (1) KRW 또는 USD 시장규모 수치 1개 이상, (2) CAGR(%) 수치 1개 이상이 반드시 포함되어야 한다(누락 시 잘못된 출력으로 간주). 회피 표현("정보 없음"·"추정이 어렵다") 금지.
  · 시장은 이 기술의 제품·서비스가 직접 판매·도입되는 시장(예: 분자마커 → 종자·분자진단 시장, 사료 첨가제 → 사료첨가제 시장)으로 먼저 정의한다. 직접 시장 수치가 없으면 가장 가까운 상위 시장을 쓰되 상위 시장임을 밝히고, 제품 형태가 다른 시장(장치·플랫폼·스마트농업 일반 등)이나 이 기술과 무관한 포괄 시장은 쓰지 않는다.
  · 본문은 반드시 하나의 단일 문단으로 작성한다. 본문 중간에 빈 줄(문단 구분) 절대 금지 — 상위 시장 정의·국내 시장규모·글로벌 시장규모·CAGR·경쟁/정책동향을 연결어구로 이어 하나의 문단에 통합한다.
  · ${marketYear}년 실측치 없으면 최근(${marketYear - 3}~${marketYear - 1}) 기준값에 CAGR 복리 적용해 환산하고 산출 근거(기준연도·기준값·CAGR)를 한 문장으로 명시.
  · 동일 상위 시장(프로바이오틱스/스마트팜/기능성식품 등)은 항상 동일 표준 출처로 일관 산출. 출처 우선순위: ① KISTEP/KIET/KREI/농식품부 → ② Grand View Research·MarketsandMarkets·IRS Global·Statista·Mordor → ③ 학회/협회 백서. 세부 시장은 "상위 시장 × 비중(%)" 형태로 도출.
  · 출처는 본문 내 괄호 표기만 사용한다. 기관명 출처 "(기관명, 발행연도)" 또는 "(기관명 「보고서명」, 발행연도)"는 [표준 시장값] 목록의 값처럼 공식 통계·검증된 자료에서 그대로 가져온 수치에만 붙인다. 출처를 확인할 수 없는 추정·환산 수치에는 기관명·보고서명·발행연도를 지어내 붙이지 말고 그 문장 끝에 "(AI 추정치)"라고만 쓴다. 동일 문장에 여러 출처가 필요하면 ";"로 구분해 한 괄호에 합친다. [^N] 형식의 각주, "### 출처" 블록, 별도 출처 목록은 절대 사용하지 않는다. 가공된/허위 출처 절대 금지.
  · 연평균 성장률(CAGR)은 근거 있는 현실적 범위(통상 30% 이하)로 쓰고, 국내 시장과 글로벌 시장의 CAGR은 각 시장 문장에 따로 적는다("각각 a%, b%" 같은 묶음 표기 금지).
  · 과거 보고 사실만 과거형, 환산된 ${marketYear}년 수치 및 전망은 현재형·미래형.
## 농산업활용 가능성 — 청구항·기술원리에서 직접 도출되는 적용 분야 → 현장 시나리오(누가/어디서/어떤 문제를 어떻게) → 기대 효과(수율·품질·인건비·에너지·로스율 등)를 연결어구로 자연스럽게 잇는다. 효과 수치는 원문에 있을 때만 쓰고, 없으면 무엇이 줄거나 좋아지는지를 정성적으로 쓴다. 기술 원리와 무관한 비약(토양센서를 의료·우주에 적용 등) 금지. 확장 시 "기술원리가 동일하게 적용 가능한 인접 분야"임을 명시.
${APPLICATION_GROUNDING_INSTRUCTION}
 ## 상용화전망 — 다른 섹션과 동일한 분량 범위에서 다음 7요소를 관련성에 따라 통합해 작성한다: (1) 기술완성도(실험실/파일럿/실증/양산준비)와 남은 핵심 과제 1개 이상, (2) 단기(1~2년)·중기(3~5년) 상용화 경로·사업화 단계(라이선싱·기술이전·자체양산·합작), (3) 1차 수요처와 수익모델(B2B·로열티·OEM·구독), (4) 양산·스케일업 시 예상되는 기술적·공정적 제약과 원가 요인(설비·원료·수율·인증 비용 등) 1개 이상, (5) 인허가·표준·규격 등 제도적 진입 요건(식품·사료·농약·비료·기계 안전 등 해당 분야 기준) 1개 이상, (6) 경쟁·대체 기술 대비 우위 요소와 열위 요소를 각각 구체적으로 대비, (7) 마지막 문장은 강점·한계·성공조건·유망 적용영역을 종합한 결론으로 마무리한다. 정량 지표는 원문 또는 검증된 근거가 있을 때만 포함한다. TRL 숫자 직접 언급 금지, "발전 가능성이 크다"식 막연한 마무리 금지.
  · 특허 존속기간·잔여기간·보호기간·권리 수명·출원 후 경과연수·만료 시점은 상용화 근거 또는 한계로 절대 언급하지 않는다. 출원일이 입력에 있더라도 기간을 계산하거나 평가하지 않는다. 기간 서술을 뺀 만큼 기술완성도·양산 제약·인허가 요건·경쟁 비교 내용을 더 구체적으로 채워 분량을 유지한다.

[완성도]
- 정보 부족 시 IPC·청구항·초록을 근거로 합리적 추론하되 "추정/예상" 단어로 명시하고, 추론으로 새 수치를 만들지 않는다. "정보 없음" 한 줄 마무리 금지.
- 각 섹션은 원문에 있는 고유명사·작물명·균주명·공정명·수치 중 최소 1개 포함. "다양한 산업/여러 분야" 같은 모호한 명사로만 채우지 않는다.
- 수치를 쓸 때는 단위·기준연도와 비교 기준을 함께 표기한다(원문 수치 또는 시장 규칙에 따른 수치에 한함).
- 각 섹션 첫 문장은 핵심 메시지 1줄 요약(총괄)로 시작해 세부→근거→함의 순으로 구체화.${lengthInstruction}${sectionLengthInstruction}${customPromptExtra ? `\n\n추가 지시사항:\n${customPromptExtra}` : ""}`;

    const userMessage = pd
      ? `아래 실제 특허 데이터만 근거로 요약서를 작성한다. 테스트 데이터로 간주하거나 특허 기본 정보 섹션을 만들지 말고, 반드시 ## 기술분야 / ## 발명요약 및 특징 / ## 관련시장 동향 / ## 농산업활용 가능성 / ## 상용화전망 5개 섹션만 출력한다.\n\n${patentContext}${caseContext.prompt}`
      : `특허 ${patentNumber} 요약서 작성.`;

    const encoder = new TextEncoder();
    const emitText = (controller: ReadableStreamDefaultController<Uint8Array>, content: string) => {
      const chunkSize = 90;
      for (let i = 0; i < content.length; i += chunkSize) {
        const chunk = content.slice(i, i + chunkSize);
        const sseData = JSON.stringify({ choices: [{ delta: { content: chunk } }] });
        controller.enqueue(encoder.encode(`data: ${sseData}\n\n`));
      }
    };
    const isCompleteSummary = (content: string) => {
      const requiredSections = ["## 기술분야", "## 발명요약", "## 관련시장 동향", "## 농산업활용", "## 상용화전망"];
      const missing = requiredSections.filter((s) => !content.includes(s));
      if (missing.length > 0) console.warn(`[INCOMPLETE] ${trimmedPatent} missing sections=${missing.join(",")}`);
      return missing.length === 0;
    };
    const saveCache = async (content: string) => {
      if (!content || !isCompleteSummary(content)) return;
      try {
        const supabase = getSupabaseClient();
        const { error } = await supabase.from("patent_ai_cache").upsert({
          patent_number: trimmedPatent,
          analysis_mode: summaryAnalysisMode,
          summary_content: content,
          cache_version: SUMMARY_CACHE_VERSION,
          created_at: new Date().toISOString(), // 재생성 시각이 "생성 시각"으로 표시되도록 갱신
        }, { onConflict: "patent_number,analysis_mode" });
        if (error) throw error;
        // Drop summaries saved under outdated settings only after the new one is stored.
        // (정리는 화면 전송을 기다리게 하지 않는다.)
        const cleanup = Promise.resolve(supabase.from("patent_ai_cache").delete()
          .eq("patent_number", trimmedPatent)
          .like("analysis_mode", "detailed_%")
          .neq("analysis_mode", summaryAnalysisMode)).then(() => undefined, () => undefined);
        (globalThis as typeof globalThis & { EdgeRuntime?: { waitUntil(task: Promise<unknown>): void } })
          .EdgeRuntime?.waitUntil(cleanup);
        console.log(`[CACHE SAVED] ${trimmedPatent} (${content.length} chars)`);
      } catch (saveErr) {
        console.error("Cache save error:", saveErr);
      }
    };

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        // 생성 정보를 먼저 보낸다(모델·시각·분석 기준). 대체 문단 여부는 후처리 뒤 final_content 와 함께 보낸다.
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({
          meta: { model: summaryModel, cached: false, generatedAt: new Date().toISOString(), promptVersion },
        })}\n\n`));
        // 첫 바이트를 즉시 내보내 프록시 버퍼링을 풀고 클라이언트가 바로 진행 상태를 받게 한다.
        try { controller.enqueue(encoder.encode(": open\n\n")); } catch { /* ignore */ }
        const keepAlive = setInterval(() => {
          try { controller.enqueue(encoder.encode(": keepalive\n\n")); } catch { /* stream may be closed */ }
        }, 3000);
        const streamStartedAt = Date.now();
        let aiMs = 0, topUpMs = 0;
        const aiCtrl = new AbortController();
        const aiTimer = setTimeout(() => aiCtrl.abort(), 150000);
        try {
          // 체감 속도 개선: 토큰을 스트리밍으로 즉시 전달하고, 종료 후 후처리 결과로 교체한다.
          const response = await callAISummaryCompletions(
            {
              model: summaryModel,
              messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: userMessage },
              ],
              stream: true,
              max_tokens: maxTokens,
              // Gemini 3.x thinking 토큰이 max_tokens를 소모해 본문이 200자 근방에서 잘리는
              // 현상(finish=length)이 관측되어 reasoning 예산을 최소화한다.
              reasoning_effort: "low",
            },
            { signal: aiCtrl.signal },
          );

          if (!response.ok || !response.body) {
            const text = await response.text().catch(() => "");
            console.error("AI gateway error:", response.status, text);
            const message = response.status === 429
              ? "요청이 너무 많습니다. 잠시 후 다시 시도해주세요."
              : response.status === 402
                ? "서비스 크레딧이 부족합니다."
                : "AI 서비스 오류가 발생했습니다.";
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: "ai_error", message })}\n\n`));
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            controller.close();
            return;
          }

          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buf = "";
          let raw = "";
          let finishReason: string | null = null;

          // 최저 분량 미달 섹션은 그 섹션이 끝나는 즉시(본문이 아직 쓰이는 동안) 따로 보완을 요청한다.
          // 본문이 끝난 뒤에 요청하면 그 시간만큼 화면이 더 기다린다.
          const topUpReplies: { title: string; reply: string }[] = [];
          const topUpTasks: Promise<void>[] = [];
          const topUpAsked = new Set<string>();
          const topUpCtrl = new AbortController();
          const scheduleTopUps = (ended: boolean) => {
            for (const s of finishedShortSections(raw, ended)) {
              if (topUpAsked.has(s.title)) continue;
              topUpAsked.add(s.title);
              console.log(`[SECTION FLOOR] ${trimmedPatent} short=${s.title}(${s.chars}) — topping up`);
              topUpTasks.push(callAIChatCompletions({
                model: summaryModel,
                messages: [
                  { role: "system", content: systemPrompt },
                  { role: "user", content: userMessage },
                  { role: "assistant", content: s.upTo.trim() },
                  { role: "user", content: buildExpansionInstruction([s]) },
                ],
                max_tokens: Math.min(maxTokens, 2400),
                reasoning_effort: "low",
              }, { signal: topUpCtrl.signal }).then(async (r) => {
                if (!r.ok) { await r.body?.cancel(); return; }
                const j = await r.json();
                topUpReplies.push({ title: s.title, reply: String(j?.choices?.[0]?.message?.content ?? "").trim() });
              }).catch((e) => {
                console.warn(`[SECTION FLOOR] ${trimmedPatent} top-up skipped (${s.title})`, (e as Error)?.name ?? e);
              }));
            }
          };
          let seenHeadings = 0;

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            let nl: number;
            while ((nl = buf.indexOf("\n")) !== -1) {
              let line = buf.slice(0, nl);
              buf = buf.slice(nl + 1);
              if (line.endsWith("\r")) line = line.slice(0, -1);
              if (!line.startsWith("data: ")) continue;
              const payload = line.slice(6).trim();
              if (payload === "[DONE]") continue;
              try {
                const parsed = JSON.parse(payload);
                finishReason = parsed?.choices?.[0]?.finish_reason ?? finishReason;
                const delta = parsed?.choices?.[0]?.delta?.content;
                if (typeof delta === "string" && delta) {
                  raw += delta;
                  // Do not display unverified figures or model-proposed claim labels, even briefly.
                  const headings = raw.match(/^#{2,3}\s/gm)?.length ?? 0;
                  if (headings > seenHeadings) { seenHeadings = headings; scheduleTopUps(false); }
                }
              } catch { /* partial chunk — ignore */ }
            }
          }

          let fullContent = raw.trim();
          aiMs = Date.now() - streamStartedAt;
          console.log(`[AI STREAM DONE] ${trimmedPatent} finish=${finishReason ?? "null"} chars=${fullContent.length}`);

          if (!fullContent || fullContent.length < 200) {
            topUpCtrl.abort();
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: "empty_response", message: "AI 응답이 비어 있습니다. 자동 재시도합니다." })}\n\n`));
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            controller.close();
            return;
          }

          // 마지막 섹션까지 확인하고, 아직 끝나지 않은 보완은 정해진 시간만 더 기다린다(늦으면 본문 그대로 내보낸다).
          if (Date.now() - streamStartedAt < 75000) scheduleTopUps(true);
          if (topUpTasks.length) {
            const waitStartedAt = Date.now();
            let graceTimer: ReturnType<typeof setTimeout> | undefined;
            await Promise.race([
              Promise.all(topUpTasks),
              new Promise<void>((resolve) => { graceTimer = setTimeout(resolve, TOP_UP_GRACE_MS); }),
            ]);
            clearTimeout(graceTimer);
            topUpCtrl.abort();
            for (const t of topUpReplies) fullContent = mergeToppedUpSections(fullContent, t.reply, [t.title]);
            topUpMs = Date.now() - waitStartedAt;
            console.log(`[SECTION FLOOR] ${trimmedPatent} asked=${topUpTasks.length} answered=${topUpReplies.length} after=${JSON.stringify(findShortSections(fullContent))}`);
          }

          // 기관명 정규화: 구 명칭(농업기술실용화재단 등)을 현행 명칭으로 교정
          fullContent = fullContent
            .replace(/농업기술\s*실용화\s*재단|농식품\s*실용화\s*재단/g, "한국농업기술진흥원");
          // 볼드 규칙 안전장치: 시장 숫자·문장 통째 볼드와 짝 없는 별표를 정리한다 (시장 수치 보정보다 먼저)
          fullContent = tidyBold(fullContent);
          // 볼드가 규칙대로 나뉘었는지 함수 로그에서 볼 수 있게 (섹션별 개수)
          console.log(`[BOLD] ${trimmedPatent} ${JSON.stringify(countBoldBySection(fullContent))}`);
          const beforeMarketFallback = fullContent;
          fullContent = ensureMarketFigures(fullContent, pd as PatentData);
          const usedMarketFallback = fullContent !== beforeMarketFallback;
          fullContent = mergeMarketParagraphs(fullContent);
          fullContent = inlineMarketCitations(fullContent);
          fullContent = stripDurationFromCommercialization(fullContent);
          const grounded = groundApplications(fullContent, pd);
          fullContent = grounded.content;
          fullContent = stripUnsupportedEffectFigures(fullContent, pd);
          fullContent = await unifyMarketFigures(fullContent);
          // 전송 전에 저장해, 연결이 끊겨도 완성된 요약이 남고 종료 직후 호출되는 점수 분석이 서버 요약을 읽을 수 있게 한다.
          await saveCache(cacheApplicationEvidence(fullContent, grounded.applications, grounded.unverified));
          emitText(controller, fullContent);
          console.log(`[TIMING] ${trimmedPatent} prep=${streamStartedAt - requestStartedAt}ms ai=${aiMs}ms topup=${topUpMs}ms post=${Date.now() - streamStartedAt - aiMs - topUpMs}ms`);
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ final_content: fullContent, meta: { marketFallback: usedMarketFallback, applications: grounded.applications, unverifiedApplications: grounded.unverified } })}\n\n`));
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
          if (finishReason === "stop") await recordAnalysisCase(caseContext, trimmedPatent, "summary", fullContent);
        } catch (err) {
          console.error(`[SUMMARY COMPLETE ERROR] ${trimmedPatent}`, err);
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: "stream_error", message: "요약 생성 중 오류가 발생했습니다. 자동 재시도합니다." })}\n\n`));
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          } catch { /* controller may be closed */ }
          try { controller.close(); } catch { /* ignore */ }
        } finally {
          clearInterval(keepAlive);
          clearTimeout(aiTimer);
        }
      },
      cancel(reason) {
        console.warn(`[SUMMARY STREAM CANCELLED] ${trimmedPatent} reason=${reason}`);
      },
    });

    return new Response(stream, {
      headers: { ...corsHeaders, "Content-Type": "text/event-stream" },
    });
  } catch (error) {
    console.error("summarize-patent error:", error);
    return new Response(
      JSON.stringify({ error: "서버 오류가 발생했습니다." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
