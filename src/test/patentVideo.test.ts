import { describe, expect, it } from "vitest";
import { patentNumberFromKey, patentVideosFromKeys } from "../../supabase/functions/sync-r2-videos/videoKeys";
import { findPatentVideo } from "@/lib/patentVideo";

const BASE = "https://pub-x.r2.dev";

describe("출원번호로 올린 영상", () => {
  it("출원번호 이름의 파일만 특허 영상으로 본다", () => {
    expect(patentNumberFromKey("1020190145266.mp4")).toBe("1020190145266");
    expect(patentNumberFromKey("patents/10-2019-0145266.mp4")).toBe("1020190145266");
    expect(patentNumberFromKey("1027913930000.mp4")).toBeNull(); // 등록번호
    expect(patentNumberFromKey("4. 기술소개영상_신규 보리 계통_vF.mp4")).toBeNull();
  });

  it("같은 이름의 썸네일을 함께 묶고, 제목으로 된 영상은 넣지 않는다", () => {
    const map = patentVideosFromKeys(BASE, [
      "1020190145266.mp4", "1020190145266.jpg", "1020190145266.srt",
      "1020210079188.mp4", "1편_육류숙성.mp4",
    ]);
    expect(map).toEqual({
      "1020190145266": { url: `${BASE}/1020190145266.mp4`, poster: `${BASE}/1020190145266.jpg` },
      "1020210079188": { url: `${BASE}/1020210079188.mp4` },
    });
  });

  it("요약서는 출원번호가 같은 영상만 찾는다", () => {
    const raw = JSON.stringify({ "1020190145266": { url: `${BASE}/1020190145266.mp4` } });
    expect(findPatentVideo(raw, "1020190145266")?.url).toBe(`${BASE}/1020190145266.mp4`);
    expect(findPatentVideo(raw, undefined, "10-2019-0145266")?.url).toBe(`${BASE}/1020190145266.mp4`);
    expect(findPatentVideo(raw, "1020200000001", "10-2791393")).toBeNull();
    expect(findPatentVideo("not json", "1020190145266")).toBeNull();
    expect(findPatentVideo(JSON.stringify({ "1020190145266": { url: "javascript:alert(1)" } }), "1020190145266")).toBeNull();
  });
});
