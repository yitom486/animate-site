import assert from "node:assert/strict";
import {
  createCache,
  withCache,
  publicCacheHeaders,
  calendarCacheHeaders,
  listHttpCacheHeaders,
  HTTP_CACHE,
  type CacheStatus,
} from "../app/lib/cache";
import { isDirectDetailDeferred, listCacheKey, parseListQuery } from "../app/lib/bangumi/params";
import {
  getBangumiWeekdayId,
  getShanghaiParts,
  msUntilNextShanghaiMidnight,
  shanghaiDateKey,
} from "../app/lib/bangumi/calendar-utils";
import {
  buildImageEdgeCacheKeyUrl,
  clearManifestMemoryCacheForTests,
  handleWithEdgeCache,
  isBlockedScannerPath,
  resolveEdgeCachePlan,
} from "../app/lib/cache/worker-edge-cache";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// 模拟另一个 Worker isolate 共享的边缘存储，不访问网络。
const entries = new Map<string, Response>();
let beforePut: (() => Promise<void>) | undefined;
const originalCaches = Object.getOwnPropertyDescriptor(globalThis, "caches");
const defaultCacheEntries = new Map<string, Response>();
const mockDefaultCache = {
  match: async (request: Request) => defaultCacheEntries.get(request.url)?.clone(),
  put: async (request: Request, response: Response) => {
    defaultCacheEntries.set(request.url, response.clone());
  },
};
Object.defineProperty(globalThis, "caches", {
  configurable: true,
  value: {
    default: mockDefaultCache,
    open: async () => ({
      match: async (request: Request) => entries.get(request.url)?.clone(),
      put: async (request: Request, response: Response) => {
        await beforePut?.();
        entries.set(request.url, response.clone());
      },
    }),
  },
});

