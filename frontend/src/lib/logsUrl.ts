// The API logs filters <-> the URL's query, so a filtered view is a link (shared, Back, the overview's tiles and
// lists). Skip patterns are a saved preference of this browser and are not put in the URL.
import dayjs from 'dayjs';
import { today } from '../format';
import type { Caller } from '../types';
import { DEFAULT_LOG_SEARCH_FIELDS, LOG_SEARCH_FIELD_OPTIONS, STATUS_CLASS_RANGES, defaultLogsFilters, type LogSearchField, type LogStatusClass, type LogsFilters } from '../store/uiStore';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const SEARCH_FIELDS = new Set<string>(LOG_SEARCH_FIELD_OPTIONS.map((o) => o.value));

/** The query keys the filters own. */
export const LOGS_URL_KEYS = ['from', 'to', 'method', 'status', 'class', 'min', 'max', 'path', 'exact', 'trace', 'tfrom', 'tto', 'q', 'in', 'caller'] as const;

const csv = (v: string | undefined | null) =>
  (v ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

function nonNegInt(v: string | undefined | null): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/** A caller as `id~name~identifier`; several are joined with `,` (both are dropped from the text). */
const tidy = (s: string) => s.replace(/[~,]/g, ' ').trim();
export const encodeCaller = (c: Pick<Caller, 'id' | 'name' | 'identifier'>) => [c.id, tidy(c.name), tidy(c.identifier)].join('~');

function decodeCaller(raw: string): Caller | null {
  const [id, name, identifier] = raw.split('~');
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  return { id, projectId: '', name: (name ?? '').trim() || id.slice(0, 8), identifier: (identifier ?? '').trim(), email: null, metadata: {}, createdAt: '' };
}

/** A date range from `from` / `to` (today when missing; swapped when the wrong way round). */
export function rangeFromSearch(s: Record<string, string | undefined>): { from: string; to: string } {
  const t = today();
  const from = s.from && DATE_RE.test(s.from) ? s.from : t;
  const to = s.to && DATE_RE.test(s.to) ? s.to : from;
  return dayjs(from).isAfter(dayjs(to)) ? { from: to, to: from } : { from, to };
}

/** The `from` / `to` params of a range: nothing for today, `to` only when it is not one day. */
export const rangeParams = (from: string, to: string) => ({ from: from === today() && to === from ? null : from, to: to !== from ? to : null });

export function filtersFromSearch(s: Record<string, string | undefined>, excludePathPatterns: string[]): LogsFilters {
  const base = defaultLogsFilters(excludePathPatterns);
  const { from, to } = rangeFromSearch(s);
  const cls = s.class;
  const searchFields = csv(s.in).filter((f): f is LogSearchField => SEARCH_FIELDS.has(f));
  return {
    ...base,
    dateFrom: from,
    dateTo: to,
    methods: csv(s.method).map((m) => m.toUpperCase()),
    statusCodes: csv(s.status)
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 100 && n <= 599),
    statusClass: cls && cls in STATUS_CLASS_RANGES ? (cls as LogStatusClass) : null,
    minMs: nonNegInt(s.min),
    maxMs: nonNegInt(s.max),
    pathContains: s.path ?? '',
    exactPath: s.exact ?? '',
    traceId: s.trace ?? '',
    timeFrom: s.tfrom && TIME_RE.test(s.tfrom) ? s.tfrom : '',
    timeTo: s.tto && TIME_RE.test(s.tto) ? s.tto : '',
    search: s.q ?? '',
    searchFields: searchFields.length ? searchFields : [...DEFAULT_LOG_SEARCH_FIELDS],
    callerPicks: csv(s.caller)
      .map(decodeCaller)
      .filter((c): c is Caller => c != null),
  };
}

/** The query params of these filters (null = not set). */
export function searchFromFilters(f: Partial<LogsFilters>): Record<string, string | null> {
  const out: Record<string, string | null> = Object.fromEntries(LOGS_URL_KEYS.map((k) => [k, null]));
  const from = f.dateFrom ?? today();
  Object.assign(out, rangeParams(from, f.dateTo ?? from));
  if (f.timeFrom) out.tfrom = f.timeFrom;
  if (f.timeTo) out.tto = f.timeTo;
  if (f.methods?.length) out.method = [...f.methods].sort().join(',');
  if (f.statusCodes?.length) out.status = [...f.statusCodes].sort((x, y) => x - y).join(',');
  if (f.statusClass) out.class = f.statusClass;
  if (f.minMs != null) out.min = String(f.minMs);
  if (f.maxMs != null) out.max = String(f.maxMs);
  if (f.pathContains?.trim()) out.path = f.pathContains.trim();
  if (f.exactPath) out.exact = f.exactPath;
  if (f.traceId) out.trace = f.traceId;
  if (f.search?.trim()) {
    out.q = f.search.trim();
    const fields = f.searchFields ?? [];
    const isDefault = fields.length === DEFAULT_LOG_SEARCH_FIELDS.length && DEFAULT_LOG_SEARCH_FIELDS.every((x) => fields.includes(x));
    if (fields.length && !isDefault) out.in = [...fields].sort().join(',');
  }
  if (f.callerPicks?.length) out.caller = f.callerPicks.map(encodeCaller).join(',');
  return out;
}

/** A link to API logs with these filters (everything else at its default). */
export function logsLink(f: Partial<LogsFilters>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(searchFromFilters(f))) if (v) p.set(k, v);
  const qs = p.toString();
  return qs ? `/logs?${qs}` : '/logs';
}

/** The API's query params for these filters (the logs list, count, hourly, …). */
export function apiParams(f: LogsFilters): Record<string, string | number | undefined> {
  return {
    dateFrom: f.dateFrom,
    dateTo: f.dateTo,
    methods: f.methods.length ? f.methods.join(',') : undefined,
    search: f.search.trim() || undefined,
    searchFields: f.search.trim() && f.searchFields.length ? f.searchFields.join(',') : undefined,
    statusCodes: f.statusCodes.length ? [...f.statusCodes].sort((a, b) => a - b).join(',') : undefined,
    callerIds: f.callerPicks.length ? f.callerPicks.map((c) => c.id).join(',') : undefined,
    excludePathContains: f.excludePathPatterns.length ? [...f.excludePathPatterns].sort().join(',') : undefined,
    // the API ignores statusCode when statusCodes is set; the page keeps them apart anyway
    statusCode: !f.statusCodes.length && f.statusClass ? STATUS_CLASS_RANGES[f.statusClass] : undefined,
    minResponseTimeMs: f.minMs ?? undefined,
    maxResponseTimeMs: f.maxMs ?? undefined,
    path: f.pathContains.trim() || undefined,
    exactPath: f.exactPath || undefined,
    traceId: f.traceId || undefined,
    timeFrom: f.timeFrom || undefined,
    timeTo: f.timeTo || undefined,
  };
}
