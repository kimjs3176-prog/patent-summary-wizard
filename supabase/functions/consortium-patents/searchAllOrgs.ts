import { CONSORTIUM_ORGS, consortiumOrgForApplicant, orgNames } from "../_shared/consortiumOrgs.ts";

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
) {
  const names = [...new Set(CONSORTIUM_ORGS.flatMap(orgNames))];
  const results: { total: number; items: T[] }[] = [];
  let next = 0;
  // Bound upstream concurrency; a failed scope must not masquerade as an empty search.
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < names.length) {
      const name = names[next++];
      results.push(await fetchPage(name, page, rows));
    }
  }));
  const unique = new Map<string, T>();
  for (const result of results) for (const patent of result.items) {
    if (!patent.applicationNumber || /(거절|소멸|취하|포기|무효)/.test(patent.status)) continue;
    if (!consortiumOrgForApplicant(patent.applicant)) continue;
    unique.set(patent.applicationNumber, patent);
  }
  return {
    total: results.reduce((sum, result) => sum + result.total, 0),
    page,
    hasMore: results.some((result) => page * rows < result.total),
    items: [...unique.values()].sort((a, b) => b.applicationDate.localeCompare(a.applicationDate)),
  };
}