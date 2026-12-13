import type { PatentData } from "@/components/PatentSummary/types";
import type { CommercializationDetails } from "@/components/PatentSummary/commercialization";

export function sourceAvailability(data?: PatentData | null) {
  return {
    claims: !!data?.claims?.some(c => c.trim()),
    explanation: !!(data?.abstract?.trim() || data?.description?.trim()),
  };
}

/** Completeness of inputs and explanations, not a probability of success. */
export function assessmentEvidence(data: PatentData | undefined | null, details?: CommercializationDetails | null, sources = sourceAvailability(data)) {
  const checks = [
    ["청구항 원문", sources.claims],
    ["초록 또는 상세설명", sources.explanation],
    ["기술성·시장성·사업성 설명", details?.technologyReason?.trim() && details.marketReason?.trim() && details.businessReason?.trim()],
    ["TRL 판정 설명", details?.trl && details.trlReason?.trim()],
  ] as const;
  const missing = checks.filter(([, value]) => !value).map(([label]) => label);
  return { missing, label: !details ? "평가 보류" : !missing.length ? "4/4 확인" : (checks.length - missing.length) + "/4 확인" };
}

export function leadingIndices(values: (number | undefined | null)[]) {
  const scores = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const best = Math.max(...scores);
  return values.map(v => scores.length === values.length && scores.length > 1 && v === best);
}

/** Name only literal differences, not inferred differences in claim scope. */
export function titleDifference(source: string, other: string) {
  const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, "");
  return [...new Set(other.split(/[^가-힣a-z0-9]+/i).filter(w => w.length >= 2 &&
    !/^(제조방법|이용한|포함하는|방법|이를|위한|관한|이의|또는)$/.test(w) &&
    !normalize(source).includes(normalize(w))))].slice(0, 3);
}
