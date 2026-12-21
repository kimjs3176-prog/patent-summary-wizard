import type { SafeFetchOptions } from "@/lib/safeFetch";

/**
 * How the browser waits for search-patents.
 *
 * The server bounds a search to 20~25s (search-patents/searchBudget.ts) and answers
 * with whatever it found. A search that ran out of time or reported an upstream failure
 * is not sent again automatically: the repeat would run the same dozens of KIPRIS calls
 * on top of the first one, which is what stretched slow searches into minutes. The user
 * retries with the button instead. Only a server that could not start (503) or a dropped
 * connection is retried once.
 */
export const SEARCH_REQUEST: Pick<SafeFetchOptions, "timeoutMs" | "retries" | "retryTimeouts" | "retryOn"> = {
  timeoutMs: 35_000,
  retries: 1,
  retryTimeouts: false,
  retryOn: (status) => status === 503,
};
