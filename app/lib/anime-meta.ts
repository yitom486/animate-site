export type InfoboxItem = {
  key: string;
  value: string | Array<string | { v: string }>;
};

export type AnimeCardData = {
  id: number;
  name: string;
  name_cn: string;
  type?: number;
  date?: string;
  air_date?: string;
  platform?: string;
  images?: {
    large?: string;
    common?: string;
    grid?: string;
    medium?: string;
    small?: string;
  };
  rating?: { score: number; rank?: number; total?: number };
  tags?: Array<{ name: string; count: number }>;
  infobox?: InfoboxItem[];
};

export type CoverSources = {
  /** 无 srcset 支持时的回退；列表默认偏 common（400） */
  src: string;
  srcSet?: string;
};

/** 列表首屏高优先级封面数量（eager + fetchPriority=high） */
export const COVER_PRIORITY_COUNT = 2;

/**
 * 普通网格卡片 sizes：与 layout `grid-cols-2 … 2xl:grid-cols-7` 对齐的近似 CSS 宽度。
 * 浏览器据此从 srcset 选档，避免手机两列仍下 /r/800/。
 */
export const COVER_SIZES_GRID =
  "(max-width: 640px) 45vw, (max-width: 768px) 30vw, (max-width: 1024px) 22vw, (max-width: 1280px) 18vw, (max-width: 1536px) 14vw, 12vw";

/** 日历大卡片封面：移动端较宽，桌面约 sm:w-28 / md:w-32 */
export const COVER_SIZES_SCHEDULE = "(max-width: 640px) 40vw, 8rem";

/** 已验证：lain.bgm.tv 对 /pic/cover/l/ 支持 /r/{200,400,800}/ 宽度变体（2026-08 实测） */
const COVER_SRCSET_WIDTHS = [200, 400, 800] as const;

/** v0 API 的 medium 带 /r/800/；Legacy calendar 的 medium(/m/) 实际只有 ~100px 级，需用 large */
function isV0Medium(url: string): boolean {
  return url.includes("/r/800/");
}

/** 强制将 HTTP 协议升级为 HTTPS，避免浏览器产生 307 重定向 */
export function toHttps(url?: string): string | undefined {
  if (!url) return undefined;
  return url.replace(/^http:\/\//, "https://");
}

/** 判断是否为 Bangumi 官方静态资源域名 */
export function isBangumiHost(hostname: string): boolean {
  return (
    hostname === "lain.bgm.tv" ||
    hostname === "bgm.tv" ||
    hostname.endsWith(".bgm.tv") ||
    hostname.endsWith(".chii.in")
  );
}

const BGM_FAST_URL_RE = /^https:\/\/([^/]+)(\/.*)?$/i;

/**
 * 将 Bangumi 图片 URL 转换为通过本项目边缘代理的 URL，解决国内直连 lain.bgm.tv 被阻断的问题
 */
export function toProxiedImageUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const normalized = toHttps(url);
  if (!normalized) return undefined;

  // 已经是代理地址或站内相对路径或 data: URL
  if (normalized.startsWith("/") || normalized.startsWith("data:")) {
    return normalized;
  }

  const fast = BGM_FAST_URL_RE.exec(normalized);
  if (fast) {
    const hostname = fast[1].split(":")[0].toLowerCase();
    if (isBangumiHost(hostname)) {
      return `/api/img?url=${encodeURIComponent(normalized)}`;
    }
    return normalized;
  }

  try {
    const parsed = new URL(normalized);
    if (isBangumiHost(parsed.hostname)) {
      return `/api/img?url=${encodeURIComponent(normalized)}`;
    }
  } catch {
    // 忽略无效 URL 格式
  }

  return normalized;
}

/**
 * 递归或批量为条目图片对象中的所有链接（large, common, medium, grid, small 等）补充边缘代理前缀
 */
export function proxySubjectImages<T extends Record<string, string | undefined>>(
  images?: T,
): T | undefined {
  if (!images) return undefined;
  const proxied: Record<string, string | undefined> = { ...images };
  for (const [key, val] of Object.entries(images)) {
    if (typeof val === "string") {
      proxied[key] = toProxiedImageUrl(val);
    }
  }
  return proxied as T;
}

