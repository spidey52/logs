import { and, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { db } from "./db";
import { apiLogBodies, apiLogHeaders, apiLogs, callers, projects } from "./db/schema";
import { newApiKey } from "./lib/apiKey";
import { decodeCursor } from "./lib/cursor";
import { clientIp } from "./lib/http";
import { newId } from "./lib/ids";
import { now, resolveRequestTimezone } from "./lib/time";
import { replayPassword } from "./lib/env";
import { queryCallersPage } from "./services/callerQueries";
import { liveState, setLive, tellUploader } from "./services/liveMode";
import { ingestLogBatch, ingestLogItem } from "./services/logIngest";
import {
  averageResponseTime,
  countLogs,
  countLogsSinceStartOfDay,
  distinctPaths,
  queryCallerSummary,
  queryErrorSummary,
  queryHourly,
  queryLogsPage,
  querySlowSummary,
  statusCodeDistribution as fetchStatusCodeDistribution,
  type LogFilter,
  type LogListSort,
} from "./services/logQueries";
import { replayLogRequest } from "./services/logReplay";
import { queryAnalyticsRange, analyticsTimezone } from "./jobs/pruneAnalytics";
import {
  buildLogsListQuerySchema,
  callerCreateBody,
  callerListQuery,
  callerUpdateBody,
  environmentSchema,
  liveModeBody,
  logBatchBodySchema,
  logIngestBodySchema,
  parseJson,
  parseQuery,
  projectCreateBody,
  projectListQuery,
  projectUpdateBody,
  uuidParam,
} from "./validation";
import { z } from "zod";
import { moment } from "./lib/time";


export function createApp() {
  const app = new Hono();
  app.use(logger());

  app.use(
    "*",
    cors({
      origin: "*",
      credentials: true,
      allowHeaders: [
        "Content-Type",
        "X-API-Key",
        "X-Environment",
        "X-Timezone",
        "X-Requested-With",
        "Authorization",
      ],
      allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    }),
  );

  app.get("/health", (c) => c.json({ ok: true }));

  const v1 = new Hono();

  v1.post("/projects", async (c) => {
    const parsed = await parseJson(c, projectCreateBody);
    if (parsed instanceof Response) return parsed;

    const id = newId();
    const t = now();
    let key = newApiKey();
    for (let i = 0; i < 5; i++) {
      const exists = await db.select({ id: projects.id }).from(projects).where(eq(projects.apiKey, key)).limit(1);
      if (!exists.length) break;
      key = newApiKey();
    }
    const row = {
      id,
      name: parsed.name,
      description: parsed.description,
      apiKey: key,
      environment: parsed.environment,
      isActive: true,
      createdAt: t,
    };
    await db.insert(projects).values(row);
    return c.json({ data: row }, 201);
  });

  v1.get("/projects", async (c) => {
    const q = parseQuery(c, projectListQuery);
    if (q instanceof Response) return q;
    const where = q.environment ? eq(projects.environment, q.environment) : undefined;
    const rows = await db.select().from(projects).where(where).orderBy(desc(projects.createdAt)).limit(100);
    return c.json({ data: rows });
  });

  v1.get("/projects/:id", async (c) => {
    const idParse = uuidParam.safeParse(c.req.param("id"));
    if (!idParse.success) return c.json({ error: "validation_error", issues: idParse.error.flatten() }, 400);
    const [row] = await db.select().from(projects).where(eq(projects.id, idParse.data)).limit(1);
    if (!row) return c.json({ error: "not_found" }, 404);
    return c.json({ data: row });
  });

  v1.put("/projects/:id", async (c) => {
    const idParse = uuidParam.safeParse(c.req.param("id"));
    if (!idParse.success) return c.json({ error: "validation_error", issues: idParse.error.flatten() }, 400);
    const id = idParse.data;
    const parsed = await parseJson(c, projectUpdateBody);
    if (parsed instanceof Response) return parsed;

    const [existing] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
    if (!existing) return c.json({ error: "not_found" }, 404);
    await db
      .update(projects)
      .set({
        name: parsed.name,
        description: parsed.description,
        environment: parsed.environment,
        isActive: parsed.isActive ?? existing.isActive,
      })
      .where(eq(projects.id, id));
    const [row] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
    return c.json({ data: row });
  });

  v1.delete("/projects/:id", async (c) => {
    const idParse = uuidParam.safeParse(c.req.param("id"));
    if (!idParse.success) return c.json({ error: "validation_error", issues: idParse.error.flatten() }, 400);
    const del = await db.delete(projects).where(eq(projects.id, idParse.data)).returning({ id: projects.id });
    if (!del.length) return c.json({ error: "not_found" }, 404);
    return c.body(null, 204);
  });

  v1.post("/projects/:id/regenerate-key", async (c) => {
    const idParse = uuidParam.safeParse(c.req.param("id"));
    if (!idParse.success) return c.json({ error: "validation_error", issues: idParse.error.flatten() }, 400);
    const id = idParse.data;
    const [existing] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
    if (!existing) return c.json({ error: "not_found" }, 404);
    let key = newApiKey();
    for (let i = 0; i < 8; i++) {
      const clash = await db.select({ id: projects.id }).from(projects).where(eq(projects.apiKey, key)).limit(1);
      if (!clash.length) break;
      key = newApiKey();
    }
    await db.update(projects).set({ apiKey: key }).where(eq(projects.id, id));
    return c.json({ data: { apiKey: key } });
  });

  v1.post("/callers", async (c) => {
    const parsed = await parseJson(c, callerCreateBody);
    if (parsed instanceof Response) return parsed;

    const [dup] = await db
      .select()
      .from(callers)
      .where(and(eq(callers.identifier, parsed.identifier), eq(callers.projectId, parsed.projectId)))
      .limit(1);
    if (dup) return c.json({ error: "duplicate_identifier" }, 409);
    const t = now();
    const row = {
      id: newId(),
      projectId: parsed.projectId,
      name: parsed.name,
      identifier: parsed.identifier,
      email: parsed.email ?? null,
      metadata: parsed.metadata,
      createdAt: t,
    };
    await db.insert(callers).values(row);
    return c.json({ data: row }, 201);
  });

  v1.get("/callers", async (c) => {
    const q = parseQuery(c, callerListQuery);
    if (q instanceof Response) return q;
    let cursor: { at: Date; id: string } | null = null;
    if (q.cursor) {
      cursor = decodeCursor(q.cursor);
      if (!cursor) return c.json({ error: "validation_error", issues: { formErrors: [], fieldErrors: { cursor: ["invalid"] } } }, 400);
    }
    const { rows, nextCursor, total } = await queryCallersPage({
      projectId: q.projectId,
      limit: q.limit,
      cursor,
      withCount: q.withCount,
      search: q.search,
    });
    return c.json({ data: rows, nextCursor, total });
  });

  v1.get("/callers/:id", async (c) => {
    const idParse = uuidParam.safeParse(c.req.param("id"));
    if (!idParse.success) return c.json({ error: "validation_error", issues: idParse.error.flatten() }, 400);
    const [row] = await db.select().from(callers).where(eq(callers.id, idParse.data)).limit(1);
    if (!row) return c.json({ error: "not_found" }, 404);
    return c.json({ data: row });
  });

  v1.put("/callers/:id", async (c) => {
    const idParse = uuidParam.safeParse(c.req.param("id"));
    if (!idParse.success) return c.json({ error: "validation_error", issues: idParse.error.flatten() }, 400);
    const id = idParse.data;
    const parsed = await parseJson(c, callerUpdateBody);
    if (parsed instanceof Response) return parsed;

    const [existing] = await db.select().from(callers).where(eq(callers.id, id)).limit(1);
    if (!existing) return c.json({ error: "not_found" }, 404);
    const [other] = await db
      .select()
      .from(callers)
      .where(and(eq(callers.identifier, parsed.identifier), eq(callers.projectId, existing.projectId)))
      .limit(1);
    if (other && other.id !== id) return c.json({ error: "duplicate_identifier" }, 409);
    await db
      .update(callers)
      .set({
        name: parsed.name,
        identifier: parsed.identifier,
        email: parsed.email ?? null,
        metadata: parsed.metadata,
      })
      .where(eq(callers.id, id));
    const [row] = await db.select().from(callers).where(eq(callers.id, id)).limit(1);
    return c.json({ data: row });
  });

  v1.delete("/callers/:id", async (c) => {
    const idParse = uuidParam.safeParse(c.req.param("id"));
    if (!idParse.success) return c.json({ error: "validation_error", issues: idParse.error.flatten() }, 400);
    const del = await db.delete(callers).where(eq(callers.id, idParse.data)).returning({ id: callers.id });
    if (!del.length) return c.json({ error: "not_found" }, 404);
    return c.body(null, 204);
  });

  const logs = new Hono<{ Variables: { projectId: string; environment: string } }>();

  logs.use("*", async (c, next) => {
    const apiKey = c.req.header("X-API-Key");
    const headerEnv = c.req.header("X-Environment") ?? "dev";
    if (!apiKey) return c.json({ error: "missing_api_key" }, 401);
    const envParsed = environmentSchema.safeParse(headerEnv);
    if (!envParsed.success) return c.json({ error: "invalid_environment" }, 400);
    const [proj] = await db.select().from(projects).where(eq(projects.apiKey, apiKey)).limit(1);
    if (!proj?.isActive || proj.environment !== envParsed.data) return c.json({ error: "unauthorized" }, 401);
    c.set("projectId", proj.id);
    c.set("environment", proj.environment);
    await next();
  });

  logs.post("/", async (c) => {
    const projectId = c.get("projectId");
    const environment = c.get("environment");
    const parsed = await parseJson(c, logIngestBodySchema);
    if (parsed instanceof Response) return parsed;

    try {
      const result = await ingestLogItem({
        projectId,
        environment,
        item: parsed,
        defaults: {
          ipAddress: clientIp(c),
          userAgent: c.req.header("user-agent") ?? "",
        },
      });
      return c.json({ data: result }, 201);
    } catch (e) {
      if (e instanceof Error && e.message === "invalid_caller_id") {
        return c.json({ error: "invalid_caller_id" }, 400);
      }
      throw e;
    }
  });

  logs.post("/batch", async (c) => {
    const projectId = c.get("projectId");
    const environment = c.get("environment");
    const payload = await parseJson(c, logBatchBodySchema);
    if (payload instanceof Response) return payload;

    const data = await ingestLogBatch({
      projectId,
      environment,
      logs: payload.logs,
      createCallers: !!payload.createCallers,
      defaults: {
        ipAddress: clientIp(c),
        userAgent: c.req.header("user-agent") ?? "",
      },
    });

    if (data.failedCount > 0) {
      if (data.successCount === 0) return c.json({ data }, 500);
      return c.json({ data: { ...data, liveMsLeft: tellUploader(projectId) } }, 206);
    }
    return c.json({ data: { ...data, liveMsLeft: tellUploader(projectId) } }, 201);
  });

  logs.get("/live", (c) => c.json({ data: liveState(c.get("projectId")) }));

  logs.post("/live", async (c) => {
    const body = await parseJson(c, liveModeBody);
    if (body instanceof Response) return body;
    return c.json({ data: setLive(c.get("projectId"), body.minutes) });
  });

  logs.get("/", async (c) => {
    const projectId = c.get("projectId");
    const environment = c.get("environment");
    const tz = resolveRequestTimezone(c.req.header("X-Timezone"));
    const q = parseQuery(c, buildLogsListQuerySchema(tz));
    if (q instanceof Response) return q;

    // Strip response-only / UI echo fields; always scope to the authenticated environment.
    const {
      limit,
      offset,
      withCount,
      sort,
      date: _date,
      dateFrom: _dateFrom,
      dateTo: _dateTo,
      environment: _environment,
      ...filterRest
    } = q;
    const filter: LogFilter = { projectId, environment, ...filterRest };
    const sortOpts: LogListSort = sort;

    const { rows, total } = await queryLogsPage(filter, {
      limit,
      offset,
      withCount,
      sort: sortOpts,
    });

    return c.json({ data: rows, total, limit, offset });
  });

  /** Lightweight total for the same filters as GET / — used by the UI in parallel with the page. */
  logs.get("/count", async (c) => {
    const projectId = c.get("projectId");
    const environment = c.get("environment");
    const tz = resolveRequestTimezone(c.req.header("X-Timezone"));
    const q = parseQuery(c, buildLogsListQuerySchema(tz));
    if (q instanceof Response) return q;

    const {
      limit: _limit,
      offset: _offset,
      withCount: _withCount,
      sort: _sort,
      date: _date,
      dateFrom: _dateFrom,
      dateTo: _dateTo,
      environment: _environment,
      ...filterRest
    } = q;
    const filter: LogFilter = { projectId, environment, ...filterRest };
    const total = await countLogs(filter);
    return c.json({ data: { total } });
  });

  logs.get("/stats", async (c) => {
    const projectId = c.get("projectId");
    const environment = c.get("environment");
    const tz = resolveRequestTimezone(c.req.header("X-Timezone"));
    const [totalLogs, statusCodeDistribution, averageResponseTimeMs] = await Promise.all([
      countLogsSinceStartOfDay(projectId, environment, tz),
      fetchStatusCodeDistribution(projectId, environment, tz),
      averageResponseTime(projectId, environment, tz),
    ]);
    return c.json({
      data: {
        totalLogs,
        statusCodeDistribution,
        averageResponseTimeMs,
        environment,
        projectId,
      },
    });
  });

  logs.get("/paths", async (c) => {
    const projectId = c.get("projectId");
    const environment = c.get("environment");
    const tz = resolveRequestTimezone(c.req.header("X-Timezone"));
    const paths = await distinctPaths(projectId, environment, tz);
    return c.json({ data: paths });
  });

  /** Slow-endpoint summary: totals, latency buckets, per-path + pattern breakdown. */
  logs.get("/slow-summary", async (c) => {
    const projectId = c.get("projectId");
    const environment = c.get("environment");
    const tz = resolveRequestTimezone(c.req.header("X-Timezone"));
    const q = parseQuery(c, buildLogsListQuerySchema(tz));
    if (q instanceof Response) return q;

    const {
      limit,
      offset: _offset,
      withCount: _withCount,
      sort: _sort,
      date: _date,
      dateFrom: _dateFrom,
      dateTo: _dateTo,
      environment: _environment,
      minResponseTimeMs,
      excludePathContains: _excludePathContains,
      excludeExactPaths: _excludeExactPaths,
      ...filterRest
    } = q;
    // Hide/skip filters are applied in the UI; summary returns the full endpoint set.
    const filter: LogFilter = { projectId, environment, ...filterRest };
    const data = await querySlowSummary(filter, {
      thresholdMs: minResponseTimeMs ?? 500,
      limit: Math.min(Math.max(limit || 2000, 1), 5000),
    });
    return c.json({ data });
  });

  /** Per-caller traffic summary (requests, slow, errors, latency). */
  logs.get("/caller-summary", async (c) => {
    const projectId = c.get("projectId");
    const environment = c.get("environment");
    const tz = resolveRequestTimezone(c.req.header("X-Timezone"));
    const q = parseQuery(c, buildLogsListQuerySchema(tz));
    if (q instanceof Response) return q;

    const {
      limit,
      offset: _offset,
      withCount: _withCount,
      sort: _sort,
      date: _date,
      dateFrom: _dateFrom,
      dateTo: _dateTo,
      environment: _environment,
      minResponseTimeMs,
      hasCaller: _hasCaller,
      ...filterRest
    } = q;
    const filter: LogFilter = { projectId, environment, ...filterRest };
    const data = await queryCallerSummary(filter, {
      thresholdMs: minResponseTimeMs ?? 1000,
      limit: Math.min(Math.max(limit || 2000, 1), 5000),
    });
    return c.json({ data });
  });

  /** Requests per local hour (X-Timezone) for the filtered range; `slowMs` (default 1000) marks slow. */
  logs.get("/hourly", async (c) => {
    const projectId = c.get("projectId");
    const environment = c.get("environment");
    const tz = resolveRequestTimezone(c.req.header("X-Timezone"));
    const q = parseQuery(c, buildLogsListQuerySchema(tz));
    if (q instanceof Response) return q;
    const { limit: _l, offset: _o, withCount: _w, sort: _s, date: _d, dateFrom: _df, dateTo: _dt, environment: _e, slowMs, ...filterRest } = q;
    const filter: LogFilter = { projectId, environment, ...filterRest };
    const data = await queryHourly(filter, { timeZone: tz, slowMs: slowMs ?? 1000 });
    return c.json({ data });
  });

  /** Endpoints with 4xx / 5xx responses for the filtered range, 5xx-heavy first. */
  logs.get("/error-summary", async (c) => {
    const projectId = c.get("projectId");
    const environment = c.get("environment");
    const tz = resolveRequestTimezone(c.req.header("X-Timezone"));
    const q = parseQuery(c, buildLogsListQuerySchema(tz));
    if (q instanceof Response) return q;
    const { limit, offset: _o, withCount: _w, sort: _s, date: _d, dateFrom: _df, dateTo: _dt, environment: _e, slowMs: _sm, ...filterRest } = q;
    const filter: LogFilter = { projectId, environment, ...filterRest };
    const data = await queryErrorSummary(filter, { limit: c.req.query("limit") ? limit : 50 });
    return c.json({ data });
  });

  logs.get("/analytics", async (c) => {
    const projectId = c.get("projectId");
    const environment = c.get("environment");
    // Daily buckets are written in ANALYTICS_TIMEZONE — keep reads on the same calendar.
    const tz = analyticsTimezone();
    const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
    const analyticsQuery = z
      .object({
        dateFrom: z.string().optional(),
        dateTo: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        days: z.coerce.number().int().min(1).max(90).optional(),
      })
      .superRefine((data, ctx) => {
        for (const key of ["dateFrom", "dateTo", "from", "to"] as const) {
          const v = data[key];
          if (v && !DATE_RE.test(v)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${key} must be YYYY-MM-DD`, path: [key] });
          }
        }
      })
      .transform((q) => {
        const today = moment().tz(tz).format("YYYY-MM-DD");
        const span = q.days ?? 14;
        const defaultFrom = moment().tz(tz).subtract(span - 1, "days").format("YYYY-MM-DD");
        const fromRaw = q.dateFrom ?? q.from ?? defaultFrom;
        const toRaw = q.dateTo ?? q.to ?? today;
        return {
          dateFrom: DATE_RE.test(fromRaw) ? fromRaw : defaultFrom,
          dateTo: DATE_RE.test(toRaw) ? toRaw : today,
        };
      });

    const q = parseQuery(c, analyticsQuery);
    if (q instanceof Response) return q;

    try {
      const data = await queryAnalyticsRange({
        projectId,
        environment,
        dateFrom: q.dateFrom,
        dateTo: q.dateTo,
        timeZone: tz,
      });
      return c.json({ data });
    } catch (e) {
      console.error("[analytics]", e);
      return c.json(
        { error: "analytics_failed", message: e instanceof Error ? e.message : String(e) },
        500,
      );
    }
  });

  logs.get("/:id/details", async (c) => {
    const projectId = c.get("projectId");
    const environment = c.get("environment");
    const idParse = uuidParam.safeParse(c.req.param("id"));
    if (!idParse.success) return c.json({ error: "validation_error", issues: idParse.error.flatten() }, 400);
    const id = idParse.data;
    const [row] = await db
      .select()
      .from(apiLogs)
      .where(and(eq(apiLogs.id, id), eq(apiLogs.projectId, projectId), eq(apiLogs.environment, environment)))
      .limit(1);
    if (!row) return c.json({ error: "not_found" }, 404);

    let caller = null;
    if (row.callerId) {
      const [cRow] = await db.select().from(callers).where(eq(callers.id, row.callerId)).limit(1);
      caller = cRow ?? null;
    }

    const [h] = await db.select().from(apiLogHeaders).where(eq(apiLogHeaders.logId, id)).limit(1);
    const [b] = await db.select().from(apiLogBodies).where(eq(apiLogBodies.logId, id)).limit(1);
    return c.json({
      data: {
        log: caller ? { ...row, caller } : row,
        headers: h ?? null,
        body: b ?? null,
      },
    });
  });

  /** Re-fire the logged request with the same method, URL, headers, and body. */
  logs.post("/:id/replay", async (c) => {
    const projectId = c.get("projectId");
    const environment = c.get("environment");
    const idParse = uuidParam.safeParse(c.req.param("id"));
    if (!idParse.success) return c.json({ error: "validation_error", issues: idParse.error.flatten() }, 400);
    const id = idParse.data;

    const replayBodySchema = z.object({
      /** Required — must match server replay password before the outbound call is made. */
      password: z.string().min(1),
      /** Optional absolute origin override, e.g. `https://staging.api.example.com` */
      baseUrl: z.string().url().optional().nullable(),
    });

    const parsed = await parseJson(c, replayBodySchema);
    if (parsed instanceof Response) return parsed;

    if (parsed.password !== replayPassword()) {
      return c.json({ error: "invalid_password" }, 401);
    }

    const [row] = await db
      .select()
      .from(apiLogs)
      .where(and(eq(apiLogs.id, id), eq(apiLogs.projectId, projectId), eq(apiLogs.environment, environment)))
      .limit(1);
    if (!row) return c.json({ error: "not_found" }, 404);

    const [h] = await db.select().from(apiLogHeaders).where(eq(apiLogHeaders.logId, id)).limit(1);
    const [b] = await db.select().from(apiLogBodies).where(eq(apiLogBodies.logId, id)).limit(1);

    const data = await replayLogRequest({
      log: row,
      headers: h ?? null,
      body: b ?? null,
      baseUrl: parsed.baseUrl,
    });

    return c.json({ data });
  });

  logs.get("/:id", async (c) => {
    const projectId = c.get("projectId");
    const environment = c.get("environment");
    const id = c.req.param("id");
    if (["batch", "stats", "paths", "analytics", "count", "slow-summary", "caller-summary"].includes(id)) return c.notFound();
    const idParse = uuidParam.safeParse(id);
    if (!idParse.success) return c.json({ error: "validation_error", issues: idParse.error.flatten() }, 400);
    const [row] = await db
      .select()
      .from(apiLogs)
      .where(and(eq(apiLogs.id, idParse.data), eq(apiLogs.projectId, projectId), eq(apiLogs.environment, environment)))
      .limit(1);
    if (!row) return c.json({ error: "not_found" }, 404);
    return c.json({ data: row });
  });

  v1.route("/logs", logs);
  app.route("/api/v1", v1);

  return app;
}
