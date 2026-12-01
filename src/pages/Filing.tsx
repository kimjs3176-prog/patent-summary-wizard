import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Check, ChevronLeft, ChevronRight, ClipboardList, ExternalLink, Loader2, FileSignature, FileText, Globe, HelpCircle, Lightbulb, Search, Send, Stethoscope } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageLayout } from "@/components/layout/PageLayout";
import { useSiteSettings } from "@/hooks/useSiteSettings";
import { parseIpNumber } from "@/lib/ipNumber";
import { buildFilingSrc, buildFilingStandaloneUrl, filingEnabled, filingOrigin, parseFilingMessage, type FilingState } from "@/lib/filing";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";

// 출원도우미 — 관리자 설정 '출원도우미' 토글로 켜고 끄는 옵션 메뉴. 화면에는 AIS 의 한 기능으로만 보이고 바깥 서비스 이름은 쓰지 않는다.
// 출원지원 서버(에이프)의 5단계 출원 준비(아이디어 → 선행기술 조사 → 진단·보완 → 서류 작성 → 제출·관리·해외 출원)를 본문만 iframe 으로 넣고,
// 단계 탭·쪽 이동·이전/다음·남은 일·D-day·도움말은 이 페이지가 AIS 디자인으로 그린다 (에이프가 그릴 때마다 상태를 보내 준다).
//   /filing?p=단계            그 단계로 (에이프가 쪽을 바꾸면 주소도 따라 바뀐다)
//   /filing?cite=출원번호&title= 요약 화면의 특허를 비교 특허로 넣고 선행기술 조사로
//   /filing?cite=…&title=…&kw=…&field= 요약 화면의 '이 기술로 출원 준비': 키워드로 새 아이디어 후보를 만들고 그 특허를 비교 특허로
//   /filing?kw=키워드&field=   검색 키워드로 새 시나리오 시작

const STEP_ICONS = { idea: Lightbulb, prior: Search, diag: Stethoscope, draft: FileText, manage: Send } as const;
// 에이프가 첫 상태를 보내기 전에 보여 줄 기본 단계 (에이프 STEPS 와 같은 순서)
const step0 = { done: false, cur: false, visited: false, todo: [] };
const DEFAULT_STEPS: FilingState["steps"] = [
  { ...step0, id: "idea", t: "아이디어 정리", s: "무엇을 만들었나요", cur: true },
  { ...step0, id: "prior", t: "비슷한 특허 찾기", s: "이미 있는지 확인" },
  { ...step0, id: "diag", t: "특허 가능성 진단", s: "받을 수 있을까" },
  { ...step0, id: "draft", t: "서류 만들기", s: "발명 설명서·신청서" },
  { ...step0, id: "manage", t: "제출하고 챙기기", s: "비용·상담" },
];

// 처음 열 때(같은 탭에서 한 번): 결과물이 출원·등록을 보장하지 않는다는 안내 (owner). 단독 화면(public/filing-app)도 같은 안내를 띄운다.
const NOTICE_KEY = "filing_notice_seen";
const noticeSeen = () => { try { return sessionStorage.getItem(NOTICE_KEY) === "1"; } catch { return false; } };

