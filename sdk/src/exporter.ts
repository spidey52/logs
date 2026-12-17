import { createHash } from "node:crypto";
import axios, { type AxiosInstance, isAxiosError } from "axios";
import Redis from "ioredis";
import type { ApiLogBatchItem, ApiLogEnvironment } from "./types.js";

export const REDIS_KEY_PREFIX = "api-logs:";

export type ApiLogExporterOptions = {
  /** e.g. `https://logs.example.com` — no trailing slash */
  baseUrl: string;
  apiKey: string;
  environment: ApiLogEnvironment;
  /** Flush when the queue reaches this size (default 100). */
  batchSize?: number;
  /** Sends `createCallers: true` so `caller_identifier` / `caller_name` upsert on the server. */
  createCallers?: boolean;
  flushIntervalMs?: number;
  /**
   * When true (default), starts an in-process HTTP flush loop.
   * Set false to only enqueue — let the api-logs server Redis→DB worker ingest.
   */
  autoFlush?: boolean;
  redisUrl: string;
  axios?: AxiosInstance;
  onError?: (err: Error, context: { phase: "upload" | "enqueue" }) => void;
};

export type ApiLogCollectorOptions = {
  baseUrl: string;
  apiKey: string;
  environment: ApiLogEnvironment;
  redisUrl: string;
  /**
   * Redis list key **without** the `api-logs:` prefix.
   * Defaults to {@link buildQueueKey}(apiKey, environment).
   */
  queueKey?: string;
  batchSize?: number;
  createCallers?: boolean;
  /** BRPOP timeout in seconds; `0` blocks forever (default). */
  blockTimeoutSec?: number;
  axios?: AxiosInstance;
  onError?: (err: Error, context: { phase: "upload" }) => void;
};

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

/** Stable Redis list name (relative to {@link REDIS_KEY_PREFIX}) per project key + env. */
export function buildQueueKey(apiKey: string, environment: ApiLogEnvironment): string {
  const hash = createHash("sha256").update(apiKey).digest("hex").slice(0, 16);
  return `batch:${environment}:${hash}`;
}

function uploadErrorMessage(e: unknown): string {
  if (isAxiosError(e)) {
    const st = e.response?.status;
    const data = e.response?.data;
    const body =
      typeof data === "object" && data && "error" in data && typeof (data as { error: unknown }).error === "string"
        ? (data as { error: string }).error
        : typeof data === "string"
          ? data.slice(0, 200)
          : "";
    return `api-logs batch failed: HTTP ${st ?? "?"} ${body || e.message}`.trim();
  }
  return e instanceof Error ? e.message : String(e);
}

function createIngestHttp(
  baseUrl: string,
  apiKey: string,
  environment: ApiLogEnvironment,
  instance?: AxiosInstance,
): AxiosInstance {
  return (
    instance ??
    axios.create({
      baseURL: normalizeBaseUrl(baseUrl),
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": apiKey,
        "X-Environment": environment,
      },
    })
  );
}

async function uploadBatch(
  http: AxiosInstance,
  logs: ApiLogBatchItem[],
  createCallers: boolean,
  onError?: (err: Error, context: { phase: "upload" }) => void,
): Promise<void> {
  if (!logs.length) return;
  const body: { createCallers?: boolean; logs: ApiLogBatchItem[] } = { logs };
  if (createCallers) body.createCallers = true;
  try {
    await http.post("/api/v1/logs/batch", body);
  } catch (e) {
    const err = new Error(uploadErrorMessage(e));
    onError?.(err, { phase: "upload" });
  }
}

function parseLogRows(rows: string[]): ApiLogBatchItem[] {
  const out: ApiLogBatchItem[] = [];
  for (const row of rows) {
    try {
      out.push(JSON.parse(row) as ApiLogBatchItem);
    } catch {
      // skip corrupt entries
    }
  }
  return out;
}

