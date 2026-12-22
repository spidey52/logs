/**
 * Live mode: for a few minutes a project's uploader (the SDK's ApiLogCollector) sends its rows every few seconds
 * instead of once a minute, so the log UI can be used for debugging. The uploader learns it from the reply to its
 * next upload, so it costs no extra requests.
 * Kept in memory on purpose: this server is one process, and a restart just means back to the normal interval.
 */
export const MAX_LIVE_MINUTES = 30;

export type LiveState = {
  /** 0 = off */
  msLeft: number;
  /** the uploader has been told */
  started: boolean;
};

const live = new Map<string, { until: number; started: boolean }>();

export function liveState(projectId: string, nowMs = Date.now()): LiveState {
  const l = live.get(projectId);
  if (l && l.until > nowMs) return { msLeft: l.until - nowMs, started: l.started };
  live.delete(projectId);
  return { msLeft: 0, started: false };
}

/** 0 turns it off. */
export function setLive(projectId: string, minutes: number, nowMs = Date.now()): LiveState {
  if (minutes > 0) {
    const { started } = liveState(projectId, nowMs);
    live.set(projectId, { until: nowMs + Math.min(minutes, MAX_LIVE_MINUTES) * 60_000, started });
  } else {
    live.delete(projectId);
  }
  return liveState(projectId, nowMs);
}

/** For the reply to an upload: the time left, noting that the uploader now knows. */
export function tellUploader(projectId: string, nowMs = Date.now()): number {
  const { msLeft } = liveState(projectId, nowMs);
  const l = live.get(projectId);
  if (l) l.started = true;
  return msLeft;
}
