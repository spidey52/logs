// Formatting. Every time on the page is in this browser's time zone, the same zone the API is told about
// (X-Timezone) so "today" and the hourly buckets match what is shown.
import dayjs from 'dayjs';

let LABEL = 'UTC';
let WHEN: Intl.DateTimeFormat;
let WHEN_MS: Intl.DateTimeFormat;
let FULL: Intl.DateTimeFormat;

export const browserZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

function setZone(tz: string) {
  WHEN = new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  WHEN_MS = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3, hour12: false });
  FULL = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  // a short name where the browser knows one (IST, CET, UTC), else the offset (GMT+5:30)
  const part = (loc: string) => new Intl.DateTimeFormat(loc, { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value;
  LABEL = [part('en-IN'), part('en-GB'), part('en-US')].find((x) => x && !/^GMT[+-]/.test(x)) || part('en-GB') || tz;
}
setZone(browserZone());

/** IST, UTC, GMT+2 … for column headings: "Time (IST)" */
export const zoneLabel = () => LABEL;

type T = string | number | Date | null | undefined;
const ms = (t: T) => (t == null ? NaN : t instanceof Date ? t.getTime() : typeof t === 'number' ? t : Date.parse(t));

/** "16 Dec, 14:05:09" */
export const fmtWhen = (t: T) => (Number.isFinite(ms(t)) ? WHEN.format(ms(t)) : '—');
/** "Tue, 16 Dec 2026 · 14:05:09.123" */
export const fmtFull = (t: T) => (Number.isFinite(ms(t)) ? `${FULL.format(ms(t))} · ${WHEN_MS.format(ms(t))}` : '—');

/** "12 s ago", "3 min ago", "2 h 5 min ago", "4 days ago" */
export function fmtAgo(t: T) {
  const m = ms(t);
  if (!Number.isFinite(m)) return '—';
  const s = Math.round((Date.now() - m) / 1000);
  const a = Math.abs(s);
  const txt =
    a < 60 ? `${a} s` : a < 3600 ? `${Math.floor(a / 60)} min` : a < 86400 ? `${Math.floor(a / 3600)} h ${Math.floor((a % 3600) / 60)} min` : `${Math.floor(a / 86400)} day${a < 172800 ? '' : 's'}`;
  return s < 0 ? `in ${txt}` : `${txt} ago`;
}

export const fmtInt = (n: number | null | undefined) => (n == null ? '–' : Math.round(n).toLocaleString('en-IN'));
/** the short form used on bars: 1.2k / 34k / 1.2M */
export const fmtShort = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n)));
/** 830 → "830 ms", 1500 → "1.5 s" */
export const fmtMs = (v: number | null | undefined) => (v == null ? '–' : v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} s` : `${Math.round(v)} ms`);
export const fmtPct = (n: number, digits = 1) => `${n.toFixed(digits)}%`;

/** a day as YYYY-MM-DD in this browser's zone */
export const dayStr = (d: dayjs.ConfigType = undefined) => dayjs(d).format('YYYY-MM-DD');
export const today = () => dayStr();

/** "Today", "Yesterday", "16 Dec", "10 – 16 Dec", "28 Nov – 3 Dec" */
export function rangeLabel(from: string, to: string) {
  const t = today();
  const y = dayStr(dayjs().subtract(1, 'day'));
  const one = (d: string) => (d === t ? 'Today' : d === y ? 'Yesterday' : dayjs(d).format(dayjs(d).year() === dayjs().year() ? 'D MMM' : 'D MMM YYYY'));
  if (from === to) return one(from);
  const a = dayjs(from);
  const b = dayjs(to);
  if (to === t) {
    const n = b.diff(a, 'day') + 1;
    return `Last ${n} days`;
  }
  if (a.month() === b.month() && a.year() === b.year()) return `${a.format('D')} – ${b.format('D MMM')}`;
  return `${a.format('D MMM')} – ${b.format('D MMM')}`;
}
