/**
 * Core: {@link ApiLogExporter} + optional {@link ApiLogCollector} + types.
 * Peer dependencies: **axios**, **ioredis**.
 *
 * Framework middleware (install that framework separately):
 * - `import { apiLogsHonoMiddleware } from "@spidey52/api-logs-sdk/hono"` → peer **hono**
 * - `import { apiLogsExpressMiddleware } from "@spidey52/api-logs-sdk/express"` → peer **express**
 *
 * Set `autoFlush: false` on the exporter to only queue, and run an {@link ApiLogCollector} in one worker process.
 */
export type { ApiLogBatchItem, ApiLogEnvironment } from "./types.js";
export {
  ApiLogExporter,
  ApiLogCollector,
  buildQueueKey,
  REDIS_KEY_PREFIX,
  type ApiLogExporterOptions,
  type ApiLogCollectorOptions,
  type ApiLogCollectorStatus,
} from "./exporter.js";
