import type { apiLogBodies, apiLogHeaders, apiLogs } from "../db/schema";

type LogRow = typeof apiLogs.$inferSelect;
type HeadersRow = typeof apiLogHeaders.$inferSelect | null | undefined;
type BodiesRow = typeof apiLogBodies.$inferSelect | null | undefined;

export type LogReplayResult = {
  url: string;
  method: string;
  statusCode: number | null;
  responseTimeMs: number;
  responseHeaders: Record<string, string>;
  responseBody: unknown;
  error: string | null;
};

const SKIP_REQUEST_HEADERS = new Set([
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
  "keep-alive",
  "te",
  "trailer",
  "upgrade",
  "proxy-connection",
  "proxy-authenticate",
  "proxy-authorization",
  "expect",
  "http2-settings",
]);

const MAX_RESPONSE_BYTES = 1_000_000;
const DEFAULT_TIMEOUT_MS = 30_000;

function headerString(v: unknown): string | null {
  if (v == null) return null;
  const s = typeof v === "string" ? v : Array.isArray(v) ? v.join(", ") : String(v);
  const t = s.trim();
  return t || null;
}

/** Rebuild request headers from partitioned log columns + extras. */
export function rebuildRequestHeaders(headers: HeadersRow): Record<string, string> {
  if (!headers) return {};

  const out: Record<string, string> = {};
  const known: Array<[string, string | null | undefined]> = [
    ["content-type", headers.requestContentType],
    ["accept", headers.requestAccept],
    ["authorization", headers.requestAuthorization],
    ["origin", headers.requestOrigin],
    ["referer", headers.requestReferer],
    ["x-forwarded-for", headers.requestXForwardedFor],
    ["x-request-id", headers.requestXRequestId],
  ];

  for (const [k, v] of known) {
    if (v) out[k] = v;
  }

  for (const [k, v] of Object.entries(headers.requestHeadersExtra ?? {})) {
    const str = headerString(v);
    if (str) out[k] = str;
  }

  const filtered: Record<string, string> = {};
  for (const [k, v] of Object.entries(out)) {
    if (SKIP_REQUEST_HEADERS.has(k.toLowerCase())) continue;
    filtered[k] = v;
  }
  return filtered;
}

function schemeFromUrlish(value: string | null | undefined): "http" | "https" | null {
  if (!value) return null;
  try {
    const u = new URL(value);
    if (u.protocol === "http:" || u.protocol === "https:") {
      return u.protocol.slice(0, -1) as "http" | "https";
    }
  } catch {
    /* ignore */
  }
  return null;
}

function defaultScheme(host: string, headers: Record<string, string>): "http" | "https" {
  const fromOrigin = schemeFromUrlish(headers.origin);
  if (fromOrigin) return fromOrigin;
  const fromReferer = schemeFromUrlish(headers.referer);
  if (fromReferer) return fromReferer;

  const hostname = host.split(":")[0]?.toLowerCase() ?? "";
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname.endsWith(".local")) {
    return "http";
  }
  return "https";
}

function buildQueryString(queryParams: Record<string, string> | null | undefined): string {
  if (!queryParams || !Object.keys(queryParams).length) return "";
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(queryParams)) {
    if (v == null) continue;
    sp.append(k, String(v));
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

/**
 * Build the absolute URL for a logged request.
 * `baseUrl` overrides host/scheme (e.g. `https://staging.api.example.com`).
 */
export function buildReplayUrl(
  log: Pick<LogRow, "host" | "path" | "queryParams">,
  headers: Record<string, string>,
  baseUrl?: string | null,
): string {
  const path = log.path?.startsWith("/") ? log.path : `/${log.path || ""}`;
  const qs = buildQueryString(log.queryParams);

  if (baseUrl?.trim()) {
    const base = baseUrl.trim().replace(/\/+$/, "");
    return `${base}${path}${qs}`;
  }

  const host = (log.host ?? "").trim();
  if (!host) {
    throw new Error("missing_host");
  }

  // Host may already be a full URL in some integrations.
  if (/^https?:\/\//i.test(host)) {
    const u = new URL(host);
    u.pathname = path;
    u.search = qs.replace(/^\?/, "");
    return u.toString();
  }

  const scheme = defaultScheme(host, headers);
  return `${scheme}://${host}${path}${qs}`;
}

function encodeBody(
  body: unknown,
  headers: Record<string, string>,
): { body: string | undefined; headers: Record<string, string> } {
  if (body == null) return { body: undefined, headers };

  if (typeof body === "string") {
    return { body, headers };
  }

  const next = { ...headers };
  if (!Object.keys(next).some((k) => k.toLowerCase() === "content-type")) {
    next["content-type"] = "application/json";
  }
  return { body: JSON.stringify(body), headers: next };
}

async function readResponseBody(res: Response): Promise<unknown> {
  const buf = await res.arrayBuffer();
  const slice = buf.byteLength > MAX_RESPONSE_BYTES ? buf.slice(0, MAX_RESPONSE_BYTES) : buf;
  const text = new TextDecoder().decode(slice);
  const ct = res.headers.get("content-type") ?? "";
  if (ct.includes("application/json") || ct.includes("+json")) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

export async function replayLogRequest(opts: {
  log: LogRow;
  headers: HeadersRow;
  body: BodiesRow;
  baseUrl?: string | null;
  timeoutMs?: number;
}): Promise<LogReplayResult> {
  const method = (opts.log.method || "GET").toUpperCase();
  const reqHeaders = rebuildRequestHeaders(opts.headers);
  let url: string;
  try {
    url = buildReplayUrl(opts.log, reqHeaders, opts.baseUrl);
  } catch (e) {
    return {
      url: "",
      method,
      statusCode: null,
      responseTimeMs: 0,
      responseHeaders: {},
      responseBody: null,
      error: e instanceof Error ? e.message : String(e),
    };
  }

  const encoded = encodeBody(opts.body?.requestBody, reqHeaders);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();

  try {
    const res = await fetch(url, {
      method,
      headers: encoded.headers,
      body: method === "GET" || method === "HEAD" ? undefined : encoded.body,
      signal: controller.signal,
      redirect: "manual",
    });

    const responseHeaders: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      responseHeaders[k] = v;
    });

    const responseBody = await readResponseBody(res);
    return {
      url,
      method,
      statusCode: res.status,
      responseTimeMs: Date.now() - started,
      responseHeaders,
      responseBody,
      error: null,
    };
  } catch (e) {
    const message =
      e instanceof Error
        ? e.name === "AbortError"
          ? `timeout after ${timeoutMs}ms`
          : e.message
        : String(e);
    return {
      url,
      method,
      statusCode: null,
      responseTimeMs: Date.now() - started,
      responseHeaders: {},
      responseBody: null,
      error: message,
    };
  } finally {
    clearTimeout(timer);
  }
}
