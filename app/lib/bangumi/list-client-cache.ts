import { createCache } from "~/lib/cache";
import { CACHE_MAX_ENTRIES, CACHE_TTL_LIST_MS } from "./constants";
import { listCacheKey } from "./params";
import type { AnimeListResult } from "./types";
import { SUBJECT_TYPE } from "./types";

/** 浏览器列表缓存：anime layout 与首页热数据预热共用，保证回退/点进排行零等待。 */
export const animeListClientCache = createCache<AnimeListResult>({
  ttlMs: CACHE_TTL_LIST_MS,
  maxEntries: CACHE_MAX_ENTRIES.clientList,
});

export function rememberAnimeList(searchParams: URLSearchParams, data: AnimeListResult) {
  animeListClientCache.set(listCacheKey(searchParams), data);
}

export function readAnimeListCache(searchParams: URLSearchParams): AnimeListResult | null {
  return animeListClientCache.get(listCacheKey(searchParams));
}

const HOT_LIST_QUERIES: URLSearchParams[] = [
  new URLSearchParams({ type: SUBJECT_TYPE.anime, view: "calendar" }),
  new URLSearchParams({ type: SUBJECT_TYPE.anime, sort: "rank" }),
];

type NetworkInformationLike = {
  saveData?: boolean;
  effectiveType?: string;
};

function shouldSkipBackgroundPreload(): boolean {
  if (typeof window === "undefined") return true;
  const conn = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (conn?.saveData) return true;
  if (conn?.effectiveType && /^(?:slow-2g|2g|3g)$/i.test(conn.effectiveType)) return true;
  // 移动端窄屏跳过无条件后台预拉，节省蜂窝流量与边缘 Worker 调用
  if (typeof window.matchMedia === "function" && window.matchMedia("(max-width: 1023px)").matches) {
    return true;
  }
  return false;
}

/**
 * 预热高流量列表（今日放送周表 + 排行榜首页）。
 * 仅在桌面端且非省流/慢网环境下空闲执行，不阻塞首屏导航；失败静默。
 */
export function preloadHotAnimeLists(scheduleResult?: AnimeListResult): void {
  if (typeof window === "undefined") return;

  if (scheduleResult) {
    rememberAnimeList(HOT_LIST_QUERIES[0], scheduleResult);
  }

  if (shouldSkipBackgroundPreload()) return;

  const run = () => {
    for (const params of HOT_LIST_QUERIES) {
      const keyParams = params;
      if (readAnimeListCache(keyParams)) continue;
      const url = `/api/anime/list?${keyParams}`;
      void fetch(url)
        .then((res) => (res.ok ? res.json() : null))
        .then((data: AnimeListResult | null) => {
          if (data) rememberAnimeList(keyParams, data);
        })
        .catch(() => {
          /* ignore preload errors */
        });
    }
  };

  const idleWindow = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof idleWindow.requestIdleCallback === "function") {
    idleWindow.requestIdleCallback(run, { timeout: 2500 });
  } else {
    globalThis.setTimeout(run, 1200);
  }
}
