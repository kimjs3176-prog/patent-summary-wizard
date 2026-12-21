import { useState, useEffect, useRef, useMemo, useId } from "react";
import { Search, FileText, ArrowRight, Sparkles, History, TrendingUp, X, MessagesSquare } from "lucide-react";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { KeywordSearchResult } from "@/components/PatentSummary/types";
import { safeFetch } from "@/lib/safeFetch";
import { SEARCH_REQUEST } from "@/lib/searchRequest";
import { parseIpNumber, parseIpNumberList, isBatchNumberInput, IP_KIND_LABEL } from "@/lib/ipNumber";
import { classifyQuery, INTENT_HINT } from "@/lib/queryIntent";
import { SUGGESTED_QUESTIONS } from "@/lib/patentChat";
import { nextActiveIndex, clampActiveIndex } from "@/lib/listboxNavigation";

interface PatentInputProps {
  onSubmit: (patentNumber: string) => void;
  isLoading: boolean;
  onKeywordSearch?: (results: KeywordSearchResult[], keyword: string) => void;
  placeholder?: string;
  helperText?: string;
  helperTexts?: string[];
  skipKeywordFetch?: boolean;
  suggestions?: string[];
  /** When set, questions ("요새 좋은 기술 있을까?") go to the conversational assistant instead of search. */
  onQuestion?: (question: string) => void;
}

const RECENT_KEYWORDS_KEY = "recent-keyword-searches";

type SuggestionKind = "recent" | "patent" | "question" | "suggestion";
const DEFAULT_SUGGESTIONS = [
  "스마트팜", "기능성 식품", "친환경 농약", "발효", "병해충 방제",
  "종자 육종", "바이오 소재", "수처리", "온실 재배", "농기계",
  "AI 센서", "비료 토양", "유기농", "축산", "유전자 분자육종",
];

// Placeholder examples are randomly generated each session from these pools.
const PLACEHOLDER_INTROS = [
  "해결하고 싶은 문제, 관심 키워드 또는 특허번호를 입력해 보세요",
  "특허번호 · 자연어 문장 · 핵심 키워드 무엇이든 검색해 보세요",
  "찾고 싶은 농식품 기술을 자유롭게 입력해 보세요",
];

const PLACEHOLDER_NUMBER_SAMPLES = [
  "예) 10-2920574 · 10-2022-1213421 등 특허/출원번호로 즉시 분석",
  "예) KR10-2456789 처럼 등록·출원번호를 그대로 붙여넣어 보세요",
  "예) '10-2024-0012345' 출원번호 입력 시 AI가 바로 요약해 드려요",
];

const PLACEHOLDER_NL_SAMPLES = [
  "예) '딸기 병해충 친환경 방제' 처럼 자연어로도 검색돼요",
  "예) '온실 토마토 수확 자동화' 같은 문장으로 탐색해 보세요",
  "예) '한우 사료 효율 개선 미생물' 처럼 풀어 써도 OK",
  "예) '기후변화 대응 벼 품종' 한 줄로 관련 특허를 찾아드려요",
];

const PLACEHOLDER_QUESTION_SAMPLES = [
  "예) '요새 활용하면 좋은 기술 있을까?' 처럼 물어보면 대화로 답해 드려요",
  "예) '기술이전은 어떻게 받나요?' 같은 질문도 바로 답해 드려요",
  "예) '최근 출원이 늘어난 분야는 어디야?' 처럼 편하게 물어보세요",
];

// Topic pool — combined into rotating "예) A, B, C" hints
const PLACEHOLDER_TOPIC_POOL = [
  "기능성 발효 음료", "항산화 추출물", "프로바이오틱스", "유산균 발효",
  "스마트팜 환경 제어", "토양 수분 센서", "AI 작황 예측", "드론 방제",
  "친환경 비료", "미생물 제제", "작물 생장 촉진", "병해충 저항성",
  "가축 사료 첨가제", "축산 악취 저감", "동물 백신", "유전자 분자육종",
  "신선도 유지 포장재", "콜드체인 물류", "식품 건조 공정", "동결건조 분말",
  "곤충 단백질", "대체 단백", "푸드테크 소재", "기능성 펩타이드",
  "양봉 꿀벌 면역", "해충 페로몬 트랩", "수경재배 양액", "버섯 종균 배양",
  "쌀 가공 식품", "전통 발효식품", "김치 유산균", "장류 숙성",
  "농업용 로봇", "수확 자동화", "농기계 자율주행", "스마트 관수",
  "토양 미생물", "탄소 저감 농법", "기후변화 대응 품종", "내건성 작물",
  "축산 분뇨 자원화", "바이오차", "유기 농업", "친환경 포장",
];

