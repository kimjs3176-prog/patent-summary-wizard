// 특허별 기술소개영상: 영상 저장소에 출원번호로 올린 파일(1020190145266.mp4)을
// sync-r2-videos가 site_settings.patent_videos 표로 적어 두고, 요약서가 그 표에서 찾는다.
export type PatentVideo = { url: string; poster?: string };

const VIDEO_URL = /^https:\/\/[^\s]+\.(mp4|webm|m4v|mov)$/i;
const IMAGE_URL = /^https:\/\/[^\s]+\.(jpe?g|png|webp)$/i;

/** 저장된 표에서 이 특허(출원번호 우선)의 영상을 찾는다. 표가 깨졌거나 주소가 영상이 아니면 null. */
export function findPatentVideo(raw: string | undefined, ...numbers: (string | undefined | null)[]): PatentVideo | null {
  if (!raw) return null;
  let map: unknown;
  try { map = JSON.parse(raw); } catch { return null; }
  if (!map || typeof map !== "object" || Array.isArray(map)) return null;
  for (const n of numbers) {
    const digits = String(n ?? "").replace(/\D/g, "");
    if (digits.length !== 13) continue; // 출원번호만 (등록번호 9자리는 다른 특허의 출원번호와 겹치지 않게 제외)
    const hit = (map as Record<string, unknown>)[digits] as PatentVideo | undefined;
    if (hit && typeof hit.url === "string" && VIDEO_URL.test(hit.url)) {
      return { url: hit.url, ...(typeof hit.poster === "string" && IMAGE_URL.test(hit.poster) ? { poster: hit.poster } : {}) };
    }
  }
  return null;
}
