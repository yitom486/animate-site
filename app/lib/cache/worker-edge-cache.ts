import { secondsUntilShanghaiMidnightCapped, shanghaiDateKey } from "../bangumi/calendar-utils";
import { themeFromCookie } from "../theme";

const BLOCKED_SCANNER_RE =
  /^\/(?:\.env(?:[./_-].*)?|\.git(?:\/.*)?|wp-(?:admin|login|content|includes)(?:\/.*)?|xmlrpc\.php)|(?:\.(?:php|asp|aspx|jsp))$/i;

const TRACKING_PARAMS = new Set(["fbclid", "gclid", "mc_cid", "mc_eid"]);

const BLOG_SECTION_RE = /^\/(?:anime|book|music|game|real)\/blog(?:\/(\d+))?\/?$/;
const ANIME_DETAIL_RE = /^\/anime\/\d+\/?$/;
const NEWS_DETAIL_RE = /^\/news\/[a-f0-9]{64}\/?$/;

type EdgeCachePlan =
  | {
      kind: "api";
      cacheKeyUrl: string;
    }
  | {
      kind: "html";
      cacheKeyUrl: string;
      ttlSeconds: number;
    };

export function isBlockedScannerPath(pathname: string): boolean {
  return BLOCKED_SCANNER_RE.test(pathname);
}

function canonicalSearchParams(searchParams: URLSearchParams): URLSearchParams {
  const entries: Array<[string, string]> = [];
  for (const [key, value] of searchParams.entries()) {
    const lower = key.toLowerCase();
    if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) continue;
    entries.push([key, value]);
  }
  entries.sort(([aKey, aVal], [bKey, bVal]) =>
    aKey === bKey ? aVal.localeCompare(bVal) : aKey.localeCompare(bKey),
  );
  const next = new URLSearchParams();
  for (const [key, value] of entries) {
    next.append(key, value);
  }
  return next;
}

function resolveHtmlTtlSeconds(
  pathname: string,
  searchParams: URLSearchParams,
): { ttlSeconds: number; dateSensitive: boolean } | null {
  if (pathname === "/") {
    return { ttlSeconds: secondsUntilShanghaiMidnightCapped(180), dateSensitive: true };
  }
  if (pathname === "/anime" || pathname === "/anime/") {
    const view = searchParams.get("view") ?? "";
    if (view === "calendar") {
      return { ttlSeconds: secondsUntilShanghaiMidnightCapped(300), dateSensitive: true };
    }
    if (view === "search") {
      return { ttlSeconds: 180, dateSensitive: false };
    }
    return { ttlSeconds: 300, dateSensitive: false };
  }
  if (ANIME_DETAIL_RE.test(pathname)) {
    return { ttlSeconds: 600, dateSensitive: false };
  }
  if (pathname === "/news" || pathname === "/news/") {
    return { ttlSeconds: 60, dateSensitive: false };
  }
  if (NEWS_DETAIL_RE.test(pathname)) {
    return { ttlSeconds: 300, dateSensitive: false };
  }
  const blogMatch = BLOG_SECTION_RE.exec(pathname);
  if (blogMatch) {
    return { ttlSeconds: blogMatch[1] ? 600 : 300, dateSensitive: false };
  }
  return null;
}

function isCacheablePublicApiPath(pathname: string): boolean {
  if (!pathname.startsWith("/api/")) return false;
  // /api/img 自行维护缓存；/api/anime/bilibili/* 带 no-store 与限流策略，不进共享响应缓存。
  if (pathname === "/api/img" || pathname.startsWith("/api/anime/bilibili/")) return false;
  return true;
}

export function resolveEdgeCachePlan(request: Request): EdgeCachePlan | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;

  const url = new URL(request.url);
  const { pathname } = url;

  if (pathname.endsWith(".data")) return null;

  if (isCacheablePublicApiPath(pathname)) {
    const params = canonicalSearchParams(url.searchParams);
    if (pathname === "/api/anime/list" && params.get("view") === "calendar") {
      params.set("__day", shanghaiDateKey());
    }
    const qs = params.toString();
    return {
      kind: "api",
      cacheKeyUrl: `https://edge-api.internal/v1${pathname}${qs ? `?${qs}` : ""}`,
    };
  }

  const htmlPolicy = resolveHtmlTtlSeconds(pathname, url.searchParams);
  if (!htmlPolicy) return null;

  const params = canonicalSearchParams(url.searchParams);
  params.set("__theme", themeFromCookie(request.headers.get("Cookie")));
  if (htmlPolicy.dateSensitive) {
    params.set("__day", shanghaiDateKey());
  }
  const qs = params.toString();
  return {
    kind: "html",
    cacheKeyUrl: `https://edge-html.internal/v1${pathname}${qs ? `?${qs}` : ""}`,
    ttlSeconds: htmlPolicy.ttlSeconds,
  };
}

