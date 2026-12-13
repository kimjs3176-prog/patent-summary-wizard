import { useSummaryTask } from "./summaryReady";
import { titleDifference } from "@/lib/assessmentEvidence";
import { useEffect, useState } from "react";
import { Loader2, Link2 } from "lucide-react";
import { PatentData } from "./types";
import { safeFetch } from "@/lib/safeFetch";

interface AiRecommendedPatent {
  patentId: string;
  title: string;
  assignee?: string;
  publicationDate?: string;
  snippet?: string;
  matchedKeywords?: string[];
  relevanceGroup?: number;
}

interface Props {
  patentData: PatentData;
  onPatentClick?: (patentNumber: string) => void;
}

function truncate(s: string, n: number) {
  if (!s) return "";
  return s.length > n ? s.substring(0, n - 1) + "…" : s;
}

export function RelatedPatentsCompact({ patentData, onPatentClick }: Props) {
  const [patents, setPatents] = useState<AiRecommendedPatent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [partial, setPartial] = useState(false);
  const [retry, setRetry] = useState(0);
  const title = patentData.titleKo || patentData.title || "";
  useSummaryTask("related", !!title && (loading || (!patents.length && !error)));
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const run = async () => {
      if (!patentData?.title && !patentData?.titleKo) return;
      setPartial(false);
      setLoading(true);
      setError(null);
      setPatents([]);

      const sourcePatentNumbers = [patentData.patentNumber, patentData.displayNumber, patentData.applicationNumber, patentData.registrationNumber]
        .filter((n): n is string => Boolean(n));
      const callRecommend = async () => {
        const res = await safeFetch(
          `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/recommend-similar-patents`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY}`,
            },
            body: JSON.stringify({
              title: patentData.titleKo || patentData.title || "",
              abstract: patentData.abstract || "",
              classifications: patentData.classifications || [],
              patentNumber: patentData.patentNumber || patentData.displayNumber || "",
              sourcePatentNumbers,
            }),
            signal: controller.signal,
            timeoutMs: 30000,
            retries: 1,
          }
        );
        if (!res.ok) throw new Error("조회 실패");
        return res.json();
      };

      const dedupe = (list: AiRecommendedPatent[]) => {
        const cur = (patentData.patentNumber || patentData.displayNumber || patentData.applicationNumber || "").replace(/[^0-9]/g, "");
        return list.filter((p) => {
          const pn = (p.patentId || "").replace(/[^0-9]/g, "");
          if (!pn || !cur) return true;
          return !(pn.includes(cur) || cur.includes(pn));
        });
      };

      try {
        const json = await callRecommend();
        if (!json.success || !Array.isArray(json.patents)) throw new Error("조회 실패");
        const list: AiRecommendedPatent[] = json.patents;
        const filtered = dedupe(list);

        if (cancelled) return;
        setPartial(!!json.partial);
        if (json.partial && !filtered.length) {
          setError("일부만 조회되어 유사특허 여부를 확인하지 못했습니다.");
        } else if (filtered.length === 0) {
          setError("기능·특징이 유사한 특허를 찾지 못했습니다.");
        } else {
          setPatents(filtered.slice(0, 6));
        }
      } catch (e) {
        if (!cancelled) setError("관련 특허를 불러오지 못했습니다.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    run();
    return () => { cancelled = true; controller.abort(); };
  }, [patentData, retry]);

  if (loading) {
    return (
      <div className="ais-pending flex items-center gap-2 py-3 text-[13px] text-[#6B7684]">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>기능·특징이 유사한 특허를 찾는 중…</span>
      </div>
    );
  }

  const retryButton = <button type="button" className="ais-web-only ml-2 underline" onClick={() => setRetry(n => n + 1)}>다시 조회</button>;
  if (error) {
    return <p className="text-[13px] text-[#6B7684] py-2">{error}{retryButton}</p>;
  }

  if (patents.length === 0) return null;

  return (
    <>
    {partial && <p className="ds-wait">일부 조회 결과입니다.{retryButton}</p>}
    <ul className="divide-y divide-[#E5E8EB]">
      {patents.map((p, i) => {
        const differences = titleDifference(title, p.title);
        return (
          <li key={p.patentId || i}>
            <button
              onClick={() => onPatentClick?.(p.patentId)}
              className="w-full flex items-center justify-between gap-3 py-3 px-1 text-left hover:bg-white/60 rounded-lg transition-colors group"
            >
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-semibold text-[#191F28] group-hover:text-[#10B981] flex items-start gap-1.5 leading-[1.45]">
                  <Link2 className="w-3.5 h-3.5 shrink-0 mt-[3px] text-[#6B7684] group-hover:text-[#10B981]" />
                  <span className="min-w-0 break-keep">{p.title}</span>
                </p>
                <p className="text-xs text-[#4E5968] tabular-nums mt-0.5 pl-5">
                  {p.patentId}{p.assignee ? ` · ${truncate(p.assignee, 24)}` : ""}
                </p>
              </div>
            </button>
            <div className="ais-web-only pl-6 pb-2 text-xs leading-relaxed text-slate-600">
              {!!p.matchedKeywords?.length && <p>추천 단서 · {p.matchedKeywords.join(", ")}</p>}
              {!!differences.length && <p>이 특허 제목에만 있는 표현 · {differences.join(", ")}</p>}
            </div>
          </li>
        );
      })}
    </ul>
    </>
  );
}