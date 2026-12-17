/** Short labels for duration and time-of-day filters. */

export function formatMs(ms: number): string {
  if (ms >= 1000) {
    const s = ms / 1000;
    return `${Number.isInteger(s) ? s : s.toFixed(1)}s`;
  }
  return `${ms}ms`;
}

export function durationLabel(min: number | null, max: number | null): string {
  if (min != null && max != null) return `${formatMs(min)}–${formatMs(max)}`;
  if (min != null) return `≥ ${formatMs(min)}`;
  if (max != null) return `≤ ${formatMs(max)}`;
  return "";
}

export function timeWindowLabel(from: string, to: string): string {
  if (from && to) return `${from}–${to}`;
  if (from) return `from ${from}`;
  if (to) return `until ${to}`;
  return "";
}
