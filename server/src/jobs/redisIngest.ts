import Redis from "ioredis";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { projects } from "../db/schema";
import { fullQueueKey, REDIS_KEY_PREFIX } from "../lib/queueKey";
import { ingestLogBatch } from "../services/logIngest";
import { logBatchItemSchema } from "../validation";

type QueueProject = {
  projectId: string;
  environment: string;
  redisKey: string;
};

function redisUrl(): string | null {
  const u = process.env.REDIS_URL?.trim();
  return u || null;
}

function ingestEnabled(): boolean {
  if (process.env.REDIS_INGEST_ENABLED === "0" || process.env.REDIS_INGEST_ENABLED === "false") return false;
  return true;
}

function batchSize(): number {
  const n = Number(process.env.REDIS_INGEST_BATCH_SIZE ?? 100);
  return Number.isFinite(n) ? Math.max(1, Math.min(1000, Math.floor(n))) : 100;
}

function projectRefreshMs(): number {
  const n = Number(process.env.REDIS_INGEST_PROJECT_REFRESH_MS ?? 30_000);
  return Number.isFinite(n) && n >= 5_000 ? Math.floor(n) : 30_000;
}

function parseRows(rows: string[]) {
  const logs = [];
  for (const row of rows) {
    try {
      const raw = JSON.parse(row) as unknown;
      const parsed = logBatchItemSchema.safeParse(raw);
      if (parsed.success) logs.push(parsed.data);
      else console.warn("[redis-ingest] skip invalid log payload", parsed.error.flatten());
    } catch {
      console.warn("[redis-ingest] skip corrupt redis row");
    }
  }
  return logs;
}

async function loadQueueProjects(): Promise<Map<string, QueueProject>> {
  const rows = await db
    .select({
      id: projects.id,
      apiKey: projects.apiKey,
      environment: projects.environment,
      isActive: projects.isActive,
    })
    .from(projects)
    .where(eq(projects.isActive, true));

  const map = new Map<string, QueueProject>();
  for (const r of rows) {
    const redisKey = fullQueueKey(r.apiKey, r.environment);
    map.set(redisKey, {
      projectId: r.id,
      environment: r.environment,
      redisKey,
    });
  }
  return map;
}

/**
 * Background worker: BRPOP per-project Redis lists → insert into Postgres.
 * Queue key format matches the SDK (`api-logs:batch:{env}:{apiKeyHash}`).
 */
export function startRedisIngestJob(): void {
  if (!ingestEnabled()) {
    console.log("[redis-ingest] disabled via REDIS_INGEST_ENABLED");
    return;
  }

  const url = redisUrl();
  if (!url) {
    console.log("[redis-ingest] skipped (REDIS_URL not set)");
    return;
  }

  const redis = new Redis(url, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
  });

  const size = batchSize();
  const refreshEvery = projectRefreshMs();
  let queues = new Map<string, QueueProject>();
  let lastRefresh = 0;
  let running = true;

  const refresh = async () => {
    try {
      queues = await loadQueueProjects();
      lastRefresh = Date.now();
      console.log(`[redis-ingest] watching ${queues.size} project queue(s) (prefix ${REDIS_KEY_PREFIX})`);
    } catch (e) {
      console.error("[redis-ingest] failed to load projects", e);
    }
  };

  const loop = async () => {
    await refresh();

    while (running) {
      try {
        if (Date.now() - lastRefresh >= refreshEvery) await refresh();

        const keys = [...queues.keys()];
        if (!keys.length) {
          await new Promise((r) => setTimeout(r, 5_000));
          continue;
        }

        // BRPOP key1 key2 … timeout — first non-empty list wins.
        const popped = await redis.brpop(...keys, 5);
        if (!popped) continue;

        const [redisKey, payload] = popped;
        const project = queues.get(redisKey);
        if (!project) {
          console.warn("[redis-ingest] popped unknown key, dropping", redisKey);
          continue;
        }

        const rows = [payload];
        // Drain the rest of a bulk window from the same queue (total up to `size`).
        const more = await redis.lpop(redisKey, Math.max(0, size - 1));
        if (more?.length) {
          rows.push(...(Array.isArray(more) ? more : [more]));
        }

        const logs = parseRows(rows);
        if (!logs.length) continue;

        const result = await ingestLogBatch({
          projectId: project.projectId,
          environment: project.environment,
          logs,
          createCallers: true,
        });

        if (result.failedCount > 0) {
          console.warn("[redis-ingest] partial batch", {
            projectId: project.projectId,
            successCount: result.successCount,
            failedCount: result.failedCount,
            total: result.total,
            errors: result.errors,
          });
        } else if (result.successCount > 0) {
          console.log("[redis-ingest] bulk insert", {
            projectId: project.projectId,
            count: result.successCount,
          });
        }
      } catch (e) {
        if (!running) break;
        console.error("[redis-ingest] loop error", e);
        await new Promise((r) => setTimeout(r, 1_000));
      }
    }
  };

  void loop();

  const shutdown = () => {
    running = false;
    redis.disconnect();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  console.log("[redis-ingest] started");
}
