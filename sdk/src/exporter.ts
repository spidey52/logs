import { createHash, randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import axios, { type AxiosInstance } from "axios";
import Redis from "ioredis";
import type { ApiLogBatchItem, ApiLogEnvironment } from "./types.js";
import { createUploader, type FlushResult, type PostRows } from "./upload.js";

const gzipAsync = promisify(gzip);

export const REDIS_KEY_PREFIX = "api-logs:";

const DEFAULT_BATCH_SIZE = 500;
const DEFAULT_FLUSH_INTERVAL_MS = 60_000;
const DEFAULT_MAX_QUEUED_ROWS = 10_000;
const DEFAULT_MAX_ROW_BYTES = 10_000;
/** how often the collector looks at the queue (a full batch does not wait for the interval) */
const TICK_MS = 5_000;
const REQUEST_TIMEOUT_MS = 30_000;
/** longer than one request can take; an uploader that died frees the queue after this */
const LOCK_MS = REQUEST_TIMEOUT_MS + 15_000;

type OnError = (err: Error, context: { phase: "upload" | "enqueue" }) => void;

export type ApiLogCollectorOptions = {
  /** e.g. `https://logs.example.com` — no trailing slash */
  baseUrl: string;
  apiKey: string;
  environment: ApiLogEnvironment;
  redisUrl: string;
  /** Redis list key without the `api-logs:` prefix. Default: {@link buildQueueKey}(apiKey, environment). */
  queueKey?: string;
  /** Most rows in one upload, and the queue length that uploads at once (default 500, at most 1000). */
  batchSize?: number;
  /** Wait between uploads (default 60 000). A function is asked again every 5 s, so it can follow a live setting. */
  flushIntervalMs?: number | (() => number | Promise<number>);
  /** Sends `createCallers: true` so `caller_identifier` / `caller_name` upsert on the server. */
  createCallers?: boolean;
  /** Send bodies gzipped (default true). The server must accept `Content-Encoding: gzip`. */
  compress?: boolean;
  axios?: AxiosInstance;
  onError?: OnError;
};

export type ApiLogExporterOptions = ApiLogCollectorOptions & {
  /**
   * When true (default), this process also uploads. Set false to only queue in Redis and run an
   * {@link ApiLogCollector} (or the server's Redis→DB job) elsewhere.
   */
  autoFlush?: boolean;
  /** Rows kept in Redis while nothing uploads; past it the oldest are dropped (default 10 000). */
  maxQueuedRows?: number;
  /** A row larger than this is queued without its bodies (default 10 000 bytes), so the queue's memory is bounded. */
  maxRowBytes?: number;
};

export type ApiLogCollectorStatus = {
  queued: number;
  /** another process holds the queue right now */
  busyElsewhere: boolean;
  lastUpload: (FlushResult & { at: string }) | null;
  lastError: string | null;
  /** live mode is on in the log UI until this time: rows upload every few seconds */
  liveUntil: string | null;
};

/** Stable Redis list name (relative to {@link REDIS_KEY_PREFIX}) per project key + env. */
export function buildQueueKey(apiKey: string, environment: ApiLogEnvironment): string {
  const hash = createHash("sha256").update(apiKey).digest("hex").slice(0, 16);
  return `batch:${environment}:${hash}`;
}

const clampBatch = (n: number | undefined) => Math.max(1, Math.min(1000, Math.floor(n ?? DEFAULT_BATCH_SIZE)));
const asError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)));

/** The row as queued: with its own time, and without bodies when they make it too large. */
export function serializeRow(item: ApiLogBatchItem, maxRowBytes: number): string {
  const row = { ...item, timestamp: item.timestamp ?? new Date().toISOString() };
  const text = JSON.stringify(row);
  const bytes = Buffer.byteLength(text);
  if (bytes <= maxRowBytes) return text;
  const note = { truncated: true, bytes };
  return JSON.stringify({
    ...row,
    request_body: row.request_body == null ? undefined : note,
    response_body: row.response_body == null ? undefined : note,
  });
}

/** Queues rows in Redis; unless `autoFlush: false` it also runs an {@link ApiLogCollector} in this process. */
export class ApiLogExporter {
  readonly queueKey: string;
  private readonly redis: Redis;
  private readonly maxQueuedRows: number;
  private readonly maxRowBytes: number;
  private readonly onError?: OnError;
  private readonly collector: ApiLogCollector | null;

