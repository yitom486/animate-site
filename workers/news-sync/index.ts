import type { ExecutionContext } from "@cloudflare/workers-types";
import type { NewsSyncEnv } from "../../app/lib/news/settings.server";
import { syncNewsFeeds } from "../../app/lib/news/sync.server";
import { handleNewsPush } from "../../app/lib/news/push.server";
import {
  createTraceContext,
  emitStructuredOtelLog,
  exportOtlpSpan,
  formatTraceparent,
  parseSampleRate,
  type OtelEnv,
  type SpanRecord,
} from "../../app/lib/telemetry/otel.server";

type SyncWorkerEnv = NewsSyncEnv &
  OtelEnv & {
    NEWS_SYNC_FORCE_TOKEN?: string;
    NEWS_PUSH_TOKEN?: string;
  };

function summarizeSyncResults(results: Awaited<ReturnType<typeof syncNewsFeeds>>) {
  let updatedFeeds = 0;
  let updatedArticles = 0;
  let notModifiedFeeds = 0;
  let skippedFeeds = 0;
  let errorFeeds = 0;

  for (const result of results) {
    if (result.status === "updated") {
      updatedFeeds += 1;
      updatedArticles += result.count;
    } else if (result.status === "not-modified") {
      notModifiedFeeds += 1;
    } else if (result.status === "skipped") {
      skippedFeeds += 1;
    } else if (result.status === "error") {
      errorFeeds += 1;
    }
  }

  return { updatedFeeds, updatedArticles, notModifiedFeeds, skippedFeeds, errorFeeds };
}

export default {
  async scheduled(event: { cron?: string } | unknown, env: SyncWorkerEnv, ctx?: ExecutionContext) {
    const cron =
      event && typeof event === "object" && "cron" in event && typeof event.cron === "string"
        ? event.cron
        : "*/15 * * * *";
    const trace = createTraceContext(undefined, parseSampleRate(env.OTLP_SAMPLE_RATE));
    const startTimeMs = Date.now();
    const startPerf = performance.now();

    let results: Awaited<ReturnType<typeof syncNewsFeeds>> = [];
    let caughtError: unknown;

    try {
      results = await syncNewsFeeds(env.NEWS_DB, { sources: env });
      console.log(JSON.stringify({ job: "news-sync", results }));
      if (results.some((result) => result.status === "error")) {
        throw new Error("部分 RSS 同步失败，已保留上次成功内容");
      }
    } catch (error) {
      caughtError = error;
      throw error;
    } finally {
      const durationMs = Math.round((performance.now() - startPerf) * 100) / 100;
      const summary = summarizeSyncResults(results);
      const span: SpanRecord = {
        serviceName: "celadon-news-sync",
        name: `CRON ${cron}`,
        kind: "INTERNAL",
        trace,
        startTimeMs,
        endTimeMs: startTimeMs + durationMs,
        statusCode: caughtError || summary.errorFeeds > 0 ? "ERROR" : "OK",
        statusMessage: caughtError instanceof Error ? caughtError.message : undefined,
        attributes: {
          "faas.trigger": "timer",
          "faas.cron": cron,
          "news.updated_feeds": summary.updatedFeeds,
          "news.updated_articles": summary.updatedArticles,
          "news.not_modified_feeds": summary.notModifiedFeeds,
          "news.skipped_feeds": summary.skippedFeeds,
          "news.error_feeds": summary.errorFeeds,
        },
      };
      emitStructuredOtelLog(span);
      if (env.OTLP_ENDPOINT) {
        const task = exportOtlpSpan(span, env);
        if (ctx?.waitUntil) ctx.waitUntil(task);
        else await task;
      }
    }
  },
  async fetch(request: Request, env: SyncWorkerEnv, ctx?: ExecutionContext) {
    const url = new URL(request.url);
    const trace = createTraceContext(request, parseSampleRate(env.OTLP_SAMPLE_RATE));
    const startTimeMs = Date.now();
    const startPerf = performance.now();

    let response: Response;
    if (url.pathname === "/feeds/push") {
      response = await handleNewsPush(request, env);
    } else if (request.method === "POST" && url.pathname === "/__force-sync") {
      const token = request.headers.get("x-sync-token") || url.searchParams.get("token") || "";
      const expected = env.NEWS_SYNC_FORCE_TOKEN || "";
      if (!expected || token !== expected) {
        response = new Response("forbidden", { status: 403 });
      } else {
        const results = await syncNewsFeeds(env.NEWS_DB, { sources: env, force: true });
        const failed = results.some((result) => result.status === "error");
        response = Response.json({ ok: !failed, results }, { status: failed ? 500 : 200 });
      }
    } else {
      response = new Response("Not found", { status: 404 });
    }

    const durationMs = Math.round((performance.now() - startPerf) * 100) / 100;
    const span: SpanRecord = {
      serviceName: "celadon-news-sync",
      name: `${request.method} ${url.pathname}`,
      kind: "SERVER",
      trace,
      startTimeMs,
      endTimeMs: startTimeMs + durationMs,
      statusCode: response.status >= 500 ? "ERROR" : "OK",
      attributes: {
        "http.request.method": request.method,
        "url.path": url.pathname,
        "http.response.status_code": response.status,
      },
    };
    emitStructuredOtelLog(span);
    if (env.OTLP_ENDPOINT) {
      const task = exportOtlpSpan(span, env);
      if (ctx?.waitUntil) ctx.waitUntil(task);
      else await task;
    }

    const headers = new Headers(response.headers);
    headers.set("traceparent", formatTraceparent(trace));
    headers.set("x-trace-id", trace.traceId);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};
