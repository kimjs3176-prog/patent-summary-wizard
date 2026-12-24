export const VIDEO_RE = /\.(mp4|webm|m4v|mov)$/i;

export function publicUrl(base: string, key: string) {
  return `${base}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

/** Object key behind a public URL, decoded so differently-encoded URLs of one file compare equal. */
export function keyFromUrl(base: string, url: string): string | null {
  if (!url?.startsWith(base + "/")) return null;
  try {
    return decodeURIComponent(url.slice(base.length + 1).split("?")[0]).normalize("NFC");
  } catch {
    return null;
  }
}

const DROP_SEGMENT = [
  /^(\d+\s*회차)?\s*(\d+\s*편)?$/, // 4회차, 1편, 4회차 1편
  /^\d{4}$/, // 0908 (date)
  /^\d{3,4}\s*[x×]\s*\d{3,4}$/i, // 2880 x 1152
  /^\d{3,4}p$/i,
  /^(편집|v\s*F|v\d+(\.\d+)*|final|최종)$/i,
  /^기술\s*소개\s*영상$/,
];

/** Title from a file name: "[분류] …" sets the category; numbering, dates, sizes and versions are dropped. */
export function titleFromKey(key: string): { title: string; category?: string } {
  let name = key.split("/").pop()!.replace(VIDEO_RE, "").normalize("NFC");
  let category: string | undefined;
  const m = name.match(/^\s*\[([^\]]+)\]\s*/);
  if (m) {
    category = m[1].trim();
    name = name.slice(m[0].length);
  }
  name = name.replace(/^\s*\d+\s*[.)]\s*/, "");
  const title = name
    .split("_")
    .map((s) => s.trim())
    .filter((s) => s && !DROP_SEGMENT.some((re) => re.test(s)))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return { title: title || name.trim() || key, category };
}

/**
 * 출원번호로 이름 붙인 파일(1020190145266.mp4, 10-2019-0145266.mp4)은 그 특허 요약서에 붙는 영상이다.
 * 반환값은 숫자 13자리 출원번호. 등록번호(10-2791393)나 제목으로 된 파일은 null — 홍보관 목록으로 간다.
 */
export function patentNumberFromKey(key: string): string | null {
  const name = key.split("/").pop()!.replace(/\.[a-z0-9]+$/i, "").trim();
  const m = name.match(/^([12]0)-?(\d{4})-?(\d{7})$/);
  if (!m) return null;
  const year = Number(m[2]);
  // 연도 자리가 출원 연도가 아니면 등록번호(1027913930000)를 붙여 쓴 것이다.
  if (year < 1947 || year > new Date().getFullYear() + 1) return null;
  return m[1] + m[2] + m[3];
}

export type PatentVideo = { url: string; poster?: string };

/** 버킷 목록에서 특허별 영상 표를 만든다. 같은 이름의 .jpg가 있으면 썸네일로 쓴다. */
export function patentVideosFromKeys(base: string, keys: string[]): Record<string, PatentVideo> {
  const all = new Set(keys);
  const out: Record<string, PatentVideo> = {};
  for (const key of [...keys].sort()) {
    if (!VIDEO_RE.test(key)) continue;
    const num = patentNumberFromKey(key);
    if (!num || out[num]) continue;
    const stem = key.replace(/\.[a-z0-9]+$/i, "");
    const poster = [".jpg", ".jpeg", ".png", ".webp"].map((e) => stem + e).find((k) => all.has(k));
    out[num] = { url: publicUrl(base, key), ...(poster ? { poster: publicUrl(base, poster) } : {}) };
  }
  return out;
}
