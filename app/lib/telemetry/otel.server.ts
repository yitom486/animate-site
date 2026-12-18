/**
 * 轻量级 OpenTelemetry（W3C Trace Context + OTel Semantic Conventions + OTLP/HTTP JSON）。
 *
 * 设计目标：
 * - 零重型 SDK 依赖，单次请求 CPU 开销 < 0.1ms，适配 Cloudflare Workers Free Tier 10ms 上限。
 * - 同时服务两层可观测：
 *   1) 结构化 JSON 日志（Cloudflare Workers Logs / Live Tail 可直接按 OTel 字段检索）
 *   2) 可选 OTLP/HTTP JSON (`v1/traces`) 异步上报（通过 waitUntil，兼容 Grafana Cloud / Axiom / Honeycomb / OTel Collector / 自建 Ops Collector）
 */

export type OtelEnv = {
  OTLP_ENDPOINT?: string;
  OTLP_AUTH_HEADER?: string;
  OTLP_SAMPLE_RATE?: string;
};

export interface TraceContext {
  requestId: string;
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  sampled: boolean;
}

export type OtelAttrValue = string | number | boolean | undefined;

export interface SpanRecord {
  serviceName: string;
  name: string;
  kind: "SERVER" | "INTERNAL" | "CLIENT";
  trace: TraceContext;
  startTimeMs: number;
  endTimeMs: number;
  statusCode: "OK" | "ERROR" | "UNSET";
  statusMessage?: string;
  attributes: Record<string, OtelAttrValue>;
}

const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;
const ALL_ZERO_TRACE = "00000000000000000000000000000000";
const ALL_ZERO_SPAN = "0000000000000000";

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

export function formatTraceparent(
  trace: Pick<TraceContext, "traceId" | "spanId" | "sampled">,
): string {
  return `00-${trace.traceId}-${trace.spanId}-${trace.sampled ? "01" : "00"}`;
}

export function parseSampleRate(raw?: string): number {
  if (!raw) return 1;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return 1;
  return Math.max(0, Math.min(1, parsed));
}

export function createTraceContext(request?: Request, sampleRate = 1): TraceContext {
  const requestId = request?.headers.get("cf-ray") ?? crypto.randomUUID();
  const incoming = request?.headers.get("traceparent")?.trim();
  const match = incoming ? TRACEPARENT_RE.exec(incoming) : null;

  if (match) {
    const traceId = match[1]!.toLowerCase();
    const parentSpanId = match[2]!.toLowerCase();
    const flags = Number.parseInt(match[3]!, 16);
    if (traceId !== ALL_ZERO_TRACE && parentSpanId !== ALL_ZERO_SPAN) {
      return {
        requestId,
        traceId,
        spanId: randomHex(8),
        parentSpanId,
        sampled: (flags & 1) === 1,
      };
    }
  }

  return {
    requestId,
    traceId: randomHex(16),
    spanId: randomHex(8),
    sampled: sampleRate >= 1 || Math.random() < sampleRate,
  };
}

function toOtlpAttributes(attrs: Record<string, OtelAttrValue>) {
  const out: Array<{
    key: string;
    value: { stringValue?: string; intValue?: string; doubleValue?: number; boolValue?: boolean };
  }> = [];
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined) continue;
    if (typeof value === "string") {
      out.push({ key, value: { stringValue: value } });
    } else if (typeof value === "boolean") {
      out.push({ key, value: { boolValue: value } });
    } else if (typeof value === "number" && Number.isFinite(value)) {
      if (Number.isInteger(value)) {
        out.push({ key, value: { intValue: String(value) } });
      } else {
        out.push({ key, value: { doubleValue: value } });
      }
    }
  }
  return out;
}

const SPAN_KIND_CODE: Record<SpanRecord["kind"], number> = {
  INTERNAL: 1,
  SERVER: 2,
  CLIENT: 3,
};

const STATUS_CODE: Record<SpanRecord["statusCode"], number> = {
  UNSET: 0,
  OK: 1,
  ERROR: 2,
};

function msToUnixNano(ms: number): string {
  return String(BigInt(Math.max(0, Math.round(ms))) * 1_000_000n);
}

/** 构造标准 OTLP/HTTP JSON ExportTraceServiceRequest 载荷 */
export function buildOtlpTracePayload(span: SpanRecord) {
  return {
    resourceSpans: [
      {
        resource: {
          attributes: toOtlpAttributes({
            "service.name": span.serviceName,
            "cloud.provider": "cloudflare",
            "cloud.platform": "cloudflare.workers",
          }),
        },
        scopeSpans: [
          {
            scope: {
              name: "animate-site-otel",
              version: "1.0.0",
            },
            spans: [
              {
                traceId: span.trace.traceId,
                spanId: span.trace.spanId,
                ...(span.trace.parentSpanId ? { parentSpanId: span.trace.parentSpanId } : {}),
                name: span.name,
                kind: SPAN_KIND_CODE[span.kind],
                startTimeUnixNano: msToUnixNano(span.startTimeMs),
                endTimeUnixNano: msToUnixNano(span.endTimeMs),
                attributes: toOtlpAttributes(span.attributes),
                status: {
                  code: STATUS_CODE[span.statusCode],
                  ...(span.statusMessage ? { message: span.statusMessage } : {}),
                },
              },
            ],
          },
        ],
      },
    ],
  };
}

