// What this browser remembers (TanStack Store, kept in localStorage): the picked project, the skip patterns and the
// endpoints hidden on Slow requests. Every filter of a page lives in the URL instead (see url.ts, lib/logsUrl.ts).
import { createStore } from '@tanstack/store';
import { today } from '../format';
import type { Caller } from '../types';

export const PROJECT_ID_STORAGE_KEY = 'api-logs:selected-project-id';
export const EXCLUDE_PATH_PATTERNS_STORAGE_KEY = 'api-logs:exclude-path-patterns';
export const HIDDEN_ENDPOINTS_STORAGE_KEY = 'api-logs:hidden-endpoints';
/** older keys, read once and dropped */
const LEGACY_KEYS = ['api-logs:exclude-path-prefixes', 'api-logs:exclude-paths'];

/** Strip optional surrounding `*` — matching is always contains (`*pattern*`). */
export function normalizeSkipPattern(raw: string): string {
  return raw.trim().replace(/^\*+/, '').replace(/\*+$/, '').trim();
}

function readList(key: string, alsoFrom: string[] = []): string[] {
  try {
    const raw = [key, ...alsoFrom].map((k) => localStorage.getItem(k)).find((v) => v != null);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((p): p is string => typeof p === 'string').map((p) => p.trim()).filter(Boolean))];
  } catch {
    return [];
  }
}

/** `internal` / `*internal*` matches any path containing that text (case-insensitive). */
export function pathMatchesSkipPattern(path: string, pattern: string): boolean {
  const p = normalizeSkipPattern(pattern);
  return !!p && path.toLowerCase().includes(p.toLowerCase());
}

/** The first path segment, so one click skips a family (`/internal/cron/x` → `/internal`). */
export function suggestSkipPattern(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts.length ? `/${parts[0]}` : normalizeSkipPattern(path);
}

export type LogSearchField = 'path' | 'ip' | 'userAgent' | 'error' | 'host' | 'service' | 'requestId' | 'traceId';
export const DEFAULT_LOG_SEARCH_FIELDS: LogSearchField[] = ['path', 'ip', 'userAgent'];
export const LOG_SEARCH_FIELD_OPTIONS: { value: LogSearchField; label: string }[] = [
  { value: 'path', label: 'Path' },
  { value: 'ip', label: 'IP address' },
  { value: 'userAgent', label: 'User agent' },
  { value: 'error', label: 'Error' },
  { value: 'host', label: 'Host' },
  { value: 'service', label: 'Service' },
  { value: 'requestId', label: 'Request ID' },
  { value: 'traceId', label: 'Trace ID' },
];

export const LOG_METHOD_OPTIONS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;

export type LogStatusClass = '2xx' | '3xx' | '4xx' | '5xx' | 'errors';
export const STATUS_CLASS_RANGES: Record<LogStatusClass, string> = { '2xx': '200-299', '3xx': '300-399', '4xx': '400-499', '5xx': '500-599', errors: '400-599' };

/** "Slow" unless a page says otherwise. */
export const DEFAULT_SLOW_MIN_MS = 1000;

export type LogsFilters = {
  /** YYYY-MM-DD, both inclusive */
  dateFrom: string;
  dateTo: string;
  methods: string[];
  search: string;
  searchFields: LogSearchField[];
  statusCodes: number[];
  /** picked callers; the API gets their ids (`callerIds`) */
  callerPicks: Caller[];
  /** paths containing any of these are left out (saved in this browser, not in the URL) */
  excludePathPatterns: string[];
  /** a class of codes (`statusCode=500-599`); the API ignores it when `statusCodes` is set */
  statusClass: LogStatusClass | null;
  /** duration bounds in ms, both inclusive (null = none) */
  minMs: number | null;
  maxMs: number | null;
  pathContains: string;
  exactPath: string;
  traceId: string;
  /** time of day `HH:mm`: from it on the first day, until it on the last day */
  timeFrom: string;
  timeTo: string;
};

export function defaultLogsFilters(excludePathPatterns: string[] = []): LogsFilters {
  const day = today();
  return {
    dateFrom: day,
    dateTo: day,
    methods: [],
    search: '',
    searchFields: [...DEFAULT_LOG_SEARCH_FIELDS],
    statusCodes: [],
    callerPicks: [],
    excludePathPatterns,
    statusClass: null,
    minMs: null,
    maxMs: null,
    pathContains: '',
    exactPath: '',
    traceId: '',
    timeFrom: '',
    timeTo: '',
  };
}

export type UiState = { selectedProjectId: string | null; skipPatterns: string[]; hiddenEndpoints: string[] };

export function readPersistedProjectId(): string | null {
  try {
    return localStorage.getItem(PROJECT_ID_STORAGE_KEY);
  } catch {
    return null;
  }
}

export const uiStore = createStore<UiState>({
  selectedProjectId: readPersistedProjectId(),
  skipPatterns: readList(EXCLUDE_PATH_PATTERNS_STORAGE_KEY, LEGACY_KEYS).map(normalizeSkipPattern).filter(Boolean),
  hiddenEndpoints: readList(HIDDEN_ENDPOINTS_STORAGE_KEY),
});

uiStore.subscribe(() => {
  const { selectedProjectId, skipPatterns, hiddenEndpoints } = uiStore.state;
  try {
    if (selectedProjectId) localStorage.setItem(PROJECT_ID_STORAGE_KEY, selectedProjectId);
    else localStorage.removeItem(PROJECT_ID_STORAGE_KEY);
    localStorage.setItem(EXCLUDE_PATH_PATTERNS_STORAGE_KEY, JSON.stringify(skipPatterns));
    localStorage.setItem(HIDDEN_ENDPOINTS_STORAGE_KEY, JSON.stringify(hiddenEndpoints));
    for (const k of LEGACY_KEYS) localStorage.removeItem(k);
  } catch {
    /* private mode */
  }
});

export const setSelectedProjectId = (id: string | null) => uiStore.setState((s) => ({ ...s, selectedProjectId: id }));
export const setSkipPatterns = (list: string[]) => uiStore.setState((s) => ({ ...s, skipPatterns: [...new Set(list.map(normalizeSkipPattern).filter(Boolean))] }));
export const setHiddenEndpoints = (list: string[]) => uiStore.setState((s) => ({ ...s, hiddenEndpoints: [...new Set(list)] }));