  constructor(opts: ApiLogExporterOptions) {
    this.onError = opts.onError;
    this.queueKey = opts.queueKey ?? buildQueueKey(opts.apiKey, opts.environment);
    this.maxQueuedRows = Math.max(1, Math.floor(opts.maxQueuedRows ?? DEFAULT_MAX_QUEUED_ROWS));
    this.maxRowBytes = opts.maxRowBytes ?? DEFAULT_MAX_ROW_BYTES;
    this.redis = new Redis(opts.redisUrl, { keyPrefix: REDIS_KEY_PREFIX });
    this.redis.on("error", () => undefined); // reported by the call that failed
    this.collector = opts.autoFlush === false ? null : new ApiLogCollector(opts);
    this.collector?.start();
  }

  /** Never rejects: logging must not break the caller. Failures go to `onError`. */
  async enqueue(item: ApiLogBatchItem): Promise<void> {
    try {
      const results = await this.redis
        .pipeline()
        .lpush(this.queueKey, serializeRow(item, this.maxRowBytes))
        .ltrim(this.queueKey, 0, this.maxQueuedRows - 1)
        .exec();
      const failed = results?.find(([err]) => err)?.[0];
      if (failed) throw failed;
    } catch (e) {
      this.onError?.(asError(e), { phase: "enqueue" });
    }
  }

  async stop(): Promise<void> {
    await this.collector?.stop();
    this.redis.disconnect();
  }
}

