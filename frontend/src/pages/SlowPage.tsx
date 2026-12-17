// Slow requests: what took at least the picked time on the picked days. Three views: by endpoint (a row opens its
// slow calls in a drawer, ?endpoint=), by pattern (the first part of the path), and every slow call, slowest first.
// Paths can be skipped (shared with API logs) or single endpoints hidden; both are kept in this browser.
// The view is in the URL: ?view ?from ?to ?slow ?method ?q ?sort ?order ?endpoint.
import { useMemo } from 'react';
import { ActionIcon, Button, Drawer, Group, Indicator, Popover, SegmentedControl, Select, Stack, Text, Tooltip } from '@mantine/core';
import { IconEyeOff, IconFilterOff } from '@tabler/icons-react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useStore } from '@tanstack/react-store';
import { countLogs, fetchSlowSummary, listLogs } from '../api/client';
import { MethodBadge, MsBadge, StatusBadge } from '../badges';
import { DateFilter } from '../DateFilter';
import { fmtInt, fmtMs, fmtPct, zoneLabel } from '../format';
import { useProjectWorkspace } from '../hooks/useProjectWorkspace';
import { logsLink, rangeFromSearch, rangeParams } from '../lib/logsUrl';
import { qk } from '../lib/queryKeys';
import { DEFAULT_SLOW_MIN_MS, LOG_METHOD_OPTIONS, pathMatchesSkipPattern, setHiddenEndpoints, setSkipPatterns, uiStore } from '../store/uiStore';
import { PageFooter, TableFooter, usePaged, useServerPage } from '../TableFooter';
import type { ApiLog, SlowBuckets, SlowEndpointRow, SlowPatternRow, SlowSummary } from '../types';
import { Filter, ListTable, MultiPick, NoProject, Refresh, Tile, When, errText, sortRows, type Col } from '../ui';
import { closeDialog, goHref, openDialog, setParams, useParams } from '../url';
import { SLOW_OPTIONS, methodsFromSearch, slowFromSearch } from './CallerLogsPage';

const VIEWS = [
  { value: 'endpoints', label: 'Endpoints' },
  { value: 'patterns', label: 'Patterns' },
  { value: 'requests', label: 'Requests' },
];
const BUCKETS: { key: keyof SlowBuckets; from: number; label: string; color: string }[] = [
  { key: 'b500', from: 500, label: '0.5–1 s', color: 'var(--mantine-color-yellow-6)' },
  { key: 'b1000', from: 1000, label: '1–2 s', color: 'var(--mantine-color-orange-5)' },
  { key: 'b2000', from: 2000, label: '2–5 s', color: 'var(--mantine-color-orange-8)' },
  { key: 'b5000', from: 5000, label: '≥ 5 s', color: 'var(--mantine-color-red-7)' },
];
/** the server counts every bucket from 0.5 s; only those at or above the threshold are slow calls */
const bucketsFor = (slow: number) => BUCKETS.filter((_, i) => (BUCKETS[i + 1]?.from ?? Infinity) > slow);