const Filing = () => {
  useDocumentTitle("출원도우미");
  const [noticeOpen, setNoticeOpen] = useState(() => !noticeSeen());
  const closeNotice = () => { setNoticeOpen(false); try { sessionStorage.setItem(NOTICE_KEY, "1"); } catch { /* 저장이 막힌 브라우저: 이번 화면에서만 닫는다 */ } };
  const { settings } = useSiteSettings();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<FilingState | null>(null);
  const [frameTop, setFrameTop] = useState(0);
  const [todoOpen, setTodoOpen] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const enabled = filingEnabled(settings);
  const origin = filingOrigin(settings);

  // iframe 주소는 처음 들어올 때 한 번만 만든다 (바뀌면 iframe 이 다시 읽혀 작성 중인 화면이 날아간다). 강조색은 이 사이트의 --primary 그대로
  const src = useMemo(() => {
    const primary = typeof window !== "undefined" ? getComputedStyle(document.documentElement).getPropertyValue("--primary").trim() : "";
    return buildFilingSrc(settings, { page: params.get("p"), cite: params.get("cite"), title: params.get("title"), kw: params.get("kw"), field: params.get("field"), accent: primary ? `hsl(${primary})` : undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.filing_url]);
  const standalone = buildFilingStandaloneUrl(settings, { page: state?.step ?? params.get("p") });

  const post = useCallback((msg: Record<string, unknown>) => frameRef.current?.contentWindow?.postMessage(msg, origin), [origin]);

  useEffect(() => {
    if (!enabled) return;
    const onMessage = (ev: MessageEvent) => {
      if (frameRef.current && ev.source !== frameRef.current.contentWindow) return;
      const msg = parseFilingMessage(ev, origin);
      if (!msg) return;
      if (msg.type === "agri-ip:state") {
        setState(msg.state);
        // 에이프 쪽이 바뀌면 주소만 조용히 맞춘다 (새로고침·공유해도 같은 단계로)
        const page = msg.state.mode === "global" ? "global" : msg.state.step;
        const next = page && page !== "idea" ? `/filing?p=${encodeURIComponent(page)}` : "/filing";
        if (window.location.pathname + window.location.search !== next) window.history.replaceState(window.history.state, "", next);
      } else if (msg.type === "agri-ip:ais") {
        // 에이프의 'AIS로 분석' → 출원번호면 요약, 아니면 키워드 검색
        const q = msg.q.trim();
        if (!q) return;
        navigate(parseIpNumber(q) ? `/?patent=${encodeURIComponent(q)}` : `/search?keyword=${encodeURIComponent(q)}`);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [enabled, origin, navigate]);

  // 좁은 화면에서는 단계·쪽 칩이 옆으로 넘치므로, 지금 단계와 쪽이 늘 보이게 옮긴다
  useEffect(() => {
    barRef.current?.querySelectorAll<HTMLElement>('[aria-current="step"], [aria-current="page"]').forEach((el) => {
      const list = el.closest("ol");
      if (list && list.scrollWidth > list.clientWidth) list.scrollTo({ left: Math.max(0, el.offsetLeft - list.clientWidth / 2 + el.offsetWidth / 2), behavior: "smooth" });
    });
  }, [state?.step, state?.sub, state?.mode]);

  // iframe 은 화면 아래 끝까지: 위에 있는 머리글·단계 바 높이만큼 뺀다
  useLayoutEffect(() => {
    const measure = () => { const r = frameRef.current?.getBoundingClientRect(); if (r) setFrameTop(Math.round(r.top + window.scrollY)); };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [state?.subs.length, enabled, todoOpen]);

  const headerRight = (
    <>
      <Button asChild variant="outline" size="sm" className="rounded-full text-[11px] md:text-xs h-7 md:h-8 px-2.5 md:px-4 gap-1 md:gap-2 glossy-card btn-press font-medium">
        <a href={standalone} target="_blank" rel="noopener noreferrer" title="출원도우미를 새 창으로 엽니다" aria-label="새 창으로">
          <ExternalLink className="w-3 h-3 md:w-3.5 md:h-3.5" />
          <span className="hidden sm:inline">새 창으로</span>
        </a>
      </Button>
    </>
  );

  if (!enabled) {
    return (
      <PageLayout headerRight={headerRight} showFooterLogo={false}>
        <main className="container mx-auto px-4 py-16 max-w-xl text-center">
          <div className="w-12 h-12 rounded-2xl mx-auto mb-4 flex items-center justify-center" style={{ background: "var(--gradient-accent)" }}>
            <FileSignature className="w-5 h-5 text-white" />
          </div>
          <h1 className="text-xl font-bold text-foreground mb-2">출원도우미는 지금 꺼져 있습니다</h1>
          <p className="text-sm text-muted-foreground">공개 기간은 2027년 1월 31일까지입니다. 기간 중에는 관리자 페이지의 기능 설정에서 ‘출원도우미’를 켜면 이 메뉴가 열립니다.</p>
        </main>
      </PageLayout>
    );
  }

  const steps = state?.steps ?? DEFAULT_STEPS;
  const inGlobal = state?.mode === "global";
  const subs = state?.subs ?? [];
  const curIdx = steps.findIndex((s) => s.cur);
  // 남은 일: 들렀거나 지금 단계의 꼭 할 일만 (아직 가지 않은 단계는 재촉하지 않는다)
  const todoSteps = steps.filter((s) => (s.visited || s.cur) && s.todo.length);
  const todoN = todoSteps.reduce((n, s) => n + s.todo.length, 0);
  const pageTodo = !inGlobal && state ? (steps.find((s) => s.cur)?.todo ?? []).filter((t) => t.sub === state.sub) : [];
  const go = (step: string, sub: number) => { setTodoOpen(false); post({ type: "agri-ip:go", step, sub }); };

  return (
    <PageLayout headerRight={headerRight} showFooterLogo={false}>
      <Dialog open={noticeOpen} onOpenChange={(open) => { if (!open) closeNotice(); }}>
        <DialogContent data-filing-notice className="max-w-md [&>button:last-child]:hidden" onInteractOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>시작하기 전에 꼭 읽어 주세요</DialogTitle>
            <DialogDescription className="leading-relaxed text-foreground/80">
              출원도우미가 만든 진단 결과, 발명 설명서 초안, 출원서 같은 결과물은 참고 자료예요. <strong className="font-bold text-foreground">특허 출원이나 등록을 보장하지 않아요.</strong> 실제로 출원하기 전에는 변리사에게 검토를 받으세요.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={closeNotice} autoFocus>확인했어요</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <main aria-labelledby="filing-title" className="relative z-10">
        <h1 id="filing-title" className="sr-only">출원도우미</h1>
        {/* 단계 바 — AIS 디자인. 누르면 iframe 안 에이프가 그 단계로 간다 */}
        <div className="container mx-auto px-3 sm:px-4 md:px-6 pt-2 md:pt-3">
          <p className="mb-1.5 flex items-start gap-2 text-[11.5px] md:text-xs leading-relaxed text-muted-foreground" role="note">
            <span className="flex-shrink-0 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-200">개발 중</span>
            <span>출원도우미는 개발 중인 기능이라 실제 출원에 쓸 때 제한이 있을 수 있어요. 특허 가능성 판단과 명세서 초안은 참고 자료이며, 이 결과물이 특허 출원이나 등록을 보장하지 않습니다. 출원 대리·법률 감정은 변리사를 통해 진행해야 합니다.</span>
          </p>
          <div ref={barRef} className="glossy-card rounded-2xl md:rounded-3xl px-2.5 md:px-4 py-2 md:py-2.5">
            <div className="flex items-center gap-2 md:gap-3">
              <div className="hidden lg:flex items-center gap-2 pr-3 border-r border-border/60 flex-shrink-0">
                <div className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: "var(--gradient-accent)" }}>
                  <FileSignature className="w-4 h-4 text-white" />
                </div>
                <div className="leading-tight">
                  <p className="text-[13px] font-bold text-foreground">출원도우미</p>
                  <p className="text-[11px] text-muted-foreground truncate max-w-[160px]" title={state?.title || undefined}>{state?.title || "아이디어부터 제출까지"}</p>
                </div>
              </div>
              <ol className="flex items-center gap-1 md:gap-1.5 overflow-x-auto min-w-0 flex-1 py-0.5" aria-label="출원 준비 단계">
                {steps.map((s, i) => {
                  const Icon = STEP_ICONS[s.id as keyof typeof STEP_ICONS] ?? FileText;
                  const active = s.cur && !inGlobal;
                  const left = s.visited && !s.cur && s.todo.length > 0;
                  return (
                    <li key={s.id} className="flex items-center flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => post({ type: "agri-ip:go", step: s.id, sub: 0 })}
                        aria-current={active ? "step" : undefined}
                        aria-label={`${i + 1}단계 ${s.t}${s.done ? " (완료)" : left ? ` (남은 일 ${s.todo.length}개)` : ""}`}
                        title={`${i + 1}단계 ${s.t} · ${s.s}${s.todo.length ? `\n남은 일: ${s.todo.map((t) => t.t).join(", ")}` : ""}`}
                        className={`flex items-center gap-1.5 md:gap-2 rounded-full h-8 md:h-9 pl-1 pr-2.5 md:pr-3 text-[12px] md:text-[13px] font-semibold transition-all btn-press ${
                          active ? "text-white shadow-md" : s.done ? "text-primary bg-primary/5 hover:bg-primary/10" : "text-muted-foreground hover:bg-accent/60"
                        }`}
                        style={active ? { background: "var(--gradient-accent)" } : undefined}
                      >
                        <span className={`w-6 h-6 md:w-7 md:h-7 rounded-full flex items-center justify-center text-[11px] font-bold ${active ? "bg-white/20" : s.done ? "bg-primary text-white" : left ? "bg-amber-100 text-amber-800" : "bg-muted text-muted-foreground"}`}>
                          {s.done ? <Check className="w-3.5 h-3.5" /> : active ? <Icon className="w-3.5 h-3.5" /> : left ? s.todo.length : i + 1}
                        </span>
                        <span className="whitespace-nowrap">{s.t}</span>
                      </button>
                      {i < steps.length - 1 && <span className={`w-3 md:w-4 h-px mx-0.5 ${s.done ? "bg-primary/50" : "bg-border"}`} aria-hidden="true" />}
                    </li>
                  );
                })}
                {!state?.filingOnly && <li className="flex-shrink-0 pl-1 md:pl-2 ml-1 border-l border-border/60">
                  <button
                    type="button"
                    onClick={() => post({ type: "agri-ip:go", step: "global" })}
                    aria-current={inGlobal ? "page" : undefined}
                    className={`flex items-center gap-1.5 rounded-full h-8 md:h-9 px-2.5 md:px-3 text-[12px] md:text-[13px] font-semibold transition-all btn-press ${inGlobal ? "text-white shadow-md" : "text-muted-foreground hover:bg-accent/60"}`}
                    style={inGlobal ? { background: "var(--gradient-accent)" } : undefined}
                    title="키워드로 보는 농식품 해외 사업 인사이트"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span className="whitespace-nowrap">해외동향</span>
                  </button>
                </li>}
              </ol>
              <div className="flex items-center gap-1 flex-shrink-0">
                {state?.dday && (
                  <span className={`hidden md:inline-flex items-center rounded-full h-8 px-3 text-[12px] font-bold tabular-nums ${state.dday.warn ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary"}`} title={state.dday.label}>
                    {state.dday.text}
                  </span>
                )}
                <button type="button" onClick={() => post({ type: "agri-ip:open", panel: "help" })} className="inline-flex items-center justify-center w-8 h-8 md:w-9 md:h-9 rounded-full text-muted-foreground hover:bg-accent/60 transition-colors" title="도움말 · 진행 상황" aria-label="도움말">
                  <HelpCircle className="w-4 h-4" />
                </button>
              </div>
            </div>
            {/* 쪽 이동: 이 단계의 쪽들 + 이전/다음 */}
            {!inGlobal && state && (subs.length > 1 || state.prev || state.next) && (
              <div className="mt-1.5 pt-1.5 border-t border-border/50 flex items-center gap-2">
                <ol className="flex items-center gap-1 overflow-x-auto min-w-0 flex-1" aria-label="이 단계의 쪽">
                  {subs.length > 1 && subs.map((t, k) => (
                    <li key={t} className="flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => post({ type: "agri-ip:go", step: state.step, sub: k })}
                        aria-current={k === state.sub ? "step" : undefined}
                        className={`inline-flex items-center gap-1.5 rounded-full h-7 px-2.5 text-[11.5px] md:text-[12px] font-medium transition-colors ${
                          k === state.sub ? "bg-foreground text-background" : k < state.sub ? "text-primary hover:bg-primary/5" : "text-muted-foreground hover:bg-accent/60"
                        }`}
                      >
                        <span className="tabular-nums">{k + 1}</span>
                        {t}
                      </button>
                    </li>
                  ))}
                  {subs.length > 1 && <li className="pl-1 text-[11px] text-muted-foreground tabular-nums flex-shrink-0">{curIdx + 1}/{steps.length}단계 · {state.sub + 1}/{subs.length}쪽</li>}
                </ol>
                <div className="flex items-center gap-1 flex-shrink-0">
                  {todoN > 0 && (
                    <Button variant="outline" size="sm" onClick={() => setTodoOpen((v) => !v)} aria-expanded={todoOpen} aria-controls="filing-todo" className="h-8 rounded-full px-2.5 text-[12px] gap-1 border-amber-300 text-amber-800 hover:bg-amber-50 hover:text-amber-900" title="단계별로 아직 남은 일을 보고 바로 갑니다">
                      <ClipboardList className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">남은 일</span>
                      <span className="tabular-nums font-bold">{todoN}</span>
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" disabled={!state.prev} onClick={() => post({ type: "agri-ip:move", dir: -1 })} className="h-8 rounded-full px-2.5 text-[12px] gap-1 text-muted-foreground" title={state.prev || undefined} aria-label={state.prev ? `이전: ${state.prev}` : "이전"}>
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline max-w-[140px] truncate">{state.prev || "이전"}</span>
                  </Button>
                  {state.aiBusy ? (
                    <Button size="sm" disabled className="h-8 rounded-full px-3 text-[12px] gap-1.5 font-semibold" title="AI 분석이 끝나면 다음으로 넘어갈 수 있어요" aria-label={`AI가 ${state.aiBusy} 중입니다. 끝나면 다음으로 넘어갈 수 있어요`}>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span className="max-w-[160px] truncate">AI 분석 중…</span>
                    </Button>
                  ) : (
                  <Button size="sm" disabled={!state.next} onClick={() => post({ type: "agri-ip:move", dir: 1 })} className={`h-8 rounded-full px-3 text-[12px] gap-1 font-semibold btn-press ${state.coach === "next" && state.next ? "ring-2 ring-amber-400 ring-offset-2 ring-offset-background" : ""}`} title={state.next ? `${state.next}${pageTodo.length ? ` · 이 쪽에 남은 일: ${pageTodo.map((t) => t.t).join(", ")} (나중에 해도 됩니다)` : ""}` : undefined}>
                    {pageTodo.length > 0 && <span className="w-1.5 h-1.5 rounded-full bg-amber-300" aria-hidden="true" />}
                    <span className="max-w-[160px] truncate"><span className="hidden sm:inline">{state.next ? "다음: " : ""}</span>{state.next || "마지막 단계"}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </Button>
                  )}
                </div>
              </div>
            )}
            {/* 남은 일: 단계별 꼭 할 일 — 누르면 그 쪽으로 */}
            {todoOpen && todoN > 0 && !inGlobal && (
              <div id="filing-todo" className="mt-1.5 pt-2 border-t border-border/50">
                <p className="text-[12px] text-muted-foreground mb-1.5">출원 전에 끝내야 할 일입니다. 누르면 그 화면으로 갑니다. 순서대로 하지 않아도 괜찮아요.</p>
                <ul className="grid gap-1 sm:grid-cols-2">
                  {todoSteps.flatMap((s) => s.todo.map((t) => {
                    const n = steps.findIndex((x) => x.id === s.id) + 1;
                    return (
                      <li key={`${s.id}-${t.t}`}>
                        <button type="button" onClick={() => go(t.step, t.sub)} className="w-full flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[12.5px] hover:bg-accent/60 transition-colors">
                          <span className="flex-shrink-0 rounded-full bg-amber-100 text-amber-800 text-[11px] font-bold px-2 py-0.5">{n}단계 {s.t}</span>
                          <span className="min-w-0 flex-1 truncate text-foreground">{t.t}</span>
                          <ChevronRight className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                        </button>
                      </li>
                    );
                  }))}
                </ul>
              </div>
            )}
          </div>
        </div>
        <iframe
          ref={frameRef}
          src={src}
          title="출원도우미"
          className="block w-full border-0 bg-background mt-2"
          style={{ height: `calc(100dvh - ${frameTop}px)`, minHeight: 520 }}
          allow="clipboard-read; clipboard-write; fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
        />
        <p className="container mx-auto px-4 py-2.5 text-[11px] md:text-xs text-muted-foreground">
          작성 내용은 이 브라우저에만 저장됩니다{state?.api ? ` · ${state.api}` : ""}. 검색·AI 버튼을 누를 때만 그 내용이 서버로 갑니다. 화면이 보이지 않으면{" "}
          <a href={standalone} target="_blank" rel="noopener noreferrer" className="inline-flex items-center min-h-6 underline hover:text-foreground/70">새 창으로 열기</a>를 누르세요.
        </p>
      </main>
    </PageLayout>
  );
};

export default Filing;
