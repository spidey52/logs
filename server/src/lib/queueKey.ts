import { createHash } from "node:crypto";

/** Must match `@spidey52/api-logs-sdk` `REDIS_KEY_PREFIX`. */
export const REDIS_KEY_PREFIX = "api-logs:";

/**
 * Redis list name relative to {@link REDIS_KEY_PREFIX}.
 * Full key: `api-logs:batch:{environment}:{sha256(apiKey)[0..16]}`
 */
export function buildQueueKey(apiKey: string, environment: string): string {
  const hash = createHash("sha256").update(apiKey).digest("hex").slice(0, 16);
  return `batch:${environment}:${hash}`;
}

export function fullQueueKey(apiKey: string, environment: string): string {
  return `${REDIS_KEY_PREFIX}${buildQueueKey(apiKey, environment)}`;
}