const emptyBuckets = (): SlowBuckets => ({ b500: 0, b1000: 0, b2000: 0, b5000: 0 });
const pathPattern = (path: string) => {
  const parts = path.split('/').filter(Boolean);
  return parts.length ? `/${parts[0]}/*` : '/*';
};
const visible = (path: string, skip: string[], hidden: string[]) => !hidden.includes(path) && !skip.some((p) => pathMatchesSkipPattern(path, p));
function addBuckets(into: SlowBuckets, b: SlowBuckets) {
  into.b500 += b.b500;
  into.b1000 += b.b1000;
  into.b2000 += b.b2000;
  into.b5000 += b.b5000;
}
function buildPatterns(endpoints: SlowEndpointRow[]): SlowPatternRow[] {
  const map = new Map<string, { total: number; slow: number; endpoints: number; buckets: SlowBuckets }>();
  for (const e of endpoints) {
    const pattern = e.pattern || pathPattern(e.path);
    const cur = map.get(pattern) ?? { total: 0, slow: 0, endpoints: 0, buckets: emptyBuckets() };
    cur.total += e.total;
    cur.slow += e.slow;
    cur.endpoints += 1;
    addBuckets(cur.buckets, e.buckets);
    map.set(pattern, cur);
  }
  return [...map.entries()].map(([pattern, v]) => ({ pattern, ...v, slowPct: v.total ? Math.round((v.slow / v.total) * 1000) / 10 : 0 }));
}
/** the summary without the skipped paths and the hidden endpoints (the server sends them all) */
function withoutHidden(d: SlowSummary, skip: string[], hidden: string[]): SlowSummary {
  const endpoints = d.endpoints.filter((e) => visible(e.path, skip, hidden));
  const out = d.endpoints.filter((e) => !visible(e.path, skip, hidden));
  const buckets = emptyBuckets();
  for (const e of endpoints) addBuckets(buckets, e.buckets);
  return {
    ...d,
    endpoints,
    patterns: buildPatterns(endpoints),
    buckets,
    slowRequests: Math.max(0, d.slowRequests - out.reduce((s, e) => s + e.slow, 0)),
    totalRequests: Math.max(0, d.totalRequests - out.reduce((s, e) => s + e.total, 0)),
    slowEndpoints: endpoints.length,
    totalEndpoints: Math.max(0, d.totalEndpoints - out.length),
  };
}

function BucketBar({ b, slow }: { b: SlowBuckets; slow: number }) {
  const shown = bucketsFor(slow);
  const total = shown.reduce((n, x) => n + b[x.key], 0);
  if (!total) return <span className="zero">—</span>;
  return (
    <div className="share" style={{ minWidth: 90 }}>
      {shown.filter((x) => b[x.key]).map((x) => (
        <span key={x.key} style={{ width: `${(b[x.key] / total) * 100}%`, background: x.color }} title={`${x.label}: ${fmtInt(b[x.key])}`} />
      ))}
    </div>
  );
}