function resolveTracesUrl(rawEndpoint: string): string | null {
  try {
    const url = new URL(rawEndpoint.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.pathname.endsWith("/v1/traces")) {
      url.pathname = `${url.pathname.replace(/\/$/, "")}/v1/traces`;
    }
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * 异步导出 OTLP/HTTP JSON trace（仅在配置了 OTLP_ENDPOINT 且 sampled=true 时执行）。
 * 失败静默降级，绝不阻塞或拖垮主请求。
 */
export async function exportOtlpSpan(
  span: SpanRecord,
  env?: OtelEnv,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (!span.trace.sampled || !env?.OTLP_ENDPOINT) return false;
  const endpoint = resolveTracesUrl(env.OTLP_ENDPOINT);
  if (!endpoint) return false;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (env.OTLP_AUTH_HEADER?.trim()) {
    headers.Authorization = env.OTLP_AUTH_HEADER.trim();
  }

  try {
    const res = await fetcher(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(buildOtlpTracePayload(span)),
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function extractCfMeta(request: Request): {
  colo?: string;
  country?: string;
  asn?: number;
} {
  const cf = (request as Request & { cf?: Record<string, unknown> }).cf;
  if (!cf || typeof cf !== "object") return {};
  return {
    colo: typeof cf.colo === "string" ? cf.colo : undefined,
    country: typeof cf.country === "string" ? cf.country : undefined,
    asn: typeof cf.asn === "number" ? cf.asn : undefined,
  };
}

export function classifyAnimateRoute(pathname: string): {
  surface: "api" | "img" | "html" | "data" | "other";
  route: string;
} {
  if (pathname === "/api/img") return { surface: "img", route: "/api/img" };
  if (pathname.startsWith("/api/")) {
    const normalized = pathname.replace(
      /\/api\/anime\/(detail|card|comments|downloads|bilibili|related)\/\d+/,
      "/api/anime/$1/:id",
    );
    return { surface: "api", route: normalized };
  }
  if (pathname.endsWith(".data")) return { surface: "data", route: "/*.data" };
  if (pathname === "/") return { surface: "html", route: "/" };
  if (pathname === "/anime" || pathname === "/anime/") return { surface: "html", route: "/anime" };
  if (/^\/anime\/\d+\/?$/.test(pathname)) return { surface: "html", route: "/anime/:id" };
  if (pathname === "/news" || pathname === "/news/") return { surface: "html", route: "/news" };
  if (/^\/news\/[a-f0-9]{64}\/?$/.test(pathname)) return { surface: "html", route: "/news/:id" };
  if (pathname === "/season" || pathname === "/season/")
    return { surface: "html", route: "/season" };
  if (pathname === "/discover" || pathname === "/discover/")
    return { surface: "html", route: "/discover" };
  if (pathname === "/watchlist" || pathname === "/watchlist/")
    return { surface: "html", route: "/watchlist" };
  if (/^\/person\/\d+\/?$/.test(pathname)) return { surface: "html", route: "/person/:id" };
  if (/^\/(?:anime|book|music|game|real)\/blog\/?$/.test(pathname)) {
    return { surface: "html", route: "/:section/blog" };
  }
  if (/^\/(?:anime|book|music|game|real)\/blog\/\d+\/?$/.test(pathname)) {
    return { surface: "html", route: "/:section/blog/:id" };
  }
  return { surface: "other", route: "/*" };
}

export function emitStructuredOtelLog(span: SpanRecord) {
  const durationMs = Math.round((span.endTimeMs - span.startTimeMs) * 100) / 100;
  const record: Record<string, unknown> = {
    event: span.kind === "SERVER" ? "http.request" : "worker.job",
    "service.name": span.serviceName,
    "trace.id": span.trace.traceId,
    "span.id": span.trace.spanId,
    ...(span.trace.parentSpanId ? { "parent.span.id": span.trace.parentSpanId } : {}),
    "request.id": span.trace.requestId,
    "span.name": span.name,
    duration_ms: durationMs,
    ...span.attributes,
  };
  if (span.statusCode === "ERROR") {
    if (span.statusMessage) record["error.message"] = span.statusMessage;
    console.error(record);
  } else {
    const status = span.attributes["http.response.status_code"];
    if (typeof status === "number" && status >= 500) console.error(record);
    else if (typeof status === "number" && status >= 400) console.warn(record);
    else console.log(record);
  }
}
