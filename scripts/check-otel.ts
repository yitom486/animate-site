import assert from "node:assert/strict";
import {
  buildOtlpTracePayload,
  classifyAnimateRoute,
  createTraceContext,
  exportOtlpSpan,
  formatTraceparent,
  parseSampleRate,
  type SpanRecord,
} from "../app/lib/telemetry/otel.server";

// 1. W3C traceparent 解析与透传
const incomingTraceId = "4bf92f3577b34da6a3ce929d0e0e4736";
const incomingSpanId = "00f067aa0ba902b7";
const parsed = createTraceContext(
  new Request("https://lowbculture.com/", {
    headers: {
      traceparent: `00-${incomingTraceId}-${incomingSpanId}-01`,
      "cf-ray": "abc123-SIN",
    },
  }),
);
assert.equal(parsed.traceId, incomingTraceId);
assert.equal(parsed.parentSpanId, incomingSpanId);
assert.notEqual(parsed.spanId, incomingSpanId);
assert.match(parsed.spanId, /^[0-9a-f]{16}$/);
assert.equal(parsed.sampled, true);
assert.equal(parsed.requestId, "abc123-SIN");
assert.equal(formatTraceparent(parsed), `00-${incomingTraceId}-${parsed.spanId}-01`);

// 2. 非法全零 traceparent 自动回退生成新链路
const fallback = createTraceContext(
  new Request("https://lowbculture.com/", {
    headers: {
      traceparent: "00-00000000000000000000000000000000-0000000000000000-01",
    },
  }),
);
assert.match(fallback.traceId, /^[0-9a-f]{32}$/);
assert.equal(fallback.parentSpanId, undefined);

// 3. 路由归类防止高基数 span 名称
assert.deepEqual(classifyAnimateRoute("/anime/328609"), { surface: "html", route: "/anime/:id" });
assert.deepEqual(classifyAnimateRoute("/api/anime/detail/328609"), {
  surface: "api",
  route: "/api/anime/detail/:id",
});
assert.deepEqual(classifyAnimateRoute("/api/img"), { surface: "img", route: "/api/img" });
assert.deepEqual(classifyAnimateRoute("/anime/blog/12345"), {
  surface: "html",
  route: "/:section/blog/:id",
});

// 4. OTLP/HTTP JSON 载荷结构校验
const span: SpanRecord = {
  serviceName: "animate-site",
  name: "GET /anime/:id",
  kind: "SERVER",
  trace: parsed,
  startTimeMs: 1_797_520_000_000,
  endTimeMs: 1_797_520_000_012,
  statusCode: "OK",
  attributes: {
    "http.request.method": "GET",
    "http.response.status_code": 200,
    "animate.edge_cache": "HIT",
  },
};
const payload = buildOtlpTracePayload(span);
assert.equal(payload.resourceSpans.length, 1);
const otlpSpan = payload.resourceSpans[0]!.scopeSpans[0]!.spans[0]!;
assert.equal(otlpSpan.traceId, incomingTraceId);
assert.equal(otlpSpan.parentSpanId, incomingSpanId);
assert.equal(otlpSpan.kind, 2);
assert.equal(otlpSpan.status.code, 1);
assert.equal(otlpSpan.startTimeUnixNano, "1797520000000000000");
assert.equal(otlpSpan.endTimeUnixNano, "1797520000012000000");

// 5. 未配置 endpoint 时不发外网请求；配置后正确拼装 /v1/traces 与 Authorization
let fetchCalls = 0;
assert.equal(
  await exportOtlpSpan(span, {}, (async () => {
    fetchCalls += 1;
    return new Response("ok");
  }) as unknown as typeof fetch),
  false,
);
assert.equal(fetchCalls, 0);

let capturedUrl = "";
let capturedAuth = "";
const ok = await exportOtlpSpan(
  span,
  { OTLP_ENDPOINT: "https://otlp.example.test", OTLP_AUTH_HEADER: "Bearer test-token" },
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedAuth = new Headers(init?.headers).get("authorization") ?? "";
    return new Response(null, { status: 200 });
  }) as unknown as typeof fetch,
);
assert.equal(ok, true);
assert.equal(capturedUrl, "https://otlp.example.test/v1/traces");
assert.equal(capturedAuth, "Bearer test-token");

assert.equal(parseSampleRate("0.25"), 0.25);
assert.equal(parseSampleRate("invalid"), 1);

console.log("OpenTelemetry 检查通过：W3C traceparent、路由归一化、OTLP/HTTP JSON 载荷与异步导出。");