try {
  for (const value of [false, 0, ""]) {
    const cache = createCache<unknown>();
    cache.set("falsy", value);
    let status: CacheStatus | undefined;
    assert.equal(
      await withCache(
        cache,
        "falsy",
        async () => {
          throw new Error("cache miss");
        },
        {
          onStatus: (next) => {
            status = next;
          },
        },
      ),
      value,
    );
    assert.equal(status, "L1_HIT");
  }
  const expired = createCache<number>({ ttlMs: 0 });
  expired.set("expired", 1);
  assert.equal(expired.get("expired"), null);

  const lru = createCache<number>({ maxEntries: 2 });
  lru.set("a", 1);
  lru.set("b", 2);
  assert.equal(lru.get("a"), 1);
  lru.set("c", 3);
  assert.equal(lru.get("b"), null);
  assert.equal(lru.get("a"), 1);
  assert.equal(lru.get("c"), 3);

  const retry = createCache<number>();
  await assert.rejects(
    withCache(retry, "retry", () => {
      throw new Error("sync failure");
    }),
  );
  assert.equal(await withCache(retry, "retry", async () => 2), 2);

  const sharedCache = createCache<number>();
  const gate = deferred();
  let fetches = 0;
  const statuses: CacheStatus[] = [];
  const fetcher = async () => {
    fetches++;
    await gate.promise;
    return 42;
  };
  const requests = Array.from({ length: 10 }, () =>
    withCache(sharedCache, "shared", fetcher, {
      onStatus: (status) => statuses.push(status),
    }),
  );
  await Promise.resolve();
  assert.equal(fetches, 1);
  gate.resolve();
  assert.deepEqual(await Promise.all(requests), Array(10).fill(42));
  assert.equal(statuses.filter((status) => status === "MISS").length, 1);
  assert.equal(statuses.filter((status) => status === "COALESCED").length, 9);

  const caller = new AbortController();
  const survivor = createCache<number>();
  const upstream = deferred();
  const sharedFetch = async () => {
    await upstream.promise;
    return 7;
  };
  const cancelled = withCache(survivor, "cancel", sharedFetch, { signal: caller.signal });
  const kept = withCache(survivor, "cancel", sharedFetch);
  caller.abort();
  await assert.rejects(cancelled);
  upstream.resolve();
  assert.equal(await kept, 7);

  const putStarted = deferred();
  const finishPut = deferred();
  beforePut = async () => {
    putStarted.resolve();
    await finishPut.promise;
  };
  let settled = false;
  const first = withCache(createCache<{ id: number }>(), "edge-write", async () => ({ id: 1 }), {
    useEdge: true,
  });
  void first.then(() => {
    settled = true;
  });
  await putStarted.promise;
  assert.equal(settled, false, "Worker response must wait for edge write");
  finishPut.resolve();
  await first;
  beforePut = undefined;
  let edgeStatus: CacheStatus | undefined;
  assert.deepEqual(
    await withCache(
      createCache<{ id: number }>(),
      "edge-write",
      async () => {
        throw new Error("new isolate should hit L2");
      },
      {
        useEdge: true,
        onStatus: (status) => {
          edgeStatus = status;
        },
      },
    ),
    { id: 1 },
  );
  assert.equal(edgeStatus, "L2_HIT");

  beforePut = async () => {
    throw new Error("edge temporarily unavailable");
  };
  assert.equal(
    await withCache(createCache<number>(), "failed-write", async () => 9, { useEdge: true }),
    9,
  );
  beforePut = undefined;

  const key = (params: Record<string, string>) => listCacheKey(new URLSearchParams(params));
  assert.equal(
    key({ view: "search", q: "  test  ", type: "2" }),
    key({ type: "2", q: "test", view: "search", page: "1", utm_source: "ignored" }),
  );
  assert.notEqual(
    key({ view: "search", tag: "a&q=b", q: "c" }),
    key({ view: "search", tag: "a", q: "b&q=c" }),
  );
  assert.notEqual(key({ view: "search", q: "a" }), key({ view: "search", q: "b" }));
  assert.equal(key({ view: "search", q: "a" }), key({ view: "search", q: "a", sort: "rank" }));
  assert.notEqual(
    key({ view: "search", q: "a", sort: "rank" }),
    key({ view: "search", q: "a", sort: "score" }),
  );
  assert.notEqual(
    key({ view: "search", q: "a", sort: "rank" }),
    key({ view: "search", q: "a", sort: "match" }),
  );
  assert.notEqual(key({ sort: "rank", page: "1" }), key({ sort: "rank", page: "2" }));
  assert.ok(key({ view: "calendar" }).includes("list:v6:"));
  assert.equal(parseListQuery(new URLSearchParams("page=Infinity")).page, 1);
  assert.equal(parseListQuery(new URLSearchParams("page=2.8")).page, 2);
  assert.equal(
    new Headers(publicCacheHeaders(HTTP_CACHE.card, "L2_HIT")).get("X-App-Cache"),
    "L2_HIT",
  );

  // 验证公开 API 能把实际数据缓存层级传到 HTTP 响应，而非固定写一个 HIT。
  const originalFetch = globalThis.fetch;
  let upstreamCalls = 0;
  globalThis.fetch = (async () => {
    upstreamCalls++;
    return Response.json({
      type: 2,
      name: "fixture",
      summary: "fixture",
      tags: [],
      infobox: [],
      collection: {},
    });
  }) as typeof fetch;
  try {
    const { loader } = await import("../app/routes/api/anime.card.$id");
    const args = {
      params: { id: "999999999" },
      request: new Request("https://example.test/api/anime/card/999999999"),
      url: new URL("https://example.test/api/anime/card/999999999"),
      pattern: "/api/anime/card/:id",
      context: {},
    };
    const cold = await loader(args);
    const warm = await loader(args);
    assert.equal(new Headers(cold.init?.headers).get("X-App-Cache"), "MISS");
    assert.equal(new Headers(warm.init?.headers).get("X-App-Cache"), "L1_HIT");
    assert.equal(upstreamCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
  // Asia/Shanghai：放送日键与午夜 TTL，避免 Worker UTC 串日。
  assert.match(shanghaiDateKey(), /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(getBangumiWeekdayId() >= 1 && getBangumiWeekdayId() <= 7);
  assert.ok(msUntilNextShanghaiMidnight() > 0);
  assert.ok(msUntilNextShanghaiMidnight() <= 24 * 60 * 60 * 1000);
  const calHeaders = new Headers(calendarCacheHeaders());
  const calCc = calHeaders.get("Cache-Control") ?? "";
  assert.match(calCc, /s-maxage=\d+/);
  assert.ok(
    Number((/s-maxage=(\d+)/.exec(calCc) ?? [])[1]) <= (HTTP_CACHE.calendar.sMaxAge ?? 600),
  );
  assert.match(
    new Headers(listHttpCacheHeaders(new URLSearchParams("sort=rank"))).get("Cache-Control") ?? "",
    /s-maxage=900/,
  );

  // 验证 Asia/Shanghai 整数偏移与已知日期完全对齐（2026-12-17T16:30:00Z = 北京时间 2026-12-18 00:30:00 周五）
  const shParts = getShanghaiParts(new Date("2026-12-17T16:30:00.000Z"));
  assert.deepEqual(shParts, {
    year: 2026,
    month: 12,
    day: 18,
    weekdayId: 5,
    hour: 0,
    minute: 30,
    second: 0,
  });

  // 验证入口边缘缓存：扫描路径拦截、HTML 按主题分桶且对外保持 private、公开 API 命中、bilibili 绕过
  assert.equal(isBlockedScannerPath("/.env"), true);
  assert.equal(isBlockedScannerPath("/.git/HEAD"), true);
  assert.equal(isBlockedScannerPath("/wp-login.php"), true);
  assert.equal(isBlockedScannerPath("/anime/328609"), false);
  assert.equal(
    resolveEdgeCachePlan(new Request("https://lowbculture.com/api/anime/bilibili/123")),
    null,
  );
  const imgPlan = resolveEdgeCachePlan(
    new Request("https://lowbculture.com/api/img?url=https://lain.bgm.tv/a.jpg"),
  );
  assert.equal(imgPlan?.kind, "img");
  assert.equal(imgPlan?.cacheKeyUrl, buildImageEdgeCacheKeyUrl("https://lain.bgm.tv/a.jpg"));

  const manifestPlan = resolveEdgeCachePlan(
    new Request("https://lowbculture.com/__manifest?version=abc123&p=/anime/1"),
  );
  assert.equal(manifestPlan?.kind, "manifest");
  assert.equal(manifestPlan?.immutable, true);

  // 验证 /__manifest 首次回源后命中 L1/L2 缓存，不再穿透 React Router
  const pendingWaits: Promise<unknown>[] = [];
  clearManifestMemoryCacheForTests();
  let manifestCalls = 0;
  const manifestReq = () =>
    new Request("https://lowbculture.com/__manifest?p=%2Fanime%2F1&version=abc123");
  const manifestMiss = await handleWithEdgeCache(
    manifestReq(),
    (p) => pendingWaits.push(p),
    async () => {
      manifestCalls++;
      return new Response('{"routes":{}}', {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    },
  );
  assert.equal(manifestMiss.headers.get("X-Edge-Cache"), "MISS");
  assert.match(manifestMiss.headers.get("Cache-Control") ?? "", /s-maxage=86400/);
  await Promise.all(pendingWaits);

  const manifestMemHit = await handleWithEdgeCache(
    manifestReq(),
    () => {},
    async () => {
      manifestCalls++;
      throw new Error("manifest should hit memory cache");
    },
  );
  assert.equal(manifestMemHit.headers.get("X-Edge-Cache"), "MEM_HIT");
  assert.equal(await manifestMemHit.text(), '{"routes":{}}');
  assert.equal(manifestCalls, 1);

  // 清空 L1 后应仍能命中 L2 Cache API
  clearManifestMemoryCacheForTests();
  const manifestEdgeHit = await handleWithEdgeCache(
    manifestReq(),
    () => {},
    async () => {
      manifestCalls++;
      throw new Error("manifest should hit edge cache");
    },
  );
  assert.equal(manifestEdgeHit.headers.get("X-Edge-Cache"), "HIT");
  assert.equal(manifestCalls, 1);

  // 验证 /api/img 在进入 React Router 之前直接命中 L2 且拦截非法域名
  const forbiddenImg = await handleWithEdgeCache(
    new Request("https://lowbculture.com/api/img?url=https://evil.example/a.jpg"),
    () => {},
    async () => {
      throw new Error("forbidden img host must not reach React Router");
    },
  );
  assert.equal(forbiddenImg.status, 403);

  await mockDefaultCache.put(
    new Request(buildImageEdgeCacheKeyUrl("https://lain.bgm.tv/cached.jpg"), { method: "GET" }),
    new Response("img-bytes", {
      status: 200,
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=3600" },
    }),
  );
  const imgEdgeHit = await handleWithEdgeCache(
    new Request("https://lowbculture.com/api/img?url=https://lain.bgm.tv/cached.jpg"),
    () => {},
    async () => {
      throw new Error("cached img must short-circuit before React Router");
    },
  );
  assert.equal(imgEdgeHit.headers.get("X-Edge-Cache"), "HIT");
  assert.equal(await imgEdgeHit.text(), "img-bytes");
  const darkPlan = resolveEdgeCachePlan(
    new Request("https://lowbculture.com/", { headers: { Cookie: "celadon-theme=dark" } }),
  );
  const lightPlan = resolveEdgeCachePlan(
    new Request("https://lowbculture.com/", { headers: { Cookie: "celadon-theme=light" } }),
  );
  assert.ok(darkPlan && lightPlan && darkPlan.cacheKeyUrl === lightPlan.cacheKeyUrl);

  let ssrCalls = 0;
  const htmlReq = () =>
    new Request("https://lowbculture.com/", { headers: { Cookie: "celadon-theme=dark" } });
  const missHtml = await handleWithEdgeCache(
    htmlReq(),
    (p) => pendingWaits.push(p),
    async () => {
      ssrCalls++;
      return new Response("<html>shared</html>", {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "private, no-cache",
        },
      });
    },
  );
  assert.equal(missHtml.headers.get("X-Edge-Cache"), "MISS");
  assert.match(
    missHtml.headers.get("Cache-Control") ?? "",
    /^public, max-age=0, must-revalidate, s-maxage=\d+, stale-while-revalidate=\d+$/,
  );
  assert.equal(await missHtml.text(), "<html>shared</html>");
  await Promise.all(pendingWaits);

  const hitHtml = await handleWithEdgeCache(
    new Request("https://lowbculture.com/", { headers: { Cookie: "celadon-theme=light" } }),
    (p) => pendingWaits.push(p),
    async () => {
      ssrCalls++;
      throw new Error("should hit edge html cache");
    },
  );
  assert.equal(hitHtml.headers.get("X-Edge-Cache"), "HIT");
  assert.match(
    hitHtml.headers.get("Cache-Control") ?? "",
    /^public, max-age=0, must-revalidate, s-maxage=\d+, stale-while-revalidate=\d+$/,
  );
  assert.equal(await hitHtml.text(), "<html>shared</html>");
  assert.equal(ssrCalls, 1);

  const blockedRes = await handleWithEdgeCache(
    new Request("https://lowbculture.com/.git/HEAD"),
    () => {},
    async () => {
      throw new Error("scanner path must not reach React Router");
    },
  );
  assert.equal(blockedRes.status, 404);

  // 验证直链详情延后背景列表加载与边缘详情缓存 TTL/SWR
  assert.equal(isDirectDetailDeferred("/anime/596771", new URLSearchParams()), true);
  assert.equal(isDirectDetailDeferred("/anime/596771", new URLSearchParams("split=1")), false);
  assert.equal(
    isDirectDetailDeferred("/anime/596771", new URLSearchParams("type=2&sort=rank")),
    false,
  );
  assert.equal(isDirectDetailDeferred("/anime", new URLSearchParams()), false);
  const detailHtmlPlan = resolveEdgeCachePlan(new Request("https://lowbculture.com/anime/596771"));
  assert.equal(detailHtmlPlan?.kind, "html");
  assert.equal(detailHtmlPlan?.kind === "html" ? detailHtmlPlan.ttlSeconds : undefined, 3600);
  assert.equal(detailHtmlPlan?.kind === "html" ? detailHtmlPlan.swrSeconds : undefined, 86400);

  console.log(
    "缓存检查通过：LRU/TTL、并发合并、失败重试、取消隔离、边缘写入等待、跨 isolate L2 命中、缓存键、API 诊断头与入口边缘缓存。",
  );
} finally {
  if (originalCaches) Object.defineProperty(globalThis, "caches", originalCaches);
  else Reflect.deleteProperty(globalThis, "caches");
}