// KEYS[1] lock, ARGV[1] owner, ARGV[2] ms: take the lock, or keep it when it is already ours
const HOLD = `local v = redis.call('get', KEYS[1])
if v and v ~= ARGV[1] then return 0 end
redis.call('set', KEYS[1], ARGV[1], 'PX', ARGV[2])
return 1`;
// KEYS[1] lock, KEYS[2] list, ARGV[1] owner, ARGV[2] rows: remove uploaded rows, only while the lock is ours
const REMOVE = `if redis.call('get', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('ltrim', KEYS[2], 0, -(tonumber(ARGV[2]) + 1))
return 1`;
const RELEASE = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end
return 0`;

/**
 * Uploads the queue to `/api/v1/logs/batch` in bulk: every `flushIntervalMs`, or as soon as a full batch waits.
 * While live mode is on in the log UI (every upload's reply says how long it has left) it uploads on every look, about every 5 s.
 * Rows are removed only after the server took them. A lock in Redis lets one process upload at a time, so any
 * number of collectors may run on the same queue.
 */
export class ApiLogCollector {
  readonly queueKey: string;
  readonly batchSize: number;
  private readonly redis: Redis;
  private readonly lockKey: string;
  private readonly owner = randomUUID();
  private readonly flushIntervalMs: NonNullable<ApiLogCollectorOptions["flushIntervalMs"]>;
  private readonly onError?: OnError;
  private readonly flushQueue: ReturnType<typeof createUploader>;
  private running = false;
  private loop: Promise<void> | null = null;
  private wake: (() => void) | null = null;
  private lastAttempt = 0;
  private busyElsewhere = false;
  private lastUpload: ApiLogCollectorStatus["lastUpload"] = null;
  private lastError: string | null = null;
  private liveUntil = 0;

  constructor(opts: ApiLogCollectorOptions) {
    this.batchSize = clampBatch(opts.batchSize);
    this.flushIntervalMs = opts.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
    this.onError = opts.onError;
    this.queueKey = opts.queueKey ?? buildQueueKey(opts.apiKey, opts.environment);
    this.lockKey = `${this.queueKey}:uploader`;
    this.redis = new Redis(opts.redisUrl, { keyPrefix: REDIS_KEY_PREFIX });
    this.redis.on("error", () => undefined); // reported by the call that failed
    const post = createPost(opts, (msLeft) => {
      // time left, not an end time, so the two clocks need not agree
      this.liveUntil = Date.now() + msLeft;
    });
    this.flushQueue = createUploader({
      batchSize: this.batchSize,
      post: async (rows) => {
        if (!(await this.hold())) throw new Error("api-logs: another process took over the queue");
        return post(rows);
      },
      queue: {
        length: () => this.redis.llen(this.queueKey),
        oldest: async (n) => (await this.redis.lrange(this.queueKey, -n, -1)).reverse(),
        removeOldest: async (n) => {
          await this.redis.eval(REMOVE, 2, this.lockKey, this.queueKey, this.owner, n);
        },
      },
    });
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.loop = this.runLoop();
  }

  /** Lets the upload in progress finish. */
  async stop(): Promise<void> {
    this.running = false;
    this.wake?.();
    await this.loop;
    this.loop = null;
    this.redis.disconnect();
  }

  /** Uploads everything queued now. Null when another process is uploading; throws when an upload fails. */
  async flushOnce(): Promise<FlushResult | null> {
    this.busyElsewhere = !(await this.hold());
    if (this.busyElsewhere) return null;
    try {
      const result = await this.flushQueue(() => this.loop !== null && !this.running);
      this.lastError = null;
      if (result.batches) this.lastUpload = { at: new Date().toISOString(), ...result };
      return result;
    } finally {
      await this.redis.eval(RELEASE, 1, this.lockKey, this.owner).catch(() => undefined);
    }
  }

  async status(): Promise<ApiLogCollectorStatus> {
    const queued = await this.redis.llen(this.queueKey);
    return {
      queued,
      busyElsewhere: this.busyElsewhere,
      lastUpload: this.lastUpload,
      lastError: this.lastError,
      liveUntil: this.isLive() ? new Date(this.liveUntil).toISOString() : null,
    };
  }

  private async hold(): Promise<boolean> {
    return (await this.redis.eval(HOLD, 1, this.lockKey, this.owner, LOCK_MS)) === 1;
  }

  private async runLoop(): Promise<void> {
    while (this.running) {
      try {
        await this.tick();
      } catch (e) {
        const err = asError(e);
        this.lastError = err.message;
        this.onError?.(err, { phase: "upload" });
      }
      if (this.running) await this.pause(TICK_MS);
    }
  }

  private isLive(): boolean {
    return Date.now() < this.liveUntil;
  }

  private async tick(): Promise<void> {
    const wait = typeof this.flushIntervalMs === "function" ? await this.flushIntervalMs() : this.flushIntervalMs;
    const queued = await this.redis.llen(this.queueKey);
    if (!queued || (!this.isLive() && queued < this.batchSize && Date.now() - this.lastAttempt < wait)) return;
    this.lastAttempt = Date.now();
    await this.flushOnce();
  }

  private pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.wake = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.wake = done;
    });
  }
}

/** Live time left in an upload's reply; 0 when it is off or the server does not know live mode. */
function liveMsLeft(reply: unknown): number {
  try {
    const ms = Number(JSON.parse(String(reply)).data.liveMsLeft);
    return ms > 0 ? ms : 0;
  } catch {
    return 0;
  }
}

function createPost(opts: ApiLogCollectorOptions, onLive: (msLeft: number) => void): PostRows {
  const http = opts.axios ?? axios.create();
  const url = `${opts.baseUrl.replace(/\/+$/, "")}/api/v1/logs/batch`;
  const createCallers = opts.createCallers ?? true;
  const compress = opts.compress ?? true;

  return async (rows) => {
    const text = `{"createCallers":${createCallers},"logs":[${rows.join(",")}]}`;
    const body = compress ? await gzipAsync(text) : text;
    const res = await http
      .post(url, body, {
        headers: {
          "Content-Type": "application/json",
          "X-API-Key": opts.apiKey,
          "X-Environment": opts.environment,
          ...(compress ? { "Content-Encoding": "gzip" } : {}),
        },
        // axios would otherwise parse JSON text by itself
        transformResponse: (data: unknown) => data,
        responseType: "text",
        timeout: REQUEST_TIMEOUT_MS,
        maxBodyLength: Infinity,
        validateStatus: () => true,
      })
      .catch((e: unknown) => {
        // never pass the axios error on: it carries the API key and the whole body into the caller's log
        throw new Error(`api-logs server not reached: ${asError(e).message || (e as { code?: string }).code}`);
      });
    if (res.status < 200 || res.status >= 300) {
      return { ok: false, status: res.status, message: String(res.data ?? "").slice(0, 300) };
    }
    onLive(liveMsLeft(res.data));
    return { ok: true };
  };
}
