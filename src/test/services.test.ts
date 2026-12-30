import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { heroCtaServices, isServiceActive, headerBadgeServices, SERVICES, TECH_TRANSFER_URL, visibleServices } from "@/lib/services";

const byKey = (k: string) => SERVICES.find((s) => s.key === k)!;

describe("service menu", () => {
  beforeEach(() => vi.setSystemTime(new Date("2026-12-01T10:44:00+09:00")));
  afterEach(() => vi.useRealTimers());

  it("opens 출원도우미 during the public period unless disabled", () => {
    expect(visibleServices({}).map((s) => s.key)).toContain("filing");
    expect(visibleServices({ feature_filing: "false" }).map((s) => s.key)).not.toContain("filing");
    expect(visibleServices({ feature_filing: "true" }).map((s) => s.key)).toContain("filing");
  });

  it("includes 출원도우미 in the desktop header while public, and leaves out the two hero-foot entries (owner)", () => {
    expect(headerBadgeServices({}).map((s) => s.key)).toContain("filing");
    const keys = headerBadgeServices({ feature_filing: "true" }).map((s) => s.key);
    expect(keys).toContain("filing");
    expect(keys).not.toContain("home");
    expect(keys).not.toContain("potential");
    expect(keys).not.toContain("consortium");
    // Their own entries stay at the foot of the home hero, and the mobile menu panel still lists them.
    expect(visibleServices({}).map((s) => s.key)).toEqual(expect.arrayContaining(["potential", "consortium"]));
    // 출원도우미 still follows the feature_filing setting in the bar.
    expect(headerBadgeServices({ feature_filing: "false" }).map((s) => s.key)).not.toContain("filing");
  });

  it("removes 출원도우미 from all menus at the February 2027 cutoff", () => {
    vi.setSystemTime(new Date("2027-02-01T00:00:00+09:00"));
    expect(visibleServices({ feature_filing: "true" }).map((s) => s.key)).not.toContain("filing");
    expect(headerBadgeServices({ feature_filing: "true" }).map((s) => s.key)).not.toContain("filing");
  });

  it("leaves 기술소개영상 out of the desktop header badges (owner)", () => {
    expect(headerBadgeServices({}).map((s) => s.key)).not.toContain("videos");
    // The page stays reachable: the mobile menu panel lists it and the home 영상 section links to it.
    expect(visibleServices({}).map((s) => s.key)).toContain("videos");
  });

  it("gives 무상기술이전 and, to its right, 식품기술이전 협의체 their own entries at the bottom of the home hero (owner)", () => {
    expect(heroCtaServices({}).map((s) => s.key)).toEqual(["potential", "consortium"]);
    // The hero entry reads the same visible list as the menu, so it can never point at a hidden service.
    expect(heroCtaServices({})).toEqual(
      visibleServices({}).filter((s) => s.key === "potential" || s.key === "consortium"),
    );
  });

  it("sends 기술이전 신청 to the NTIS 기술사업화 지원 page", () => {
    expect(TECH_TRANSFER_URL).toBe("https://www.ntis.go.kr/rndtema/koat.do");
  });

  it("marks 홈 active on the home page and on search results", () => {
    expect(isServiceActive(byKey("home"), "/")).toBe(true);
    expect(isServiceActive(byKey("home"), "/search")).toBe(true);
    expect(isServiceActive(byKey("home"), "/finder")).toBe(false);
    expect(isServiceActive(byKey("finder"), "/finder")).toBe(true);
  });
});