function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function generatePlaceholderExamples(count = 8, withQuestion = false): string[] {
  const intro = PLACEHOLDER_INTROS[Math.floor(Math.random() * PLACEHOLDER_INTROS.length)];
  const numberHint = PLACEHOLDER_NUMBER_SAMPLES[Math.floor(Math.random() * PLACEHOLDER_NUMBER_SAMPLES.length)];
  const nlHint = PLACEHOLDER_NL_SAMPLES[Math.floor(Math.random() * PLACEHOLDER_NL_SAMPLES.length)];

  // Build topic-based hints by combining 3 random topics each
  const topics = shuffle(PLACEHOLDER_TOPIC_POOL);
  const topicHints: string[] = [];
  for (let i = 0; i + 2 < topics.length && topicHints.length < count; i += 3) {
    topicHints.push(`예) ${topics[i]}, ${topics[i + 1]}, ${topics[i + 2]}`);
  }

  if (withQuestion) {
    const questionHint = PLACEHOLDER_QUESTION_SAMPLES[Math.floor(Math.random() * PLACEHOLDER_QUESTION_SAMPLES.length)];
    const rest = shuffle(topicHints).slice(0, Math.max(0, count - 4));
    return [intro, questionHint, numberHint, nlHint, ...rest];
  }
  const rest = shuffle(topicHints).slice(0, Math.max(0, count - 3));
  return [intro, numberHint, nlHint, ...rest];
}

