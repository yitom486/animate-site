import { createPagesFunctionHandler } from "@react-router/cloudflare";
import { handleWithEdgeCache, isBlockedScannerPath } from "../app/lib/cache/worker-edge-cache";
import {
  classifyAnimateRoute,
  createTraceContext,
  emitStructuredOtelLog,
  exportOtlpSpan,
  extractCfMeta,
  formatTraceparent,
  parseSampleRate,
  type OtelEnv,
  type SpanRecord,
} from "../app/lib/telemetry/otel.server";

// @ts-ignore - build output not yet typed
import * as build from "../build/server";

const reactRouterHandler = createPagesFunctionHandler({ build });
type PagesHandlerContext = Parameters<typeof reactRouterHandler>[0];

export const onRequest = async (context: PagesHandlerContext) => {
  const request = context.request as unknown as Request;
  const env = (context.env ?? {}) as OtelEnv;
  const url = new URL(request.url);
  const blocked = isBlockedScannerPath(url.pathname);
  const sampleRate = parseSampleRate(env.OTLP_SAMPLE_RATE);
  const trace = createTraceContext(request, blocked ? 0 : sampleRate);
  const startTimeMs = Date.now();
  const startPerf = performance.now();
  const { surface, route } = classifyAnimateRoute(url.pathname);
  const cf = extractCfMeta(request);

  let response: Response | undefined;
  let caughtError: unknown;

  try {
    response = await handleWithEdgeCache(
      request,
      (promise) => context.waitUntil(promise),
      () => reactRouterHandler(context),
    );
  } catch (error) {
    caughtError = error;
    throw error;
  } finally {
    const durationMs = Math.round((performance.now() - startPerf) * 100) / 100;
    const endTimeMs = startTimeMs + durationMs;
    const statusCode = caughtError ? 500 : (response?.status ?? 500);
    const edgeCache = blocked
      ? "BLOCKED"
      : (response?.headers.get("x-edge-cache") ?? response?.headers.get("x-img-cache") ?? "BYPASS");
    const appCache = response?.headers.get("x-app-cache") ?? undefined;

    const span: SpanRecord = {
      serviceName: "animate-site",
      name: `${request.method} ${route}`,
      kind: "SERVER",
      trace,
      startTimeMs,
      endTimeMs,
      statusCode: caughtError || statusCode >= 500 ? "ERROR" : "OK",
      statusMessage:
        caughtError instanceof Error
          ? caughtError.message
          : caughtError
            ? String(caughtError)
            : undefined,
      attributes: {
        "http.request.method": request.method,
        "http.route": route,
        "url.path": url.pathname,
        "http.response.status_code": statusCode,
        "animate.surface": surface,
        "animate.edge_cache": edgeCache,
        ...(appCache ? { "animate.app_cache": appCache } : {}),
        ...(cf.colo ? { "cloudflare.colo": cf.colo } : {}),
        ...(cf.country ? { "cloudflare.country": cf.country } : {}),
        ...(cf.asn ? { "cloudflare.asn": cf.asn } : {}),
      },
    };

    if (!blocked) {
      emitStructuredOtelLog(span);
      if (env.OTLP_ENDPOINT) {
        context.waitUntil(exportOtlpSpan(span, env));
      }
    }
  }

  const headers = new Headers(response.headers);
  headers.set("traceparent", formatTraceparent(trace));
  headers.set("x-trace-id", trace.traceId);
  headers.set("x-request-id", trace.requestId);
  const durationMs = Math.round((performance.now() - startPerf) * 100) / 100;
  headers.set("server-timing", `total;dur=${durationMs}`);

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};