const LAIN_LARGE_PATH_RE = /^(?:\/r\/\d+)?\/(pic\/cover\/l\/.+)$/i;

/**
 * 从 lain.bgm.tv 封面 URL 提取 `pic/cover/l/...` 路径。
 * 仅 large（/l/）可套 /r/N/；/c/ /m/ 等变体不可靠，不推导。
 */
function extractLainLargePath(url: string): string | null {
  let target = url;
  if (target.startsWith("/api/img?url=")) {
    const amp = target.indexOf("&", 13);
    const encoded = amp === -1 ? target.slice(13) : target.slice(13, amp);
    try {
      target = decodeURIComponent(encoded);
    } catch {
      // ignore
    }
  }
  const https = toHttps(target);
  if (!https) return null;
  const fast = BGM_FAST_URL_RE.exec(https);
  if (fast) {
    const hostname = fast[1].split(":")[0].toLowerCase();
    if (!isBangumiHost(hostname)) return null;
    const rawPath = fast[2] ?? "";
    const qIdx = rawPath.indexOf("?");
    const pathname = qIdx === -1 ? rawPath : rawPath.slice(0, qIdx);
    return LAIN_LARGE_PATH_RE.exec(pathname)?.[1] ?? null;
  }
  try {
    const { hostname, pathname } = new URL(https);
    if (!isBangumiHost(hostname)) return null;
    const match = LAIN_LARGE_PATH_RE.exec(pathname);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

function lainResizeUrl(largePath: string, width: number): string {
  const direct = `https://lain.bgm.tv/r/${width}/${largePath}`;
  return `/api/img?url=${encodeURIComponent(direct)}`;
}

/** 列表封面：优先 v0 medium；Legacy 日历接口则改用 large，并走代理 */
export function getCoverUrl(images?: AnimeCardData["images"]): string | undefined {
  if (!images) return undefined;

  let url: string | undefined;
  if (images.medium && isV0Medium(images.medium)) {
    url = images.medium;
  } else if (images.large) {
    // /calendar 返回的 medium 很小，large 才是清晰封面
    url = images.large;
  } else {
    url = images.medium || images.common || images.grid;
  }

  return toProxiedImageUrl(url);
}

/**
 * 列表/日历封面：在可验证的 lain `/r/N/` 规则下提供 srcset。
 * 默认 src 用 400 档，并通过 /api/img 边缘代理输出。
 */
export function getCoverSources(images?: AnimeCardData["images"]): CoverSources | undefined {
  const fallback = getCoverUrl(images);
  if (!fallback) return undefined;

  const pathCandidates = [
    images?.large,
    images?.medium,
    images?.common,
    images?.small,
    images?.grid,
    fallback,
  ];

  let largePath: string | null = null;
  for (const candidate of pathCandidates) {
    if (!candidate) continue;
    largePath = extractLainLargePath(candidate);
    if (largePath) break;
  }

  if (!largePath) {
    return { src: toProxiedImageUrl(fallback) ?? fallback };
  }

  const srcSet = COVER_SRCSET_WIDTHS.map((w) => `${lainResizeUrl(largePath, w)} ${w}w`).join(", ");
  return {
    src: lainResizeUrl(largePath, 400),
    srcSet,
  };
}

export function getYear(date?: string, airDate?: string): string {
  const d = date || airDate;
  return d ? d.slice(0, 4) : "";
}

export function getFirstTag(tags?: Array<{ name: string }>): string {
  return tags?.[0]?.name ?? "";
}

/** 返回条目在所属分类下的真实站内排名；未上榜（0 或缺失）返回 undefined */
export function getSubjectRank(item: Pick<AnimeCardData, "rating">): number | undefined {
  const rank = item.rating?.rank;
  return typeof rank === "number" && rank > 0 ? rank : undefined;
}

export function buildCardMeta(item: AnimeCardData) {
  const title = item.name_cn || item.name;
  const year = getYear(item.date, item.air_date);
  const platform = item.platform ?? "";
  const genre = getFirstTag(item.tags);
  const score = item.rating?.score;
  const ratingTotal = item.rating?.total;

  const subtitle = [year, platform, genre].filter(Boolean).join(" · ");

  return { title, subtitle, score, ratingTotal };
}
