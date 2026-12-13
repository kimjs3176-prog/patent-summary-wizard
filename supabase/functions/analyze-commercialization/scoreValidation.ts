/** Accept a single measurement only. Never concatenate a range or denominator. */
export function parseTrl(value: unknown): number | null {
  const m = /^(?:TRL\s*[:：]?\s*)?([1-9])(?:\.0+)?(?:\s*\/\s*9|\s*단계)?$/i.exec(String(value ?? "").trim());
  return (typeof value === "number" || typeof value === "string") && m ? Number(m[1]) : null;
}

export function parseScore(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const m = /^(\d+(?:\.\d+)?)(?:\s*점|\s*\/\s*100)?$/.exec(String(value).trim());
  const n = m ? Number(m[1]) : NaN;
  return n >= 1 && n <= 100 ? Math.round(n) : null;
}

export function validAssessment(scores: Record<string, unknown>) {
  return parseTrl(scores.trl) !== null &&
    ["technologyScore", "marketScore", "businessScore"].every(k => parseScore(scores[k]) !== null);
}
