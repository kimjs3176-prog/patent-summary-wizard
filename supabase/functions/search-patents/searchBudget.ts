/**
 * Time budget for one search request.
 *
 * A search fans out to KIPRIS dozens of times. When KIPRIS is slow, waiting out every
 * call (12s timeout + retry, batch after batch) kept a request alive for 60~100s —
 * longer than the browser waits — and the browser's own retry then stacked a second
 * and third copy of the same fan-out on the struggling upstream. The budget bounds
 * the whole request instead: calls never outlive it, nothing new starts once it is
 * nearly spent, and a dead upstream is given up on after one full round.
 */

/** Whole-request ceilings. Must stay below the browser's wait in src/lib/searchRequest.ts. */
export const SEARCH_BUDGET_MS = 20_000;
export const FIELD_SEARCH_BUDGET_MS = 25_000;
/** One upstream attempt once KIPRIS has answered in this request. Healthy KIPRIS answers in 1~3s. */
export const UPSTREAM_ATTEMPT_MS = 8_000;
/**
 * Attempts before the first answer wait longer: a slow-but-alive KIPRIS answers in 9~15s,
 * and cutting it at 8s turned every search into "upstream failed" although results were coming.
 */
export const FIRST_ANSWER_ATTEMPT_MS = 16_000;
/** Below this much time left a new call cannot realistically finish. */
export const MIN_ATTEMPT_MS = 1_500;
/** This many failures with no success at all means the upstream is down (one round of institutes). */
export const UPSTREAM_DOWN_AFTER = 4;
export const UPSTREAM_CONCURRENCY = 6;

export interface SearchBudget {
  elapsed(): number;
  remaining(): number;
  /** No success yet and a full round failed. */
  upstreamDown(): boolean;
  /** A new upstream call may begin. */
  canStart(): boolean;
  /** Timeout for the next attempt, capped by what is left of the budget. */
  attemptMs(): number;
  /** Retry only an upstream that has answered in this request, and only with time left. */
  canRetry(): boolean;
  record(ok: boolean): void;
  /** A planned call that was not sent (budget spent or upstream down). */
  skip(): void;
  readonly stats: { ok: number; failed: number; skipped: number };
}

export function createSearchBudget(totalMs: number, now: () => number = Date.now): SearchBudget {
  const startedAt = now();
  const stats = { ok: 0, failed: 0, skipped: 0 };
  const remaining = () => Math.max(0, totalMs - (now() - startedAt));
  const upstreamDown = () => stats.ok === 0 && stats.failed >= UPSTREAM_DOWN_AFTER;
  return {
    stats,
    elapsed: () => now() - startedAt,
    remaining,
    upstreamDown,
    canStart: () => remaining() >= MIN_ATTEMPT_MS && !upstreamDown(),
    attemptMs: () => Math.max(1, Math.min(stats.ok === 0 ? FIRST_ANSWER_ATTEMPT_MS : UPSTREAM_ATTEMPT_MS, remaining())),
    canRetry: () => stats.ok > 0 && remaining() >= MIN_ATTEMPT_MS * 2,
    record: (ok) => { if (ok) stats.ok++; else stats.failed++; },
    skip: () => { stats.skipped++; },
  };
}

/**
 * Run tasks with a fixed number of workers. Unlike fixed batches, a slow call never
 * holds back the other workers. `keepGoing` is asked before each task starts; once it
 * says no, the remaining tasks are not started.
 */
export async function runPool<T>(
  tasks: Array<() => Promise<T>>,
  onResult: (value: T) => void,
  keepGoing: () => boolean = () => true,
  concurrency = UPSTREAM_CONCURRENCY,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < tasks.length && keepGoing()) {
      const task = tasks[next++];
      onResult(await task());
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker));
}
