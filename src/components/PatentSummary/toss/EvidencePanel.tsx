import { assessmentEvidence } from "@/lib/assessmentEvidence";
import type { PatentData, SummaryGenerationMeta } from "../types";
import type { CommercializationDetails } from "../commercialization";

const labels = { claims: "청구항", abstract: "초록", description: "상세설명" };

export function EvidencePanel({ data, details, meta }: {
  data?: PatentData | null; details: CommercializationDetails | null; meta?: SummaryGenerationMeta | null;
}) {
  const check = assessmentEvidence(data, details);
  const uses = meta?.applications ?? [];
  return (
    <details className="ais-web-only my-4 rounded-xl bg-emerald-50/70 px-4 py-3 text-sm text-slate-800">
      <summary className="cursor-pointer font-semibold">분석 근거 보기 · 평가 자료 {check.label} · 용도 원문 {uses.length}건</summary>
      <div className="mt-3 space-y-3 leading-relaxed">
        <p>{check.missing.length ? "추가 확인이 필요한 자료 — " + check.missing.join(", ") : "청구항, 초록 또는 상세설명, 세부 점수 설명과 TRL 설명이 있습니다."}</p>
        <p>자료가 갖춰진 정도를 표시합니다. 사업화 점수와 TRL은 AI 추정이며, 실증 여부는 별도 확인이 필요합니다.</p>
        {uses.map((use, i) => (
          <section key={i} className="border-t border-emerald-900/10 pt-2">
            <b className="text-emerald-800">{labels[use.source]} · {use.label}</b>
            <blockquote className="mt-1 break-words">{use.evidence}</blockquote>
          </section>
        ))}
        {!!meta?.unverifiedApplications?.length && <p>원문 대조 필요 · {meta.unverifiedApplications.join(", ")}</p>}
        {!uses.length && <p>이 요약서에 연결된 용도 원문이 없습니다.</p>}
      </div>
    </details>
  );
}
