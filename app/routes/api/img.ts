import type { Route } from "./+types/img";
import { createCache } from "~/lib/cache";
import { buildImageEdgeCacheKeyUrl, isAllowedImageHost } from "~/lib/cache/worker-edge-cache";

type CachedImage = {
  body: ArrayBuffer;
  contentType: string;
};

// 1. 进程内内存 LRU 缓存（L1 缓存）：仅缓存小尺寸热图并严控上限，避免占满 Worker 128MB 内存触发 GC/资源超限
const IMG_MEM_MAX_BYTES = 200 * 1024;
const imgMemoryCache = createCache<CachedImage>({
  ttlMs: 30 * 60 * 1000, // 30 分钟
  maxEntries: 48,
});

// 2. 并发请求合并：仅对可入 L1 的小图或未获知大小的图片做合并，防止突发流量击穿源站
const inFlightFetches = new Map<string, Promise<CachedImage>>();

type UpstreamFetchInit = RequestInit & {
  cf?: {
    cacheEverything?: boolean;
    cacheTtl?: number;
  };
};

async function fetchUpstreamImageResponse(url: string, maxRetries = 1): Promise<Response> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const init: UpstreamFetchInit = {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Referer: "https://bgm.tv/",
          Accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        },
        signal: AbortSignal.timeout(4000),
        cf: {
          cacheEverything: true,
          cacheTtl: 86400 * 30,
        },
      };
      const res = await fetch(url, init);

      if (res.ok) {
        return res;
      }

      if (res.status === 404 || res.status === 403) {
        throw new Error(`Upstream returned ${res.status}`);
      }

      throw new Error(`Upstream HTTP ${res.status}: ${res.statusText}`);
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }
  }

  throw lastError;
}

function buildImageResponseHeaders(contentType: string, cacheTag: string, contentLength?: number) {
  const headers = new Headers();
  headers.set("Content-Type", contentType);
  headers.set("Cache-Control", "public, max-age=2592000, s-maxage=31536000, immutable");
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("X-Content-Type-Options", "nosniff");
  if (typeof contentLength === "number" && Number.isFinite(contentLength) && contentLength > 0) {
    headers.set("Content-Length", String(contentLength));
  }
  headers.set("X-Img-Cache", cacheTag);
  return headers;
}

/**
 * Bangumi 资源图片边缘反向代理
 * - 解决国内直连 lain.bgm.tv 被阻断（SNI 重置/无法连接）的问题
 * - 边缘 L2 命中已在 worker-edge-cache.ts 提前短路；本 loader 仅处理冷缓存回源
 * - 上游大图（> 200KB）直接流式透传并异步写入 L2，避免 ArrayBuffer 复制消耗 CPU/内存
 * - 上游 fetch 启用 Cloudflare cf.cacheEverything 跨 POP 缓存，显著减少回源超时 504
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const reqUrl = new URL(request.url);
  const target = reqUrl.searchParams.get("url");

  if (!target) {
    return new Response("Missing url param", { status: 400 });
  }

  let targetParsed: URL;
  try {
    targetParsed = new URL(target);
  } catch {
    return new Response("Invalid target URL", { status: 400 });
  }

  if (!isAllowedImageHost(targetParsed.hostname)) {
    return new Response("Forbidden target host", { status: 403 });
  }

  const targetStr = targetParsed.toString();

  // 1. 尝试从内存 L1 缓存中直出
  const memCached = imgMemoryCache.get(targetStr);
  if (memCached) {
    return new Response(memCached.body, {
      status: 200,
      headers: buildImageResponseHeaders(
        memCached.contentType,
        "MEM_HIT",
        memCached.body.byteLength,
      ),
    });
  }

  const cacheStorage =
    typeof caches === "undefined" ? undefined : (caches as CacheStorage & { default?: Cache });
  const cfCache = cacheStorage?.default ?? null;
  const edgeCacheKey = cfCache
    ? new Request(buildImageEdgeCacheKeyUrl(targetStr), { method: "GET" })
    : null;

  // 2. 兜底再查一次 L2（例如单测直接调用 loader 时）
  if (cfCache && edgeCacheKey) {
    try {
      const cached = await cfCache.match(edgeCacheKey);
      if (cached) {
        return cached;
      }
    } catch {
      // 忽略边缘缓存异常降级穿透
    }
  }

  const waitUntil = (
    context as { cloudflare?: { ctx?: { waitUntil?: (p: Promise<unknown>) => void } } }
  )?.cloudflare?.ctx?.waitUntil;

  const storeInEdgeCache = async (responseToClone: Response) => {
    if (!cfCache || !edgeCacheKey) return;
    const putPromise = cfCache.put(edgeCacheKey, responseToClone.clone()).catch(() => {});
    if (typeof waitUntil === "function") {
      waitUntil(putPromise);
    } else {
      await putPromise;
    }
  };

  // 3. 若已有小图并发回源，直接复用其 Promise
  const existingFlight = inFlightFetches.get(targetStr);
  if (existingFlight) {
    try {
      const { body, contentType } = await existingFlight;
      return new Response(body, {
        status: 200,
        headers: buildImageResponseHeaders(contentType, "COALESCED", body.byteLength),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Fetch error";
      return new Response(`Failed to fetch upstream image: ${message}`, { status: 504 });
    }
  }

  try {
    const upstreamRes = await fetchUpstreamImageResponse(targetStr, 1);
    const contentType = upstreamRes.headers.get("content-type") || "image/jpeg";
    const declaredLength = Number(upstreamRes.headers.get("content-length") ?? "0");

    // 大图（> 200KB）直接流式透传，不读入 ArrayBuffer，大幅降低 Worker CPU 与内存峰值
    if (declaredLength > IMG_MEM_MAX_BYTES && upstreamRes.body) {
      const streamRes = new Response(upstreamRes.body, {
        status: 200,
        headers: buildImageResponseHeaders(contentType, "STREAM_MISS", declaredLength),
      });
      await storeInEdgeCache(streamRes);
      return streamRes;
    }

    const bufferPromise = upstreamRes.arrayBuffer().then((buffer): CachedImage => {
      const cachedData: CachedImage = { body: buffer, contentType };
      if (buffer.byteLength <= IMG_MEM_MAX_BYTES) {
        imgMemoryCache.set(targetStr, cachedData);
      }
      return cachedData;
    });
    inFlightFetches.set(targetStr, bufferPromise);

    try {
      const { body } = await bufferPromise;
      const response = new Response(body, {
        status: 200,
        headers: buildImageResponseHeaders(contentType, "MISS", body.byteLength),
      });
      await storeInEdgeCache(response);
      return response;
    } finally {
      inFlightFetches.delete(targetStr);
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Fetch error";
    return new Response(`Failed to fetch upstream image: ${message}`, { status: 504 });
  }
}
