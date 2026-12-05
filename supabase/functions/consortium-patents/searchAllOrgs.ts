import { CONSORTIUM_ORGS, consortiumOrgForApplicant, orgNames } from "../_shared/consortiumOrgs.ts";

export const CONSORTIUM_SEARCH_NAMES = [...new Set(CONSORTIUM_ORGS.flatMap(orgNames))];
export const SEARCH_BATCH_SIZE = 8;
interface PendingScope { scope: number; page: number; failed: boolean }
export interface ConsortiumCursor {
  version: 1;
  keyword: string;
  pending: PendingScope[];
  totals: number[];
}

/** Only server-owned scope indexes are accepted, never caller-supplied applicants or URLs. */
export function validConsortiumCursor(value: unknown, keyword: string): value is ConsortiumCursor {
  if (!value || typeof value !== "object") return false;
  const cursor = value as Partial<ConsortiumCursor>;
  const size = CONSORTIUM_SEARCH_NAMES.length;
  if (cursor.version !== 1 || cursor.keyword !== keyword || !Array.isArray(cursor.pending) || !Array.isArray(cursor.totals)) return false;
  if (cursor.pending.length > size || cursor.totals.length !== size || !cursor.totals.every((n) => Number.isSafeInteger(n) && n >= 0)) return false;
  const seen = new Set<number>();
  return cursor.pending.every((entry) => {
    if (!entry || typeof entry !== "object" || !Number.isSafeInteger(entry.scope) || entry.scope < 0 || entry.scope >= size ||
      !Number.isSafeInteger(entry.page) || entry.page < 1 || entry.page >= Number.MAX_SAFE_INTEGER || typeof entry.failed !== "boolean" || seen.has(entry.scope)) return false;
    seen.add(entry.scope);
    return true;
  });
}

export interface SearchPatent {
  applicationNumber: string;
  applicant: string;
  status: string;
  applicationDate: string;
}

/** Query within each applicant scope, never a newest-national-results sample. */
export async function searchConsortiumPage<T extends SearchPatent>(
  page: number,
  rows: number,
  fetchPage: (applicant: string, page: number, rows: number) => Promise<{ total: number; items: T[] }>,
  options: { keyword?: string; cursor?: ConsortiumCursor; batchSize?: number } = {},
) {
  const keyword = options.keyword ?? "";
  if (options.cursor && !validConsortiumCursor(options.cursor, keyword)) throw new Error("Invalid search cursor");
  const cursor: ConsortiumCursor = options.cursor ?? {
    version: 1, keyword,
    pending: CONSORTIUM_SEARCH_NAMES.map((_name, scope) => ({ scope, page, failed: false })),
    totals: CONSORTIUM_SEARCH_NAMES.map(() => 0),
  };
  const batchSize = Math.max(1, Math.min(CONSORTIUM_SEARCH_NAMES.length, options.batchSize ?? SEARCH_BATCH_SIZE));
  const batch = cursor.pending.slice(0, batchSize);
  const pending = cursor.pending.slice(batchSize);
  const totals = [...cursor.totals];
  // Keep slots in queue order, independent of upstream response timing.
  const results: ({ entry: PendingScope; result?: { total: number; items: T[] } })[] = new Array(batch.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, batch.length) }, async () => {
    while (next < batch.length) {
      const index = next++;
      const entry = batch[index];
      try {
        results[index] = { entry, result: await fetchPage(CONSORTIUM_SEARCH_NAMES[entry.scope], entry.page, rows) };
      } catch {
        // Retain the same scope/page for retry; never turn a failure into an empty hit.
        results[index] = { entry };
      }
    }
  }));
  const unique = new Map<string, T>();
  for (const { entry, result } of results) {
    if (!result) {
      pending.push({ ...entry, failed: true });
      continue;
    }
    totals[entry.scope] = result.total;
    if (entry.page * rows < result.total) pending.push({ scope: entry.scope, page: entry.page + 1, failed: false });
    for (const patent of result.items) {
      if (!patent.applicationNumber || /(거절|소멸|취하|포기|무효)/.test(patent.status)) continue;
      if (!consortiumOrgForApplicant(patent.applicant)) continue;
      unique.set(patent.applicationNumber, patent);
    }
  }
  return {
    total: totals.reduce((sum, total) => sum + total, 0),
    page,
    hasMore: pending.length > 0,
    cursor: pending.length ? { version: 1 as const, keyword, pending, totals } : null,
    progress: { completed: CONSORTIUM_SEARCH_NAMES.length - pending.length, total: CONSORTIUM_SEARCH_NAMES.length, failed: pending.filter((entry) => entry.failed).length },
    items: [...unique.values()].sort((a, b) => b.applicationDate.localeCompare(a.applicationDate)),
  };
}