function parsePublicEdgeTtlSeconds(cacheControl: string | null): number | null {
  if (!cacheControl) return null;
  if (/\b(?:private|no-store|no-cache)\b/i.test(cacheControl)) return null;
  if (!/\bpublic\b/i.test(cacheControl)) return null;
  const sMaxAge = /\bs-maxage=(\d+)\b/i.exec(cacheControl);
  if (sMaxAge) {
    const secs = Number(sMaxAge[1]);
    return secs > 0 ? secs : null;
  }
  const maxAge = /\bmax-age=(\d+)\b/i.exec(cacheControl);
  if (maxAge) {
    const secs = Number(maxAge[1]);
    return secs > 0 ? secs : null;
  }
  return null;
}

function getDefaultEdgeCache(): Cache | null {
  if (typeof caches === "undefined") return null;
  const storage = caches as CacheStorage & { default?: Cache };
  return storage.default ?? null;
}

/**
 * Cloudflare Pages Functions 入口边缘缓存包装：
 * - 拦截明显漏洞扫描路径，避免落入 React Router SSR 消耗 CPU
 * - 公开 `/api/*` 响应按 Cache-Control 共享边缘缓存（Cloudflare 默认不缓存无静态后缀的 JSON）
 * - HTML 页面按 `celadon-theme`（仅 system/light/dark 三态）分桶写入 Cache API，
 *   对外仍保持 `Cache-Control: private, no-cache`，既防止跨用户主题串页，又避免重复 SSR 触发 10ms CPU 超限。
 */
export async function handleWithEdgeCache(
  request: Request,
  waitUntil: (promise: Promise<unknown>) => void,
  nextHandler: () => Promise<Response>,
): Promise<Response> {
  const url = new URL(request.url);
  if (isBlockedScannerPath(url.pathname)) {
    return new Response("Not Found", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  const plan = resolveEdgeCachePlan(request);
  const edgeCache = plan ? getDefaultEdgeCache() : null;
  if (!plan || !edgeCache) {
    return nextHandler();
  }

  const cacheKey = new Request(plan.cacheKeyUrl, { method: "GET" });

  try {
    const cached = await edgeCache.match(cacheKey);
    if (cached) {
      const headers = new Headers(cached.headers);
      if (plan.kind === "html") {
        headers.set("Cache-Control", "private, no-cache");
      }
      headers.set("X-Edge-Cache", "HIT");
      return new Response(request.method === "HEAD" ? null : cached.body, {
        status: cached.status,
        statusText: cached.statusText,
        headers,
      });
    }
  } catch {
    // Cache API 读取异常时直接穿透回源，不影响主路径
  }

  const upstream = await nextHandler();
  if (upstream.status !== 200 || upstream.headers.has("set-cookie")) {
    return upstream;
  }

  let storeTtlSeconds: number | null = null;
  if (plan.kind === "api") {
    storeTtlSeconds = parsePublicEdgeTtlSeconds(upstream.headers.get("cache-control"));
  } else {
    const contentType = upstream.headers.get("content-type") ?? "";
    if (contentType.includes("text/html")) {
      storeTtlSeconds = plan.ttlSeconds;
    }
  }

  if (!storeTtlSeconds || request.method !== "GET") {
    return upstream;
  }

  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.set("X-Edge-Cache", "MISS");
  const clientResponse = new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });

  const cacheHeaders = new Headers(upstream.headers);
  cacheHeaders.set("Cache-Control", `public, max-age=${Math.floor(storeTtlSeconds)}`);
  cacheHeaders.delete("vary");
  cacheHeaders.delete("set-cookie");
  cacheHeaders.delete("x-edge-cache");

  const toStore = new Response(clientResponse.clone().body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: cacheHeaders,
  });

  const putPromise = edgeCache.put(cacheKey, toStore).catch(() => {
    // 边缘缓存写入失败不影响响应
  });
  try {
    waitUntil(putPromise);
  } catch {
    await putPromise;
  }

  return clientResponse;
}
