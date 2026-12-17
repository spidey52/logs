/** Shared env knobs for retention / analytics calendar / Redis ingest. */

export function analyticsTimezone(): string {
  return process.env.ANALYTICS_TIMEZONE?.trim() || "UTC";
}

export function logRetentionDays(): number {
  const n = Number(process.env.LOG_RETENTION_DAYS ?? 14);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 14;
}

/**
 * Password required to replay a logged request (`POST /logs/:id/replay`).
 * Override with `REPLAY_PASSWORD` in the environment if needed.
 */
export function replayPassword(): string {
  return process.env.REPLAY_PASSWORD?.trim() || "api-logs-replay";
}