/** What this page leaves out: skipped paths (shared with API logs) and hidden endpoints. */
function HiddenButton({ skip, hidden }: { skip: string[]; hidden: string[] }) {
  const n = skip.length + hidden.length;
  return (
    <Popover position="bottom-end" shadow="md" width={360}>
      <Popover.Target>
        <Indicator label={n} size={16} disabled={!n} offset={4} color="gray">
          <Button size="xs" variant="default" leftSection={<IconEyeOff size={14} />}>
            Hidden
          </Button>
        </Indicator>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="sm">
          <div>
            <div className="sec-title">Skipped paths (API logs too)</div>
            {!skip.length && (
              <Text size="xs" c="dimmed">
                None. Add them in API logs › Filters.
              </Text>
            )}
            <Group gap={4}>
              {skip.map((p) => (
                <Button key={p} size="compact-xs" variant="light" rightSection="×" classNames={{ label: 'mono' }} onClick={() => setSkipPatterns(skip.filter((x) => x !== p))} title="Stop skipping">
                  *{p}*
                </Button>
              ))}
            </Group>
          </div>
          <div>
            <div className="sec-title">Hidden endpoints (this page only)</div>
            {!hidden.length && (
              <Text size="xs" c="dimmed">
                None. The eye by an endpoint hides it.
              </Text>
            )}
            <Group gap={4}>
              {hidden.map((p) => (
                <Button key={p} size="compact-xs" variant="light" color="gray" rightSection="×" classNames={{ label: 'mono' }} maw="100%" onClick={() => setHiddenEndpoints(hidden.filter((x) => x !== p))} title="Show again">
                  {p}
                </Button>
              ))}
            </Group>
          </div>
          {n > 0 && (
            <Button
              size="xs"
              variant="subtle"
              leftSection={<IconFilterOff size={14} />}
              onClick={() => {
                setSkipPatterns([]);
                setHiddenEndpoints([]);
              }}
            >
              Show everything
            </Button>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

export function SlowPage() {
  const { selected } = useProjectWorkspace();
  const s = useParams();
  const view = VIEWS.some((v) => v.value === s.view) ? s.view : 'endpoints';
  const { from, to } = rangeFromSearch(s);
  const slow = slowFromSearch(s);
  const methods = methodsFromSearch(s);
  const q = (s.q ?? '').trim().toLowerCase();
  const skip = useStore(uiStore, (x) => x.skipPatterns);
  const hidden = useStore(uiStore, (x) => x.hiddenEndpoints);
  const sortKey = s.sort || 'slow';
  const sort = { key: sortKey, desc: s.order ? s.order === 'desc' : sortKey !== 'path' && sortKey !== 'pattern' };
  const onSort = (k: string) => setParams({ sort: k === 'slow' ? null : k, order: sortKey === k ? (sort.desc ? 'asc' : 'desc') : null });

  const key = `${from}|${to}|${slow}|${methods.join(',')}`;
  const sumQ = useQuery({
    queryKey: selected ? qk.slowSummary(selected.id, key) : ['logs', 'slow-summary', '__none'],
    queryFn: () => fetchSlowSummary(selected!.apiKey, selected!.environment, { dateFrom: from, dateTo: to, minResponseTimeMs: slow, methods: methods.join(',') || undefined }),
    enabled: !!selected,
    placeholderData: keepPreviousData,
  });
  const d = useMemo(() => (sumQ.data ? withoutHidden(sumQ.data, skip, hidden) : null), [sumQ.data, skip, hidden]);
  const match = (t: string) => !q || t.toLowerCase().includes(q);

  const endpoints = useMemo(
    () => sortRows((d?.endpoints ?? []).filter((e) => e.slow > 0 && match(e.path)), sort, (r, k) => (k === 'path' ? r.path : (r[k as keyof SlowEndpointRow] as number))),
    [d, q, sortKey, sort.desc], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const patterns = useMemo(
    () => sortRows((d?.patterns ?? []).filter((p) => match(p.pattern)), sort, (r, k) => (k === 'pattern' ? r.pattern : (r[k as keyof SlowPatternRow] as number))),
    [d, q, sortKey, sort.desc], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const pagedE = usePaged(endpoints, `${key}|${q}|${sortKey}|${sort.desc}|${skip}|${hidden}`);
  const pagedP = usePaged(patterns, `${key}|${q}|${sortKey}|${sort.desc}|${skip}`);

  // every slow call, from the server, slowest first
  const listParams = {
    dateFrom: from,
    dateTo: to,
    methods: methods.join(',') || undefined,
    minResponseTimeMs: slow,
    excludePathContains: skip.length ? [...skip].sort().join(',') : undefined,
    excludeExactPaths: hidden.length ? [...hidden].sort().join(',') : undefined,
    path: q || undefined,
  };
  const listKey = JSON.stringify(listParams);
  const sp = useServerPage(`${selected?.id}|${listKey}`);
  const listQ = useQuery({
    queryKey: selected ? ['logs', 'slow-list', selected.id, listKey, sp.size, sp.offset] : ['logs', 'slow-list', '__none'],
    queryFn: () => listLogs(selected!.apiKey, selected!.environment, { ...listParams, limit: sp.size, offset: sp.offset, sort: 'response_time_ms', order: 'desc' }),
    enabled: !!selected && view === 'requests',
    placeholderData: keepPreviousData,
  });
  const countQ = useQuery({
    queryKey: selected ? ['logs', 'slow-count', selected.id, listKey] : ['logs', 'slow-count', '__none'],
    queryFn: () => countLogs(selected!.apiKey, selected!.environment, listParams),
    enabled: !!selected && view === 'requests',
    staleTime: 30_000,
  });

  if (!selected) return <NoProject />;
  const range = { dateFrom: from, dateTo: to, methods };
  const hide = (path: string) => setHiddenEndpoints([...hidden, path]);

  const endpointCols: Col<SlowEndpointRow>[] = [
    {
      key: 'path',
      label: 'Endpoint',
      sort: 'path',
      className: 'path-cell',
      cell: (r) => (
        <Group gap={4} wrap="nowrap">
          <span className="mono path" title={r.path}>
            {r.path}
          </span>
          <Tooltip label="Hide this endpoint here">
            <ActionIcon size="sm" variant="subtle" color="gray" className="row-act" aria-label={`Hide ${r.path}`} onClick={() => hide(r.path)}>
              <IconEyeOff size={13} />
            </ActionIcon>
          </Tooltip>
        </Group>
      ),
    },
    { key: 'slow', label: 'Slow', num: true, sort: 'slow', cell: (r) => <span className="warn-num">{fmtInt(r.slow)}</span> },
    { key: 'total', label: 'Calls', num: true, sort: 'total', cell: (r) => fmtInt(r.total) },
    { key: 'slowPct', label: 'Slow %', num: true, sort: 'slowPct', cell: (r) => fmtPct(r.slowPct) },
    { key: 'avgMs', label: 'Avg', num: true, sort: 'avgMs', cell: (r) => fmtMs(r.avgMs) },
    { key: 'p95Ms', label: 'p95', num: true, sort: 'p95Ms', cell: (r) => fmtMs(r.p95Ms) },
    { key: 'maxMs', label: 'Max', num: true, sort: 'maxMs', cell: (r) => <MsBadge ms={r.maxMs} /> },
    { key: 'b', label: 'Slow by time', w: 130, cell: (r) => <BucketBar b={r.buckets} slow={slow} /> },
  ];
  const patternCols: Col<SlowPatternRow>[] = [
    { key: 'pattern', label: 'Pattern', sort: 'pattern', cell: (r) => <span className="mono">{r.pattern}</span> },
    { key: 'endpoints', label: 'Endpoints', num: true, sort: 'endpoints', cell: (r) => fmtInt(r.endpoints) },
    { key: 'slow', label: 'Slow', num: true, sort: 'slow', cell: (r) => <span className={r.slow ? 'warn-num' : 'zero'}>{fmtInt(r.slow)}</span> },
    { key: 'total', label: 'Calls', num: true, sort: 'total', cell: (r) => fmtInt(r.total) },
    { key: 'slowPct', label: 'Slow %', num: true, sort: 'slowPct', cell: (r) => fmtPct(r.slowPct) },
    { key: 'b', label: 'Slow by time', w: 160, cell: (r) => <BucketBar b={r.buckets} slow={slow} /> },
  ];
  const requestCols: Col<ApiLog>[] = [
    { key: 'path', label: 'Path', className: 'path-cell', cell: (r) => <span className="mono path" title={r.path}>{r.path}</span> },
    { key: 'caller', label: 'Caller', cell: (r) => (r.caller ? r.caller.name : <span className="zero">—</span>) },
    { key: 'method', label: 'Method', w: 90, cell: (r) => <MethodBadge method={r.method} /> },
    { key: 'status', label: 'Status', w: 80, cell: (r) => <StatusBadge code={r.statusCode} /> },
    { key: 'ms', label: 'Duration', w: 100, cell: (r) => <MsBadge ms={r.responseTimeMs} /> },
    { key: 'at', label: `Time (${zoneLabel()})`, w: 150, cell: (r) => <When t={r.timestamp} /> },
  ];

  const b = d?.buckets ?? emptyBuckets();
  const loading = sumQ.isLoading ? 'Loading…' : null;

  return (
    <div className="page-fill">
      <Group gap="xs" className="toolbar">
        <div className="toolbar-title">Slow requests</div>
        <SegmentedControl size="xs" data={VIEWS} value={view} onChange={(v) => setParams({ view: v === 'endpoints' ? null : v, sort: null, order: null })} />
        <div style={{ flex: 1 }} />
        <DateFilter from={from} to={to} onChange={(f, t) => setParams(rangeParams(f, t))} />
        <Filter q={s.q ?? ''} setQ={(v) => setParams({ q: v || null })} placeholder="Path contains" w={170} />
        <MultiPick label="Methods" allLabel="All methods" options={LOG_METHOD_OPTIONS} value={methods} onChange={(v) => setParams({ method: v.join(',') || null })} />
        <Select size="xs" w={140} data={SLOW_OPTIONS} value={String(slow)} onChange={(v) => setParams({ slow: v === String(DEFAULT_SLOW_MIN_MS) ? null : v })} allowDeselect={false} aria-label="Slow from" />
        <HiddenButton skip={skip} hidden={hidden} />
        <Refresh loading={sumQ.isFetching || listQ.isFetching} at={sumQ.dataUpdatedAt} onClick={() => void Promise.all([sumQ.refetch(), view === 'requests' && listQ.refetch(), view === 'requests' && countQ.refetch()])} />
      </Group>
      <div className="tiles">
        <Tile label={`Slow calls (≥ ${fmtMs(slow)})`} value={d ? fmtInt(d.slowRequests) : '…'} tone={d?.slowRequests ? 'warn' : undefined} sub={d ? `${d.totalRequests ? fmtPct((d.slowRequests / d.totalRequests) * 100) : '0%'} of ${fmtInt(d.totalRequests)} calls` : ' '} onClick={() => goHref(logsLink({ ...range, minMs: slow }))} />
        <Tile label="Slow endpoints" value={d ? fmtInt(d.slowEndpoints) : '…'} sub={d ? `of ${fmtInt(d.totalEndpoints)} endpoints called` : ' '} onClick={() => setParams({ view: null })} />
        <Tile label="Patterns" value={d ? fmtInt(d.patterns.length) : '…'} sub="first part of the path" onClick={() => setParams({ view: 'patterns' })} />
        <Tile
          label="How slow"
          value={d ? <BucketBar b={b} slow={slow} /> : '…'}
          sub={
            <span className="legend" style={{ whiteSpace: 'normal', flexWrap: 'wrap', rowGap: 2 }}>
              {bucketsFor(slow).map((x) => (
                <span key={x.key}>
                  <i style={{ background: x.color }} />
                  {x.label} {fmtInt(b[x.key])}
                </span>
              ))}
            </span>
          }
        />
      </div>
      {sumQ.error && <Text c="red" size="sm">{errText(sumQ.error)}</Text>}
      {view === 'endpoints' && (
        <ListTable
          cols={endpointCols}
          rows={pagedE.rows}
          rowKey={(r) => r.path}
          onRow={(r) => openDialog({ endpoint: r.path })}
          rowLabel={(r) => `Open the slow calls of ${r.path}`}
          sort={sort}
          onSort={onSort}
          busy={sumQ.isFetching && sumQ.isPlaceholderData}
          dense
          empty={loading ?? 'Nothing slow on these days.'}
          footer={
            <TableFooter paged={pagedE} noun="endpoints">
              <Text size="xs" c="dimmed" className="nowrap">
                a row opens its slow calls · the eye hides an endpoint here
              </Text>
            </TableFooter>
          }
        />
      )}
      {view === 'patterns' && (
        <ListTable
          cols={patternCols}
          rows={pagedP.rows}
          rowKey={(r) => r.pattern}
          onRow={(r) => setParams({ view: null, q: r.pattern.replace(/\*$/, '') }, true)}
          rowLabel={(r) => `Show the endpoints of ${r.pattern}`}
          sort={sort}
          onSort={onSort}
          busy={sumQ.isFetching && sumQ.isPlaceholderData}
          dense
          empty={loading ?? 'Nothing slow on these days.'}
          footer={
            <TableFooter paged={pagedP} noun="patterns">
              <Text size="xs" c="dimmed" className="nowrap">
                a row shows its endpoints
              </Text>
            </TableFooter>
          }
        />
      )}
      {view === 'requests' && (
        <ListTable
          cols={requestCols}
          rows={listQ.data?.data ?? []}
          rowKey={(r) => r.id}
          onRow={(r) => openDialog({ log: r.id })}
          rowLabel={(r) => `Open ${r.method} ${r.path}`}
          busy={listQ.isFetching && listQ.isPlaceholderData}
          dense
          empty={listQ.isLoading ? 'Loading…' : 'Nothing slow on these days.'}
          footer={<PageFooter sp={sp} total={countQ.data ?? null} shown={listQ.data?.data.length ?? 0} noun="slow calls" />}
        />
      )}
      {s.endpoint && <EndpointDrawer path={s.endpoint} params={{ dateFrom: from, dateTo: to, methods: methods.join(',') || undefined, minResponseTimeMs: slow }} row={d?.endpoints.find((e) => e.path === s.endpoint)} range={range} slow={slow} />}
    </div>
  );
}

/** The slow calls of one endpoint, slowest first; a row opens the log over it. */
function EndpointDrawer({ path, params, row, range, slow }: { path: string; params: Record<string, string | number | undefined>; row?: SlowEndpointRow; range: { dateFrom: string; dateTo: string; methods: string[] }; slow: number }) {
  const { selected } = useProjectWorkspace();
  const p = { ...params, exactPath: path };
  const k = JSON.stringify(p);
  const sp = useServerPage(k);
  const listQ = useQuery({
    queryKey: ['logs', 'slow-endpoint', selected!.id, k, sp.size, sp.offset],
    queryFn: () => listLogs(selected!.apiKey, selected!.environment, { ...p, limit: sp.size, offset: sp.offset, sort: 'response_time_ms', order: 'desc' }),
    placeholderData: keepPreviousData,
  });
  const countQ = useQuery({ queryKey: ['logs', 'slow-endpoint-count', selected!.id, k], queryFn: () => countLogs(selected!.apiKey, selected!.environment, p), staleTime: 30_000 });
  const cols: Col<ApiLog>[] = [
    { key: 'ms', label: 'Duration', w: 100, cell: (r) => <MsBadge ms={r.responseTimeMs} /> },
    { key: 'method', label: 'Method', w: 80, cell: (r) => <MethodBadge method={r.method} /> },
    { key: 'status', label: 'Status', w: 70, cell: (r) => <StatusBadge code={r.statusCode} /> },
    { key: 'caller', label: 'Caller', cell: (r) => (r.caller ? r.caller.name : <span className="zero">—</span>) },
    { key: 'at', label: `Time (${zoneLabel()})`, w: 150, cell: (r) => <When t={r.timestamp} /> },
  ];
  return (
    <Drawer
      opened
      onClose={() => closeDialog({ endpoint: null })}
      position="right"
      size="xl"
      title={
        <Text fw={650} className="mono" fz={14} truncate title={path}>
          {path}
        </Text>
      }
      styles={{ title: { minWidth: 0, flex: 1 }, body: { height: 'calc(100% - 60px)', display: 'flex', flexDirection: 'column', gap: 10 } }}
    >
      <Group gap="xs" justify="space-between">
        <Text size="xs" c="dimmed">
          {row ? `${fmtInt(row.slow)} slow of ${fmtInt(row.total)} calls · avg ${fmtMs(row.avgMs)} · p95 ${fmtMs(row.p95Ms)} · max ${fmtMs(row.maxMs)}` : `Calls of ${fmtMs(slow)} or more`}
        </Text>
        <Button size="compact-xs" variant="light" onClick={() => goHref(logsLink({ ...range, exactPath: path, minMs: slow }))}>
          Open in API logs
        </Button>
      </Group>
      <ListTable
        cols={cols}
        rows={listQ.data?.data ?? []}
        rowKey={(r) => r.id}
        onRow={(r) => openDialog({ log: r.id })}
        rowLabel={(r) => `Open the call of ${fmtMs(r.responseTimeMs)}`}
        busy={listQ.isFetching && listQ.isPlaceholderData}
        dense
        empty={listQ.isLoading ? 'Loading…' : 'No slow calls.'}
        footer={<PageFooter sp={sp} total={countQ.data ?? null} shown={listQ.data?.data.length ?? 0} noun="calls" />}
      />
    </Drawer>
  );
}
