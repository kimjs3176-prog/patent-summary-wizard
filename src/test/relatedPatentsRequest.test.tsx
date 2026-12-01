import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RelatedPatentsCompact } from "../components/PatentSummary/RelatedPatentsCompact";
import { safeFetch } from "../lib/safeFetch";

vi.mock("../lib/safeFetch", () => ({ safeFetch: vi.fn() }));

describe("유사 특허 요청 원문 보존", () => {
  it("관련 특허가 없어도 제목을 줄여 재추천하지 않고 출원·등록번호를 함께 전달", async () => {
    vi.mocked(safeFetch).mockResolvedValue(new Response(JSON.stringify({ success: true, patents: [] })));
    render(<RelatedPatentsCompact patentData={{
      titleKo: "쌀 호두과자 및 이의 제조 방법",
      abstract: "아로미 품종 및 미호 품종의 쌀가루를 이용하여 호두과자 반죽을 제조한다.",
      patentNumber: "10-2022-0178869", applicationNumber: "1020220178869", registrationNumber: "10-3015952",
    }} />);
    await screen.findByText("기능·특징이 유사한 특허를 찾지 못했습니다.");
    await waitFor(() => expect(safeFetch).toHaveBeenCalledTimes(1));
    const options = vi.mocked(safeFetch).mock.calls[0]?.[1];
    const body = JSON.parse(String(options?.body));
    expect(body.title).toBe("쌀 호두과자 및 이의 제조 방법");
    expect(body.abstract).toContain("아로미 품종 및 미호 품종");
    expect(body.sourcePatentNumbers).toEqual(["10-2022-0178869", "1020220178869", "10-3015952"]);
  });
});