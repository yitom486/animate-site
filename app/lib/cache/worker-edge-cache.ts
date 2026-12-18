import { secondsUntilShanghaiMidnightCapped, shanghaiDateKey } from "../bangumi/calendar-utils";

const BLOCKED_SCANNER_RE =
  /^\/(?:\.env(?:[./_-].*)?|\.git(?:\/.*)?|wp-(?:admin|login|content|includes)(?:\/.*)?|xmlrpc\.php)|(?:\.(?:php|asp|aspx|jsp))$/i;

const TRACKING_PARAMS = new Set(["fbclid", "gclid", "mc_cid", "mc_eid"]);

const BLOG_SECTION_RE = /^\/(?:anime|book|music|game|real)\/blog(?:\/(\d+))?\/?$/;
const ANIME_DETAIL_RE = /^\/anime\/\d+\/?$/;
const NEWS_DETAIL_RE = /^\/news\/[a-f0-9]{64}\/?$/;
const PERSON_DETAIL_RE = /^\/person\/\d+\/?$/;

const ALLOWED_IMG_HOSTS = new Set(["lain.bgm.tv", "bgm.tv", "lain.chii.in", "chii.in"]);

export function isAllowedImageHost(hostname: string): boolean {
  return (
    ALLOWED_IMG_HOSTS.has(hostname) || hostname.endsWith(".bgm.tv") || hostname.endsWith(".chii.in")
  );
}

export function buildImageEdgeCacheKeyUrl(targetUrl: string): string {
  return `https://img-cache.internal/v1?url=${encodeURIComponent(targetUrl)}`;
}

// 轻量进程内 /__manifest 缓存：单条响应仅 1~3KB JSON，命中时无需进入 React Router 或查 Cache API。
const MANIFEST_MEM_MAX_ENTRIES = 128;
const manifestMemoryCache = new Map<
  string,
  { body: string; contentType: string; cacheControl: string; expiresAt: number }
>();

function readManifestMem(key: string) {
  const entry = manifestMemoryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    manifestMemoryCache.delete(key);
    return null;
  }
  // LRU refresh
  manifestMemoryCache.delete(key);
  manifestMemoryCache.set(key, entry);
  return entry;
}

function writeManifestMem(
  key: string,
  value: { body: string; contentType: string; cacheControl: string; ttlSeconds: number },
) {
  if (manifestMemoryCache.size >= MANIFEST_MEM_MAX_ENTRIES) {
    const oldest = manifestMemoryCache.keys().next().value;
    if (oldest) manifestMemoryCache.delete(oldest);
  }
  manifestMemoryCache.set(key, {
    body: value.body,
    contentType: value.contentType,
    cacheControl: value.cacheControl,
    expiresAt: Date.now() + value.ttlSeconds * 1000,
  });
}

export function clearManifestMemoryCacheForTests(): void {
  manifestMemoryCache.clear();
}

