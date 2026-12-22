import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { apiLogBodies, apiLogHeaders, apiLogs, callers } from "../db/schema";
import { newId } from "../lib/ids";
import { partitionLogHeaders } from "../lib/logHeaders";
import { now } from "../lib/time";
import type { LogBatchItem } from "../validation";

/** Single or batch item shape accepted by ingest helpers. */
export type IngestableLog = Omit<LogBatchItem, "callerIdentifier" | "callerName"> & {
  callerIdentifier?: string;
  callerName?: string;
};

export async function insertLogExtras(
  logId: string,
  b: {
    requestHeaders?: Record<string, unknown>;
    responseHeaders?: Record<string, unknown>;
    requestBody?: unknown;
    responseBody?: unknown;
  },
): Promise<void> {
  const p = partitionLogHeaders(b.requestHeaders, b.responseHeaders);
  if (p.hasAny) {
    await db.insert(apiLogHeaders).values({
      id: newId(),
      logId,
      ...p.columns,
      requestHeadersExtra: p.requestHeadersExtra,
      responseHeadersExtra: p.responseHeadersExtra,
      createdAt: now(),
    });
  }
  if (b.requestBody != null) {
    await db.insert(apiLogBodies).values({
      id: newId(),
      logId,
      requestBody: b.requestBody,
      responseBody: b.responseBody ?? null,
      createdAt: now(),
    });
  } else if (b.responseBody != null) {
    await db.insert(apiLogBodies).values({
      id: newId(),
      logId,
      requestBody: null,
      responseBody: b.responseBody,
      createdAt: now(),
    });
  }
}

export async function assertCaller(projectId: string, callerId: string | null): Promise<string | null> {
  if (!callerId) return null;
  const [row] = await db
    .select({ id: callers.id })
    .from(callers)
    .where(and(eq(callers.id, callerId), eq(callers.projectId, projectId)))
    .limit(1);
  return row?.id ?? null;
}

export type IngestLogResult = { id: string; timestamp: Date };

/**
 * Insert one normalized log row (+ optional caller upsert, headers/body).
 * Used by HTTP `POST /logs` (single).
 */
export async function ingestLogItem(opts: {
  projectId: string;
  environment: string;
  item: IngestableLog;
  createCallers?: boolean;
  defaults?: { ipAddress?: string; userAgent?: string };
}): Promise<IngestLogResult> {
  const batch = await ingestLogBatch({
    projectId: opts.projectId,
    environment: opts.environment,
    logs: [opts.item],
    createCallers: opts.createCallers,
    defaults: opts.defaults,
  });
  if (batch.failedCount > 0 || !batch.ids?.length) {
    throw new Error(batch.errors?.[0] ?? "ingest_failed");
  }
  return { id: batch.ids[0]!, timestamp: batch.timestamp };
}

export type BatchIngestResult = {
  successCount: number;
  failedCount: number;
  total: number;
  errors?: string[];
  ids?: string[];
  timestamp: Date;
};

type CallerResolve = { id: string | null; error?: string };

/**
 * Resolve caller ids for a batch with minimal queries (lookup + optional bulk insert).
 */