/**
 * Queues rows in Redis. By default also flushes via HTTP (`autoFlush: true`).
 * Set `autoFlush: false` when the api-logs server Redis→DB worker handles ingest.
 */
export class ApiLogExporter {
  readonly batchSize: number;
  readonly queueKey: string;
  private readonly redis: Redis;
  private readonly onError?: ApiLogExporterOptions["onError"];
  private collector: ApiLogCollector | null = null;

  constructor(opts: ApiLogExporterOptions) {
    this.batchSize = Math.max(1, Math.min(1000, opts.batchSize ?? 100));
    this.onError = opts.onError;
    this.queueKey = buildQueueKey(opts.apiKey, opts.environment);
    this.redis = new Redis(opts.redisUrl, { keyPrefix: REDIS_KEY_PREFIX });

    if (opts.autoFlush !== false) {
      this.collector = new ApiLogCollector({
        baseUrl: opts.baseUrl,
        apiKey: opts.apiKey,
        environment: opts.environment,
        redisUrl: opts.redisUrl,
        queueKey: this.queueKey,
        batchSize: this.batchSize,
        createCallers: opts.createCallers ?? true,
        axios: opts.axios,
        onError: opts.onError ? (err, ctx) => opts.onError?.(err, ctx) : undefined,
      });
      this.collector.start();
    }
  }

  async enqueue(item: ApiLogBatchItem): Promise<void> {
    try {
      await this.redis.lpush(this.queueKey, JSON.stringify(item));
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      this.onError?.(err, { phase: "enqueue" });
      throw err;
    }
  }

  async stop(): Promise<void> {
    await this.collector?.stop();
    this.collector = null;
    this.redis.disconnect();
  }
}

/**
 * Drains a Redis list and POSTs batches to `/api/v1/logs/batch`.
 */
export class ApiLogCollector {
  readonly queueKey: string;
  readonly batchSize: number;
  private readonly redis: Redis;
  private readonly http: AxiosInstance;
  private readonly createCallers: boolean;
  private readonly onError?: ApiLogCollectorOptions["onError"];
  private readonly blockTimeoutSec: number;
  private running = false;
  private loop: Promise<void> | null = null;

  constructor(opts: ApiLogCollectorOptions) {
    this.batchSize = Math.max(1, Math.min(1000, opts.batchSize ?? 100));
    this.createCallers = opts.createCallers ?? true;
    this.onError = opts.onError;
    this.blockTimeoutSec = Math.max(0, opts.blockTimeoutSec ?? 0);
    this.queueKey = opts.queueKey ?? buildQueueKey(opts.apiKey, opts.environment);
    this.redis = new Redis(opts.redisUrl, { keyPrefix: REDIS_KEY_PREFIX });
    this.http = createIngestHttp(opts.baseUrl, opts.apiKey, opts.environment, opts.axios);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.loop = this.runLoop();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.redis.disconnect();
    await this.loop?.catch(() => undefined);
    this.loop = null;
  }

  async flushOnce(): Promise<number> {
    const rows = await this.redis.lpop(this.queueKey, this.batchSize);
    if (!rows?.length) return 0;
    const logs = parseLogRows(Array.isArray(rows) ? rows : [rows]);
    await uploadBatch(this.http, logs, this.createCallers, this.onError);
    return logs.length;
  }

  private async runLoop(): Promise<void> {
    while (this.running) {
      try {
        const popped = await this.redis.brpop(this.queueKey, this.blockTimeoutSec);
        if (!this.running) break;
        if (!popped) continue;

        const batch = parseLogRows([popped[1]]);
        const next = await this.redis.lpop(this.queueKey, this.batchSize);
        if (next?.length) {
          batch.push(...parseLogRows(Array.isArray(next) ? next : [next]));
        }

        await uploadBatch(this.http, batch, this.createCallers, this.onError);
      } catch (e) {
        if (!this.running) break;
        const err = e instanceof Error ? e : new Error(String(e));
        this.onError?.(err, { phase: "upload" });
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }
}