type EdgeCachePlan =
  | {
      kind: "manifest";
      cacheKeyUrl: string;
      ttlSeconds: number;
      immutable: boolean;
    }
  | {
      kind: "img";
      cacheKeyUrl: string;
    }
  | {
      kind: "api";
      cacheKeyUrl: string;
    }
  | {
      kind: "html";
      cacheKeyUrl: string;
      ttlSeconds: number;
      swrSeconds: number;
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

function resolveHtmlCachePolicy(
  pathname: string,
  searchParams: URLSearchParams,
): { ttlSeconds: number; swrSeconds: number; dateSensitive: boolean } | null {
  if (pathname === "/") {
    return {
      ttlSeconds: secondsUntilShanghaiMidnightCapped(300),
      swrSeconds: secondsUntilShanghaiMidnightCapped(1800),
      dateSensitive: true,
    };
  }
  if (pathname === "/anime" || pathname === "/anime/") {
    const view = searchParams.get("view") ?? "";
    if (view === "calendar") {
      return {
        ttlSeconds: secondsUntilShanghaiMidnightCapped(600),
        swrSeconds: secondsUntilShanghaiMidnightCapped(3600),
        dateSensitive: true,
      };
    }
    if (view === "search") {
      return { ttlSeconds: 300, swrSeconds: 1800, dateSensitive: false };
    }
    return { ttlSeconds: 600, swrSeconds: 3600, dateSensitive: false };
  }
  if (ANIME_DETAIL_RE.test(pathname)) {
    return { ttlSeconds: 3600, swrSeconds: 86400, dateSensitive: false };
  }
  if (pathname === "/news" || pathname === "/news/") {
    return { ttlSeconds: 60, swrSeconds: 600, dateSensitive: false };
  }
  if (NEWS_DETAIL_RE.test(pathname)) {
    return { ttlSeconds: 300, swrSeconds: 3600, dateSensitive: false };
  }
  if (pathname === "/season" || pathname === "/season/") {
    return { ttlSeconds: 900, swrSeconds: 86400, dateSensitive: false };
  }
  if (
    pathname === "/discover" ||
    pathname === "/discover/" ||
    pathname === "/watchlist" ||
    pathname === "/watchlist/"
  ) {
    return { ttlSeconds: 900, swrSeconds: 86400, dateSensitive: false };
  }
  if (PERSON_DETAIL_RE.test(pathname)) {
    return { ttlSeconds: 3600, swrSeconds: 86400, dateSensitive: false };
  }
  const blogMatch = BLOG_SECTION_RE.exec(pathname);
  if (blogMatch) {
    return blogMatch[1]
      ? { ttlSeconds: 3600, swrSeconds: 86400, dateSensitive: false }
      : { ttlSeconds: 600, swrSeconds: 3600, dateSensitive: false };
  }
  return null;
}

export function buildPublicHtmlCacheControl(ttlSeconds: number, swrSeconds: number): string {
  const sMaxAge = Math.max(1, Math.floor(ttlSeconds));
  const swr = Math.max(0, Math.floor(swrSeconds));
  return swr > 0
    ? `public, max-age=0, must-revalidate, s-maxage=${sMaxAge}, stale-while-revalidate=${swr}`
    : `public, max-age=0, must-revalidate, s-maxage=${sMaxAge}`;
}

function isCacheablePublicApiPath(pathname: string): boolean {
  if (pathname === "/sitemap.xml") return true;
  if (!pathname.startsWith("/api/")) return false;
  // /api/img 走专用 img 边缘缓存键；/api/anime/bilibili/* 带 no-store 与限流策略，不进共享响应缓存。
  if (pathname === "/api/img" || pathname.startsWith("/api/anime/bilibili/")) return false;
  return true;
}

export function resolveEdgeCachePlan(request: Request): EdgeCachePlan | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;

  const url = new URL(request.url);
  const { pathname } = url;

  if (pathname.endsWith(".data")) return null;

  // React Router v7 路由清单 /__manifest：按 version 哈希不可变，高频请求直接进 L1+L2 缓存
  if (pathname === "/__manifest") {
    const params = canonicalSearchParams(url.searchParams);
    const hasVersion = Boolean(params.get("version"));
    const qs = params.toString();
    return {
      kind: "manifest",
      cacheKeyUrl: `https://edge-manifest.internal/v1/__manifest${qs ? `?${qs}` : ""}`,
      ttlSeconds: hasVersion ? 86400 : 300,
      immutable: hasVersion,
    };
  }

  // /api/img 在进入 React Router 之前先查 L2 缓存，命中时完全跳过路由与 loader 开销
  if (pathname === "/api/img") {
    const target = url.searchParams.get("url");
    if (!target) return null;
    try {
      const parsed = new URL(target);
      if (!isAllowedImageHost(parsed.hostname)) return null;
      return {
        kind: "img",
        cacheKeyUrl: buildImageEdgeCacheKeyUrl(parsed.toString()),
      };
    } catch {
      return null;
    }
  }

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

  const htmlPolicy = resolveHtmlCachePolicy(pathname, url.searchParams);
  if (!htmlPolicy) return null;

  const params = canonicalSearchParams(url.searchParams);
  if (htmlPolicy.dateSensitive) {
    params.set("__day", shanghaiDateKey());
  }
  const qs = params.toString();
  return {
    kind: "html",
    cacheKeyUrl: `https://edge-html.internal/v2${pathname}${qs ? `?${qs}` : ""}`,
    ttlSeconds: htmlPolicy.ttlSeconds,
    swrSeconds: htmlPolicy.swrSeconds,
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
 * - 拦截明显漏洞扫描路径与非法 /api/img 域名，避免落入 React Router 消耗 CPU
 * - `/__manifest` 使用进程内 L1 + Cache API L2 缓存，彻底消除高频路由清单穿透
 * - `/api/img` 在进入 React Router 之前直接命中 Cache API L2
 * - 公开 `/api/*` 响应按 Cache-Control 共享边缘缓存（Cloudflare 默认不缓存无静态后缀的 JSON）
 * - 公开 HTML 页面主题已迁移到前端 localStorage + 首屏防闪脚本，HTML 响应与个人 Cookie 彻底解耦，
 *   统一按共享键写入 Cache API L2 并下发 `public, max-age=0, must-revalidate, s-maxage=..., stale-while-revalidate=...` 给 CDN 缓存。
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

  // 非法 /api/img 请求直接快速拒绝，避免启动 React Router
  if (url.pathname === "/api/img" && (request.method === "GET" || request.method === "HEAD")) {
    const target = url.searchParams.get("url");
    if (!target) {
      return new Response("Missing url param", { status: 400 });
    }
    try {
      const parsed = new URL(target);
      if (!isAllowedImageHost(parsed.hostname)) {
        return new Response("Forbidden target host", { status: 403 });
      }
    } catch {
      return new Response("Invalid target URL", { status: 400 });
    }
  }

  const plan = resolveEdgeCachePlan(request);

  // /__manifest 优先命中进程内 L1 内存缓存（零 Cache API 往返、零 React Router 开销）
  if (plan?.kind === "manifest") {
    const memHit = readManifestMem(plan.cacheKeyUrl);
    if (memHit) {
      return new Response(request.method === "HEAD" ? null : memHit.body, {
        status: 200,
        headers: {
          "Content-Type": memHit.contentType,
          "Cache-Control": memHit.cacheControl,
          "X-Edge-Cache": "MEM_HIT",
        },
      });
    }
  }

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
        headers.set("Cache-Control", buildPublicHtmlCacheControl(plan.ttlSeconds, plan.swrSeconds));
      }
      headers.set("X-Edge-Cache", "HIT");
      if (plan.kind === "manifest") {
        const text = await cached.clone().text();
        writeManifestMem(plan.cacheKeyUrl, {
          body: text,
          contentType: headers.get("content-type") ?? "application/json; charset=utf-8",
          cacheControl: headers.get("cache-control") ?? "public, max-age=3600, s-maxage=86400",
          ttlSeconds: Math.min(plan.ttlSeconds, 3600),
        });
        return new Response(request.method === "HEAD" ? null : text, {
          status: cached.status,
          statusText: cached.statusText,
          headers,
        });
      }
      return new Response(request.method === "HEAD" ? null : cached.body, {
        status: cached.status,
        statusText: cached.statusText,
        headers,
      });
    }
  } catch {
    // Cache API 读取异常时直接穿透回源，不影响主路径
  }

  // /api/img 未命中 L2 时由 /api/img loader 自行回源并写入同一个 img-cache.internal 键
  if (plan.kind === "img") {
    return nextHandler();
  }

  const upstream = await nextHandler();
  if (upstream.status !== 200 || upstream.headers.has("set-cookie")) {
    return upstream;
  }

  let storeTtlSeconds: number | null = null;
  if (plan.kind === "manifest") {
    storeTtlSeconds = plan.ttlSeconds;
  } else if (plan.kind === "api") {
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
  if (plan.kind === "manifest") {
    responseHeaders.set(
      "Cache-Control",
      plan.immutable
        ? "public, max-age=3600, s-maxage=86400, immutable"
        : `public, max-age=${Math.min(storeTtlSeconds, 300)}, s-maxage=${storeTtlSeconds}`,
    );
  } else if (plan.kind === "html") {
    responseHeaders.set(
      "Cache-Control",
      buildPublicHtmlCacheControl(plan.ttlSeconds, plan.swrSeconds),
    );
  }
  responseHeaders.set("X-Edge-Cache", "MISS");

  if (plan.kind === "manifest") {
    const bodyText = await upstream.text();
    const contentType = responseHeaders.get("content-type") ?? "application/json; charset=utf-8";
    const cacheControl =
      responseHeaders.get("cache-control") ?? "public, max-age=3600, s-maxage=86400";
    writeManifestMem(plan.cacheKeyUrl, {
      body: bodyText,
      contentType,
      cacheControl,
      ttlSeconds: Math.min(storeTtlSeconds, 3600),
    });

    const cacheHeaders = new Headers(responseHeaders);
    cacheHeaders.set("Cache-Control", `public, max-age=${Math.floor(storeTtlSeconds)}`);
    cacheHeaders.delete("vary");
    cacheHeaders.delete("set-cookie");
    cacheHeaders.delete("x-edge-cache");

    const putPromise = edgeCache
      .put(cacheKey, new Response(bodyText, { status: 200, headers: cacheHeaders }))
      .catch(() => {});
    try {
      waitUntil(putPromise);
    } catch {
      await putPromise;
    }

    return new Response(bodyText, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  }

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