export function PatentInput({ onSubmit, isLoading, onKeywordSearch, placeholder, helperText, helperTexts, skipKeywordFetch, suggestions, onQuestion }: PatentInputProps) {
  const [inputValue, setInputValue] = useState("");
  const navigate = useNavigate();
  const [isSearchingKeyword, setIsSearchingKeyword] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [recentKeywords, setRecentKeywords] = useState<string[]>([]);
  const [recentPatents, setRecentPatents] = useState<{ patentNumber: string; title?: string }[]>([]);
  const wrapperRef = useRef<HTMLDivElement>(null);
  // Combobox state: which suggestion the arrow keys point at (-1 = none) and whether Esc closed the list.
  const [activeIndex, setActiveIndex] = useState(-1);
  const [dismissed, setDismissed] = useState(false);
  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const hintId = `${baseId}-hint`;
  const optionId = (i: number) => `${baseId}-opt-${i}`;
  // Regenerate randomized placeholder examples on mount and every 60s
  const [placeholderExamples, setPlaceholderExamples] = useState<string[]>(() => generatePlaceholderExamples(8, !!onQuestion));
  const withQuestion = !!onQuestion;
  useEffect(() => {
    const id = window.setInterval(() => setPlaceholderExamples(generatePlaceholderExamples(8, withQuestion)), 60_000);
    return () => window.clearInterval(id);
  }, [withQuestion]);

  // Load recent searches from localStorage
  const loadRecents = () => {
    try {
      const kw = localStorage.getItem(RECENT_KEYWORDS_KEY);
      if (kw) {
        const parsed = JSON.parse(kw);
        if (Array.isArray(parsed)) setRecentKeywords(parsed.slice(0, 8));
      }
    } catch { /* ignore */ }
    try {
      const ph = localStorage.getItem("patent-search-history");
      if (ph) {
        const parsed = JSON.parse(ph);
        if (Array.isArray(parsed)) {
          setRecentPatents(parsed.slice(0, 5).map((it: { patentNumber: string; patentData?: { titleKo?: string; title?: string } }) => ({
            patentNumber: it.patentNumber,
            title: it.patentData?.titleKo || it.patentData?.title,
          })));
        }
      }
    } catch { /* ignore */ }
  };

  useEffect(() => { loadRecents(); }, []);

  // Click outside to close dropdown
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setIsFocused(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const saveRecentKeyword = (kw: string) => {
    try {
      const cur = JSON.parse(localStorage.getItem(RECENT_KEYWORDS_KEY) || "[]");
      const arr = Array.isArray(cur) ? cur : [];
      const filtered = [kw, ...arr.filter((k: string) => k !== kw)].slice(0, 12);
      localStorage.setItem(RECENT_KEYWORDS_KEY, JSON.stringify(filtered));
      setRecentKeywords(filtered.slice(0, 8));
    } catch { /* ignore */ }
  };

  const removeRecentKeyword = (kw: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    try {
      const cur = JSON.parse(localStorage.getItem(RECENT_KEYWORDS_KEY) || "[]");
      const arr = Array.isArray(cur) ? cur : [];
      const filtered = arr.filter((k: string) => k !== kw);
      localStorage.setItem(RECENT_KEYWORDS_KEY, JSON.stringify(filtered));
      setRecentKeywords(filtered.slice(0, 8));
    } catch { /* ignore */ }
  };

  const effectiveSuggestions = suggestions && suggestions.length > 0 ? suggestions : DEFAULT_SUGGESTIONS;

  const filteredRecents = useMemo(() => {
    const q = inputValue.trim().toLowerCase();
    if (!q) return recentKeywords;
    return recentKeywords.filter(k => k.toLowerCase().includes(q));
  }, [inputValue, recentKeywords]);

  const filteredSuggestions = useMemo(() => {
    const q = inputValue.trim().toLowerCase();
    const list = effectiveSuggestions.filter(k => !recentKeywords.includes(k));
    if (!q) return list.slice(0, 8);
    return list.filter(k => k.toLowerCase().includes(q)).slice(0, 8);
  }, [inputValue, effectiveSuggestions, recentKeywords]);

  const filteredRecentPatents = useMemo(() => {
    const q = inputValue.trim().toLowerCase();
    if (!q) return recentPatents.slice(0, 3);
    return recentPatents.filter(p =>
      p.patentNumber.toLowerCase().includes(q) || (p.title || "").toLowerCase().includes(q)
    ).slice(0, 3);
  }, [inputValue, recentPatents]);

  const exampleQuestions = onQuestion && !inputValue.trim() ? SUGGESTED_QUESTIONS.slice(0, 3) : [];
  // Flat option list in on-screen order, so arrow keys walk the dropdown top to bottom.
  const options: { kind: SuggestionKind; value: string }[] = [
    ...filteredRecents.map((value) => ({ kind: "recent" as const, value })),
    ...filteredRecentPatents.map((p) => ({ kind: "patent" as const, value: p.patentNumber })),
    ...exampleQuestions.map((value) => ({ kind: "question" as const, value })),
    ...filteredSuggestions.map((value) => ({ kind: "suggestion" as const, value })),
  ];
  const patentsStart = filteredRecents.length;
  const questionsStart = patentsStart + filteredRecentPatents.length;
  const suggestionsStart = questionsStart + exampleQuestions.length;
  const showDropdown = isFocused && !dismissed && options.length > 0;
  const activeOption = showDropdown && activeIndex >= 0 ? options[activeIndex] : undefined;
  const intent = onQuestion ? classifyQuery(inputValue) : "empty";
  const isQuestion = intent === "question";

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setInputValue(e.target.value);
    setActiveIndex(-1);
    setDismissed(false);
  };

  // Keep the highlighted option valid after the list shrinks, and visible inside the scroll area.
  useEffect(() => {
    setActiveIndex((i) => clampActiveIndex(i, options.length));
  }, [options.length]);
  useEffect(() => {
    if (!showDropdown || activeIndex < 0) return;
    document.getElementById(`${baseId}-opt-${activeIndex}`)?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex, showDropdown, baseId]);

  /** 번호 형태로 인식되면(지원 여부와 무관) true */
  const isPatentNumber = (value: string): boolean => parseIpNumber(value) !== null;

  /** 번호면 직접 조회, 미지원 권리는 안내, 그 외에는 AI 키워드 검색 */
  const routeQuery = (raw: string) => {
    const value = raw.trim();
    if (!value) return;
    // 번호를 2건 이상 입력하면 일괄조회로 라우팅
    if (isBatchNumberInput(value)) {
      const list = parseIpNumberList(value);
      const numbers = [...list.supported, ...list.unsupported].map((ip) => ip.normalized).join(",");
      navigate(`/batch?numbers=${encodeURIComponent(numbers)}`);
      return;
    }
    if (onQuestion && classifyQuery(value) === "question") {
      setIsFocused(false);
      onQuestion(value);
      setInputValue("");
      return;
    }
    const ip = parseIpNumber(value);
    if (!ip) {
      handleKeywordSearch(value);
      return;
    }
    if (!ip.supported) {
      toast.error(`${IP_KIND_LABEL[ip.kind]} 번호는 지원하지 않습니다. 특허·실용신안 번호를 입력해 주세요.`);
      return;
    }
    onSubmit(ip.normalized);
  };

  const handleKeywordSearch = async (keyword: string) => {
    if (!keyword.trim() || keyword.trim().length < 1) {
      toast.error("검색어를 1자 이상 입력해주세요.");
      return;
    }
    saveRecentKeyword(keyword.trim());
    if (skipKeywordFetch) {
      onKeywordSearch?.([], keyword);
      return;
    }
    setIsSearchingKeyword(true);
    try {
      const response = await safeFetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/search-patents`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY}`
        },
        body: JSON.stringify({ keyword }),
        ...SEARCH_REQUEST,
      });
      const result = await response.json().catch(() => ({ success: false, error: "응답 형식이 올바르지 않습니다." }));
      if (result.success && result.patents) {
        if (result.partial) {
          toast.warning("일부 기관만 조회했습니다. 전체 결과를 확인하려면 다시 시도해 주세요.");
          if (result.patents.length) onKeywordSearch?.(result.patents, keyword);
        } else if (result.patents.length === 0) {
          toast.info("검색 결과가 없습니다. 다른 키워드로 검색해보세요.");
        } else {
          toast.success(`'${keyword}' 관련 특허 ${result.patents.length}건을 찾았습니다.`);
          onKeywordSearch?.(result.patents, keyword);
        }
      } else {
        toast.error(result.error || "검색에 실패했습니다.");
      }
    } catch (error) {
      console.error("Keyword search error:", error);
      const msg = error instanceof Error ? error.message.toLowerCase() : "";
      if (msg.includes("abort") || msg.includes("timeout")) {
        toast.error("검색 응답이 지연되고 있습니다. 잠시 후 다시 시도해주세요.");
      } else {
        toast.error("네트워크 오류로 검색에 실패했습니다. 잠시 후 다시 시도해주세요.");
      }
    } finally {
      setIsSearchingKeyword(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    routeQuery(inputValue);
  };

  const submitKeyword = (kw: string) => {
    setInputValue(kw);
    setIsFocused(false);
    setActiveIndex(-1);
    routeQuery(kw);
  };

  /** Combobox keys: ↑/↓ move through suggestions, Enter picks one, Esc closes the list, Delete removes a recent keyword. */
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return; // 한글 조합 중 키 입력은 IME에 맡긴다
    const key = e.key;
    if (key === "ArrowDown" || key === "ArrowUp") {
      if (options.length === 0) return;
      e.preventDefault();
      const from = showDropdown ? activeIndex : -1;
      setIsFocused(true);
      setDismissed(false);
      setActiveIndex(nextActiveIndex(from, key, options.length));
      return;
    }
    if (key === "Enter" && activeOption) {
      e.preventDefault();
      submitKeyword(activeOption.value);
      return;
    }
    if (key === "Escape" && showDropdown) {
      e.preventDefault();
      setDismissed(true);
      setActiveIndex(-1);
      return;
    }
    if (key === "Delete" && activeOption?.kind === "recent") {
      e.preventDefault();
      removeRecentKeyword(activeOption.value);
    }
  };

  const isProcessing = isLoading || isSearchingKeyword;

  return (
    <div className="w-full max-w-2xl mx-auto" ref={wrapperRef}>
      <form onSubmit={handleSubmit} className="space-y-2.5">
        <div className="relative group">
          <div
            className="absolute -inset-[2px] rounded-[1.15rem] transition-all duration-400 pointer-events-none"
            style={{
              background: isFocused ? 'linear-gradient(135deg, hsl(158 64% 40% / 0.25), hsl(184 48% 44% / 0.15))' : 'transparent',
              opacity: isFocused ? 1 : 0,
            }}
          />
          <div className="absolute top-0 left-0 h-14 pl-3.5 md:pl-5 flex items-center pointer-events-none z-10">
            <FileText className={`h-[18px] w-[18px] md:h-5 md:w-5 transition-colors duration-300 ${isFocused ? 'text-primary' : 'text-muted-foreground/40'}`} />
          </div>
          {/* Scrolling placeholder for long text */}
          {!inputValue && !isFocused && (
            <ScrollingPlaceholder
              texts={(() => {
                const list = (helperTexts && helperTexts.length > 0) ? helperTexts : placeholderExamples;
                return list.map((t) => t.trim()).filter(Boolean);
              })()}
            />
          )}
          <input
            type="text"
            value={inputValue}
            onChange={handleInputChange}
            className="relative w-full h-14 md:h-14 pl-11 md:pl-13 pr-16 sm:pr-36 text-sm sm:text-[15px] bg-card border border-border/40 rounded-2xl text-foreground outline-none transition-all duration-400 focus:border-primary/40 focus:ring-1 focus:ring-primary/20"
            style={{
              boxShadow: isFocused ? 'var(--shadow-glow)' : 'var(--shadow-glossy)',
            }}
            disabled={isProcessing}
            placeholder={isFocused ? (placeholder || "해결하고 싶은 문제, 관심 키워드 또는 특허번호를 입력하세요") : ""}
            onFocus={() => { setIsFocused(true); setDismissed(false); }}
            onBlur={() => { setIsFocused(false); setActiveIndex(-1); }}
            onKeyDown={handleKeyDown}
            role="combobox"
            aria-label={onQuestion ? "특허번호, 키워드, 문장 또는 질문으로 검색" : "특허번호, 키워드 또는 문장으로 검색"}
            aria-describedby={hintId}
            aria-autocomplete="list"
            aria-expanded={showDropdown}
            aria-controls={showDropdown ? listboxId : undefined}
            aria-activedescendant={activeOption ? optionId(activeIndex) : undefined}
          />
          <span id={hintId} className="sr-only">
            위아래 화살표로 추천 검색어와 최근 기록을 고르고 Enter로 검색합니다. 최근 검색어는 Delete 키로 지울 수 있습니다.
          </span>
          <div className="absolute top-0 right-1.5 md:right-2.5 h-14 flex items-center">
            <button
              type="submit"
              disabled={!inputValue.trim() || isProcessing}
              aria-label={isProcessing ? (isSearchingKeyword ? "검색 중" : "분석 중") : isQuestion ? "물어보기" : inputValue.trim() && !isPatentNumber(inputValue.trim()) ? "AI 검색" : "분석"}
              className="h-10 md:h-11 px-3.5 md:px-5 text-sm font-semibold rounded-xl transition-all duration-400 disabled:opacity-25 disabled:cursor-not-allowed flex items-center gap-1.5 md:gap-2 btn-press"
              style={{
                background: inputValue.trim() && !isProcessing ? 'var(--gradient-accent)' : 'hsl(var(--muted))',
                color: inputValue.trim() && !isProcessing ? 'white' : 'hsl(var(--muted-foreground))',
                boxShadow: inputValue.trim() && !isProcessing ? '0 4px 16px hsl(158 64% 40% / 0.25)' : 'none',
              }}
            >
              {isProcessing ? (
                <>
                  <div className="w-4 h-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
                  <span className="hidden sm:inline">{isSearchingKeyword ? "검색 중" : "분석 중"}</span>
                </>
              ) : (
                <>
                  {isQuestion ? (
                    <>
                      <MessagesSquare className="w-4 h-4" />
                      <span className="hidden sm:inline">물어보기</span>
                    </>
                  ) : inputValue.trim() && !isPatentNumber(inputValue.trim()) ? (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span className="hidden sm:inline">AI 검색</span>
                    </>
                  ) : (
                    <>
                      <Search className="w-4 h-4" />
                      <span className="hidden sm:inline">분석</span>
                    </>
                  )}
                  <ArrowRight className="w-3.5 h-3.5 hidden sm:inline" />
                </>
              )}
            </button>
          </div>
          {showDropdown && (
            <div
              className="relative mt-2 w-full rounded-2xl border border-border/40 bg-card overflow-hidden animate-fade-in"
              style={{ boxShadow: 'var(--shadow-glow)' }}
              onMouseDown={(e) => e.preventDefault()}
            >
              {/* Options are not tab stops: focus stays in the input and aria-activedescendant names the active one. */}
              <div id={listboxId} role="listbox" aria-label="검색 제안" className="max-h-[min(360px,42vh)] overflow-y-auto overscroll-contain py-1.5">
                {filteredRecents.length > 0 && (
                  <div role="group" aria-label="최근 검색어" className="px-1.5 pb-1">
                    <div aria-hidden="true" className="flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70">
                      <History className="w-3 h-3" /> 최근 검색어
                    </div>
                    {filteredRecents.map((kw, i) => {
                      const active = activeIndex === i;
                      return (
                        // The delete control sits beside the option, never inside it; keyboard users press Delete instead.
                        <div key={`r-${kw}`} className="group/item relative">
                          <button
                            id={optionId(i)}
                            type="button"
                            role="option"
                            aria-selected={active}
                            tabIndex={-1}
                            onClick={() => submitKeyword(kw)}
                            className={`w-full flex items-center gap-2 pl-2.5 pr-9 py-1.5 rounded-lg text-sm text-foreground text-left group-hover/item:bg-muted/60 transition-colors ${active ? "bg-muted ring-1 ring-inset ring-primary/30" : ""}`}
                          >
                            <Search className="w-3.5 h-3.5 text-muted-foreground/50 flex-shrink-0" />
                            <span className="truncate">{kw}</span>
                          </button>
                          <button
                            type="button"
                            tabIndex={-1}
                            aria-hidden="true"
                            title={`'${kw}' 최근 검색어 삭제`}
                            onClick={(e) => removeRecentKeyword(kw, e)}
                            className={`absolute right-2.5 top-1/2 -translate-y-1/2 group-hover/item:opacity-100 p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-all ${active ? "opacity-100" : "opacity-0"}`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
                {filteredRecentPatents.length > 0 && (
                  <div role="group" aria-label="최근 본 특허" className="px-1.5 pb-1 border-t border-border/30 pt-1.5">
                    <div aria-hidden="true" className="flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70">
                      <FileText className="w-3 h-3" /> 최근 본 특허
                    </div>
                    {filteredRecentPatents.map((p, j) => {
                      const i = patentsStart + j;
                      const active = activeIndex === i;
                      return (
                        <button
                          key={`p-${p.patentNumber}`}
                          id={optionId(i)}
                          type="button"
                          role="option"
                          aria-selected={active}
                          tabIndex={-1}
                          onClick={() => submitKeyword(p.patentNumber)}
                          className={`w-full flex items-center gap-3 px-2.5 py-1.5 rounded-lg text-sm hover:bg-muted/60 transition-colors text-left ${active ? "bg-muted ring-1 ring-inset ring-primary/30" : ""}`}
                        >
                          <span className="truncate flex-1 text-foreground">{p.title || p.patentNumber}</span>
                          <span className="text-[11px] text-muted-foreground font-mono flex-shrink-0">{p.patentNumber}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                {exampleQuestions.length > 0 && (
                  <div role="group" aria-label="이렇게 물어볼 수도 있어요" className="px-1.5 pb-1 border-t border-border/30 pt-1.5 first:border-t-0 first:pt-0">
                    <div aria-hidden="true" className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-muted-foreground">
                      <MessagesSquare className="w-3 h-3" /> 이렇게 물어볼 수도 있어요
                    </div>
                    {exampleQuestions.map((q, j) => {
                      const i = questionsStart + j;
                      const active = activeIndex === i;
                      return (
                        <button
                          key={`q-${q}`}
                          id={optionId(i)}
                          type="button"
                          role="option"
                          aria-selected={active}
                          tabIndex={-1}
                          onClick={() => submitKeyword(q)}
                          className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-sm text-foreground hover:bg-muted/60 transition-colors text-left ${active ? "bg-muted ring-1 ring-inset ring-primary/30" : ""}`}
                        >
                          <span className="truncate">{q}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                {filteredSuggestions.length > 0 && (
                  <div role="group" aria-label="추천 키워드" className="px-1.5 pb-1 border-t border-border/30 pt-1.5">
                    <div aria-hidden="true" className="flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70">
                      <TrendingUp className="w-3 h-3" /> 추천 키워드
                    </div>
                    <div className="flex flex-wrap gap-1.5 px-2 py-1">
                      {filteredSuggestions.map((kw, j) => {
                        const i = suggestionsStart + j;
                        const active = activeIndex === i;
                        return (
                          <button
                            key={`s-${kw}`}
                            id={optionId(i)}
                            type="button"
                            role="option"
                            aria-selected={active}
                            tabIndex={-1}
                            onClick={() => submitKeyword(kw)}
                            className={`inline-flex items-center px-2.5 py-1 rounded-full text-[12px] font-medium border hover:bg-primary/10 hover:text-primary hover:border-primary/30 transition-colors ${active ? "bg-primary/10 text-primary border-primary/30" : "bg-muted/60 text-foreground/80 border-border/40"}`}
                          >
                            {kw}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        {onQuestion && intent !== "empty" && !showDropdown && (
          <p aria-live="polite" className="search-intent-hint flex items-center gap-1.5 px-2 text-xs text-muted-foreground">
            <span className="search-intent-chip rounded-md px-1.5 py-0.5 font-semibold">{INTENT_HINT[intent].label}</span>
            <span className="truncate">{INTENT_HINT[intent].detail}</span>
          </p>
        )}
      </form>
    </div>
  );
}

function ScrollingPlaceholder({ texts }: { texts: string[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [index, setIndex] = useState(0);
  const [shouldScroll, setShouldScroll] = useState(false);
  const [phase, setPhase] = useState<"in" | "out">("in");

  const safeTexts = texts.length > 0 ? texts : [""];
  const current = safeTexts[index % safeTexts.length];

  // Rotate through phrases with a brief fade-out/in
  useEffect(() => {
    if (safeTexts.length <= 1) return;
    const visible = 3500;
    const fade = 280;
    const t1 = window.setTimeout(() => setPhase("out"), visible);
    const t2 = window.setTimeout(() => {
      setIndex((i) => (i + 1) % safeTexts.length);
      setPhase("in");
    }, visible + fade);
    return () => { window.clearTimeout(t1); window.clearTimeout(t2); };
  }, [index, safeTexts.length]);

  // Measure overflow; if a single phrase is too long, marquee-scroll it
  useEffect(() => {
    const check = () => {
      if (containerRef.current && textRef.current) {
        const overflow = textRef.current.scrollWidth - containerRef.current.clientWidth;
        if (overflow > 0) {
          setShouldScroll(true);
          textRef.current.style.setProperty('--marquee-distance', `-${overflow + 12}px`);
        } else {
          setShouldScroll(false);
        }
      }
    };
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, [current]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="absolute top-0 left-11 md:left-13 right-16 sm:right-36 h-14 flex items-center overflow-hidden pointer-events-none z-[5]"
    >
      <span
        ref={textRef}
        className={`text-sm sm:text-[15px] text-muted-foreground whitespace-nowrap transition-all duration-300 ease-out ${shouldScroll ? 'animate-marquee-placeholder' : ''}`}
        style={{
          opacity: phase === "in" ? 1 : 0,
          transform: phase === "in" ? "translateY(0)" : "translateY(-4px)",
        }}
      >
        {current}
      </span>
    </div>
  );
}