async function resolveCallersForBatch(
  projectId: string,
  items: IngestableLog[],
  createCallers: boolean,
): Promise<CallerResolve[]> {
  const out: CallerResolve[] = items.map(() => ({ id: null }));

  const uuidNeeded = new Set<string>();
  const identNeeded = new Set<string>();
  const identName = new Map<string, string>();

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (createCallers && item.callerIdentifier) {
      identNeeded.add(item.callerIdentifier);
      if (item.callerName) identName.set(item.callerIdentifier, item.callerName);
    } else if (item.callerId) {
      uuidNeeded.add(item.callerId);
    }
  }

  const byUuid = new Map<string, string>();
  if (uuidNeeded.size) {
    const rows = await db
      .select({ id: callers.id })
      .from(callers)
      .where(and(eq(callers.projectId, projectId), inArray(callers.id, [...uuidNeeded])));
    for (const r of rows) byUuid.set(r.id, r.id);
  }

  const byIdent = new Map<string, string>();
  if (identNeeded.size) {
    const rows = await db
      .select({ id: callers.id, identifier: callers.identifier })
      .from(callers)
      .where(and(eq(callers.projectId, projectId), inArray(callers.identifier, [...identNeeded])));
    for (const r of rows) byIdent.set(r.identifier, r.id);

    if (createCallers) {
      const toCreate: (typeof callers.$inferInsert)[] = [];
      const t = now();
      for (const ident of identNeeded) {
        if (byIdent.has(ident)) continue;
        const name = identName.get(ident);
        if (!name) continue;
        const id = newId();
        toCreate.push({
          id,
          projectId,
          name,
          identifier: ident,
          email: null,
          metadata: {},
          createdAt: t,
        });
        byIdent.set(ident, id);
      }
      if (toCreate.length) {
        try {
          await db.insert(callers).values(toCreate);
        } catch {
          // Race: another worker created some — re-load.
          const rows = await db
            .select({ id: callers.id, identifier: callers.identifier })
            .from(callers)
            .where(and(eq(callers.projectId, projectId), inArray(callers.identifier, [...identNeeded])));
          byIdent.clear();
          for (const r of rows) byIdent.set(r.identifier, r.id);
        }
      }
    }
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (createCallers && item.callerIdentifier) {
      out[i] = { id: byIdent.get(item.callerIdentifier) ?? null };
    } else if (item.callerId) {
      const id = byUuid.get(item.callerId) ?? null;
      out[i] = id ? { id } : { id: null, error: "invalid_caller_id" };
    } else {
      out[i] = { id: null };
    }
  }

  return out;
}

/**
 * Bulk-insert many logs in one (or few) DB round-trips.
 * Shared by HTTP `/logs/batch` and the Redis→DB worker.
 */
export async function ingestLogBatch(opts: {
  projectId: string;
  environment: string;
  logs: IngestableLog[];
  createCallers?: boolean;
  defaults?: { ipAddress?: string; userAgent?: string };
}): Promise<BatchIngestResult> {
  const { projectId, environment, defaults } = opts;
  const createCallers = !!opts.createCallers;
  const ts = now();
  const total = opts.logs.length;
  if (!total) {
    return { successCount: 0, failedCount: 0, total: 0, timestamp: ts, ids: [] };
  }

  const resolved = await resolveCallersForBatch(projectId, opts.logs, createCallers);

  const errors: string[] = [];
  const logRows: (typeof apiLogs.$inferInsert)[] = [];
  const headerRows: (typeof apiLogHeaders.$inferInsert)[] = [];
  const bodyRows: (typeof apiLogBodies.$inferInsert)[] = [];
  const ids: string[] = [];

  for (let i = 0; i < opts.logs.length; i++) {
    const item = opts.logs[i]!;
    const caller = resolved[i]!;
    if (caller.error) {
      errors.push(caller.error);
      continue;
    }

    const {
      callerIdentifier: _ci,
      callerName: _cn,
      requestHeaders,
      responseHeaders,
      requestBody,
      responseBody,
      callerId: _rawCaller,
      ipAddress,
      userAgent,
      timestamp: happenedAt,
      ...logFields
    } = item;

    const logId = newId();
    ids.push(logId);
    logRows.push({
      id: logId,
      projectId,
      environment,
      ...logFields,
      ipAddress: ipAddress ?? defaults?.ipAddress ?? "",
      userAgent: userAgent ?? defaults?.userAgent ?? "",
      callerId: caller.id,
      // a sender's clock may run ahead: never store a time later than the arrival
      timestamp: happenedAt && happenedAt < ts ? happenedAt : ts,
    });

    const p = partitionLogHeaders(requestHeaders, responseHeaders);
    if (p.hasAny) {
      headerRows.push({
        id: newId(),
        logId,
        ...p.columns,
        requestHeadersExtra: p.requestHeadersExtra,
        responseHeadersExtra: p.responseHeadersExtra,
        createdAt: ts,
      });
    }
    if (requestBody != null || responseBody != null) {
      bodyRows.push({
        id: newId(),
        logId,
        requestBody: requestBody ?? null,
        responseBody: responseBody ?? null,
        createdAt: ts,
      });
    }
  }

  if (logRows.length) {
    await db.insert(apiLogs).values(logRows);
    if (headerRows.length) await db.insert(apiLogHeaders).values(headerRows);
    if (bodyRows.length) await db.insert(apiLogBodies).values(bodyRows);
  }

  const successCount = logRows.length;
  const failedCount = total - successCount;
  return {
    successCount,
    failedCount,
    total,
    timestamp: ts,
    ids,
    ...(errors.length ? { errors } : {}),
  };
}
