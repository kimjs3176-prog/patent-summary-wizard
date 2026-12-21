import { describe, expect, it } from "vitest";
import {
  createSearchBudget, MIN_ATTEMPT_MS, runPool, SEARCH_BUDGET_MS, FIELD_SEARCH_BUDGET_MS,
  UPSTREAM_ATTEMPT_MS, UPSTREAM_DOWN_AFTER, FIRST_ANSWER_ATTEMPT_MS,
} from "../../supabase/functions/search-patents/searchBudget";
import { SEARCH_REQUEST } from "@/lib/searchRequest";

const clock = () => {
  let t = 0;
  return { now: () => t, tick: (ms: number) => { t += ms; } };
};

describe("검색 시간 한도", () => {
  it("첫 응답 전에는 느린 외부 조회를 더 오래 기다리고, 그래도 전체 한도는 넘지 않는다", () => {
    const c = clock();
    const budget = createSearchBudget(SEARCH_BUDGET_MS, c.now);
    expect(budget.attemptMs()).toBe(FIRST_ANSWER_ATTEMPT_MS);
    expect(FIRST_ANSWER_ATTEMPT_MS).toBeGreaterThan(UPSTREAM_ATTEMPT_MS);
    expect(FIRST_ANSWER_ATTEMPT_MS).toBeLessThan(SEARCH_BUDGET_MS);
    c.tick(SEARCH_BUDGET_MS - 5000);
    expect(budget.attemptMs()).toBe(5000);
    budget.record(true);
    expect(budget.attemptMs()).toBe(5000);
  });

  it("한도가 거의 끝나면 새 외부 조회를 시작하지 않고, 진행 중인 조회도 한도 안에서 끝난다", () => {
    const c = clock();
    const budget = createSearchBudget(SEARCH_BUDGET_MS, c.now);
    budget.record(true);
    expect(budget.canStart()).toBe(true);
    expect(budget.attemptMs()).toBe(UPSTREAM_ATTEMPT_MS);

    c.tick(SEARCH_BUDGET_MS - 3000);
    expect(budget.canStart()).toBe(true);
    expect(budget.attemptMs()).toBe(3000);

    c.tick(3000 - MIN_ATTEMPT_MS + 1);
    expect(budget.canStart()).toBe(false);
  });

  it("한 번도 응답이 없이 기관 한 바퀴가 실패하면 외부 장애로 보고 더 보내지 않는다", () => {
    const budget = createSearchBudget(SEARCH_BUDGET_MS, clock().now);
    for (let i = 0; i < UPSTREAM_DOWN_AFTER - 1; i++) budget.record(false);
    expect(budget.canStart()).toBe(true);
    budget.record(false);
    expect(budget.upstreamDown()).toBe(true);
    expect(budget.canStart()).toBe(false);
  });

  it("응답이 한 번이라도 온 뒤의 실패는 장애로 보지 않는다", () => {
    const budget = createSearchBudget(SEARCH_BUDGET_MS, clock().now);
    budget.record(true);
    for (let i = 0; i < 10; i++) budget.record(false);
    expect(budget.upstreamDown()).toBe(false);
    expect(budget.canStart()).toBe(true);
  });

  it("재시도는 외부가 응답한 적이 있고 시간이 남았을 때만 한다", () => {
    const c = clock();
    const budget = createSearchBudget(SEARCH_BUDGET_MS, c.now);
    expect(budget.canRetry()).toBe(false);
    budget.record(true);
    expect(budget.canRetry()).toBe(true);
    c.tick(SEARCH_BUDGET_MS - MIN_ATTEMPT_MS);
    expect(budget.canRetry()).toBe(false);
  });

  it("화면이 기다리는 시간은 서버 한도보다 길고, 시간 초과·외부 실패(502)는 자동으로 다시 보내지 않는다", () => {
    expect(SEARCH_REQUEST.timeoutMs).toBeGreaterThan(FIELD_SEARCH_BUDGET_MS + 5000);
    expect(SEARCH_REQUEST.timeoutMs).toBeGreaterThan(SEARCH_BUDGET_MS + 5000);
    expect(SEARCH_REQUEST.retryTimeouts).toBe(false);
    expect(SEARCH_REQUEST.retryOn?.(502)).toBe(false);
    expect(SEARCH_REQUEST.retryOn?.(206)).toBe(false);
    expect(SEARCH_REQUEST.retryOn?.(503)).toBe(true);
  });
});

describe("동시 조회 묶음", () => {
  it("정한 수만큼만 동시에 보내고, 느린 조회 하나가 나머지를 막지 않는다", async () => {
    let active = 0;
    let peak = 0;
    const done: number[] = [];
    const tasks = Array.from({ length: 10 }, (_, i) => async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, i === 0 ? 60 : 5));
      active--;
      return i;
    });
    await runPool(tasks, (v) => done.push(v), () => true, 3);
    expect(peak).toBe(3);
    expect(done).toHaveLength(10);
    expect(done[done.length - 1]).toBe(0);
  });

  it("충분히 모였거나 한도가 끝나면 남은 조회를 시작하지 않는다", async () => {
    const started: number[] = [];
    const got: number[] = [];
    const tasks = Array.from({ length: 12 }, (_, i) => async () => { started.push(i); return i; });
    await runPool(tasks, (v) => got.push(v), () => got.length < 4, 2);
    expect(started.length).toBeLessThanOrEqual(5);
    expect(started.length).toBeGreaterThanOrEqual(4);
  });
});
