/**
 * Core: {@link ApiLogExporter} + optional {@link ApiLogCollector} + types.
 * Peer dependencies: **axios**, **ioredis**.
 *
 * Framework middleware (install that framework separately):
 * - `import { apiLogsHonoMiddleware } from "@spidey52/api-logs-sdk/hono"` → peer **hono**
 * - `import { apiLogsExpressMiddleware } from "@spidey52/api-logs-sdk/express"` → peer **express**
 *
 * Set `autoFlush: false` on the exporter when the api-logs server Redis→DB worker owns ingest.
 */
export type { ApiLogBatchItem, ApiLogEnvironment } from "./types.js";
export {
  ApiLogExporter,
  ApiLogCollector,
  buildQueueKey,
  REDIS_KEY_PREFIX,
  type ApiLogExporterOptions,
  type ApiLogCollectorOptions,
} from "./exporter.js";
