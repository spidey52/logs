// Caller logs: one row per caller for the picked days. How many calls, how many slow (from the picked threshold), the
// errors, how many paths, and the times. A row opens API logs for that caller and those days; ⏱ opens only the slow ones.
// The view is in the URL: ?from ?to ?slow ?method ?q ?sort ?order.
import { useMemo } from 'react';
import { ActionIcon, Alert, Group, Select, Text, Tooltip } from '@mantine/core';
import { IconHourglass } from '@tabler/icons-react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { fetchCallerSummary } from '../api/client';
import { DateFilter } from '../DateFilter';
import { fmtInt, fmtMs, fmtPct } from '../format';
import { useProjectWorkspace } from '../hooks/useProjectWorkspace';
import { logsLink, rangeFromSearch, rangeParams } from '../lib/logsUrl';
import { qk } from '../lib/queryKeys';
import { DEFAULT_SLOW_MIN_MS, LOG_METHOD_OPTIONS } from '../store/uiStore';
import { TableFooter, usePaged } from '../TableFooter';
import type { Caller, CallerSummaryRow } from '../types';
import { Filter, ListTable, MultiPick, NoProject, Refresh, Tile, errText, sortRows, type Col } from '../ui';
import { goHref, setParams, useParams } from '../url';

export const SLOW_OPTIONS = [300, 500, 1000, 2000, 5000, 10000].map((v) => ({ value: String(v), label: `Slow ≥ ${fmtMs(v)}` }));
export const slowFromSearch = (s: Record<string, string>) => {
  const n = Number(s.slow);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : DEFAULT_SLOW_MIN_MS;
};
export const methodsFromSearch = (s: Record<string, string>) => (s.method ?? '').split(',').filter((m) => (LOG_METHOD_OPTIONS as readonly string[]).includes(m));

const asCaller = (r: CallerSummaryRow): Caller => ({ id: r.callerId, projectId: '', name: r.name, identifier: r.identifier, email: null, metadata: {}, createdAt: '' });

export function CallerLogsPage() {
  const { selected } = useProjectWorkspace();
  const s = useParams();
  const { from, to } = rangeFromSearch(s);
  const slow = slowFromSearch(s);
  const methods = methodsFromSearch(s);
  const q = (s.q ?? '').trim().toLowerCase();
  const sort = { key: s.sort || 'total', desc: s.order ? s.order === 'desc' : s.sort !== 'name' };

  const key = `${from}|${to}|${slow}|${methods.join(',')}`;
  const sumQ = useQuery({
    queryKey: selected ? qk.callerSummary(selected.id, key) : ['logs', 'caller-summary', '__none'],
    queryFn: () => fetchCallerSummary(selected!.apiKey, selected!.environment, { dateFrom: from, dateTo: to, minResponseTimeMs: slow, methods: methods.join(',') || undefined }),
    enabled: !!selected,
    placeholderData: keepPreviousData,
  });

  const rows = useMemo(() => {
    const all = sumQ.data?.callers ?? [];
    const shown = q ? all.filter((c) => `${c.name} ${c.identifier}`.toLowerCase().includes(q)) : all;
    return sortRows(shown, sort, (r, k) => (k === 'name' ? r.name.toLowerCase() : (r[k as keyof CallerSummaryRow] as number)));
  }, [sumQ.data, q, sort.key, sort.desc]); // eslint-disable-line react-hooks/exhaustive-deps
  const paged = usePaged(rows, `${key}|${q}|${sort.key}|${sort.desc}`);

  if (!selected) return <NoProject />;
  const d = sumQ.data;
  const range = { dateFrom: from, dateTo: to, methods };
  const open = (r: CallerSummaryRow, extra = {}) => goHref(logsLink({ ...range, callerPicks: [asCaller(r)], ...extra }));
  const onSort = (k: string) => setParams({ sort: k === 'total' ? null : k, order: sort.key === k ? (sort.desc ? 'asc' : 'desc') : null });

  const cols: Col<CallerSummaryRow>[] = [
    {
      key: 'name',
      label: 'Caller',
      sort: 'name',
      cell: (r) => (
        <div style={{ minWidth: 0 }}>
          <Text size="sm" fw={500} truncate>
            {r.name}
          </Text>
          <Text size="xs" c="dimmed" className="mono" truncate>
            {r.identifier}
          </Text>
        </div>
      ),
    },
    { key: 'total', label: 'Calls', num: true, sort: 'total', cell: (r) => fmtInt(r.total) },
    {
      key: 'slow',
      label: `Slow ≥ ${fmtMs(slow)}`,
      num: true,
      sort: 'slow',
      cell: (r) => (
        <Group gap={4} justify="flex-end" wrap="nowrap">
          <span className={r.slow ? 'warn-num' : 'zero'}>{fmtInt(r.slow)}</span>
          {r.slow > 0 && (
            <Tooltip label="Open only the slow calls">
              <ActionIcon size="sm" variant="subtle" color="orange" className="row-act" aria-label="Open only the slow calls" onClick={() => open(r, { minMs: slow })}>
                <IconHourglass size={13} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      ),
    },
    { key: 'slowPct', label: 'Slow %', num: true, sort: 'slowPct', cell: (r) => <span className={r.slowPct ? undefined : 'zero'}>{fmtPct(r.slowPct)}</span> },
    { key: 'error4xx', label: '4xx', num: true, sort: 'error4xx', cell: (r) => <span className={r.error4xx ? 'warn-num' : 'zero'}>{fmtInt(r.error4xx)}</span> },
    { key: 'error5xx', label: '5xx', num: true, sort: 'error5xx', cell: (r) => <span className={r.error5xx ? 'bad-num' : 'zero'}>{fmtInt(r.error5xx)}</span> },
    { key: 'uniquePaths', label: 'Paths', num: true, sort: 'uniquePaths', cell: (r) => fmtInt(r.uniquePaths) },
    { key: 'avgMs', label: 'Avg', num: true, sort: 'avgMs', cell: (r) => fmtMs(r.avgMs) },
    { key: 'p95Ms', label: 'p95', num: true, sort: 'p95Ms', cell: (r) => fmtMs(r.p95Ms) },
    { key: 'maxMs', label: 'Max', num: true, sort: 'maxMs', cell: (r) => fmtMs(r.maxMs) },
  ];

  return (
    <div className="page-fill">
      <Group gap="xs" className="toolbar">
        <div className="toolbar-title">Caller logs</div>
        <div style={{ flex: 1 }} />
        <DateFilter from={from} to={to} onChange={(f, t) => setParams(rangeParams(f, t))} />
        <Filter q={s.q ?? ''} setQ={(v) => setParams({ q: v || null })} placeholder="Find a caller" w={190} />
        <MultiPick label="Methods" allLabel="All methods" options={LOG_METHOD_OPTIONS} value={methods} onChange={(v) => setParams({ method: v.join(',') || null })} />
        <Select size="xs" w={140} data={SLOW_OPTIONS} value={String(slow)} onChange={(v) => setParams({ slow: v === String(DEFAULT_SLOW_MIN_MS) ? null : v })} allowDeselect={false} aria-label="Slow from" />
        <Refresh loading={sumQ.isFetching} at={sumQ.dataUpdatedAt} onClick={() => void sumQ.refetch()} />
      </Group>
      <div className="tiles">
        <Tile label="Callers" value={d ? fmtInt(d.callerCount) : '…'} sub={d ? `${fmtInt(d.totalRequests)} calls with a caller` : ' '} />
        <Tile label={`Slow (≥ ${fmtMs(slow)})`} value={d ? fmtInt(d.slowRequests) : '…'} tone={d?.slowRequests ? 'warn' : undefined} sub={d && d.totalRequests ? `${fmtPct((d.slowRequests / d.totalRequests) * 100)} of calls` : ' '} onClick={() => goHref(logsLink({ ...range, minMs: slow }))} />
        <Tile label="Errors" value={d ? fmtInt(d.error4xx + d.error5xx) : '…'} tone={d?.error5xx ? 'bad' : undefined} sub={d ? `4xx ${fmtInt(d.error4xx)} · 5xx ${fmtInt(d.error5xx)}` : ' '} onClick={() => goHref(logsLink({ ...range, statusClass: 'errors' }))} />
        <Tile label="Response time" value={d ? fmtMs(d.avgMs) : '…'} sub={d ? `average · p95 ${fmtMs(d.p95Ms)}` : ' '} />
      </div>
      {sumQ.error && <Alert color="red">{errText(sumQ.error)}</Alert>}
      <ListTable
        cols={cols}
        rows={paged.rows}
        rowKey={(r) => r.callerId}
        onRow={(r) => open(r)}
        rowLabel={(r) => `Open the logs of ${r.name}`}
        sort={sort}
        onSort={onSort}
        busy={sumQ.isFetching && sumQ.isPlaceholderData}
        empty={sumQ.isLoading ? 'Loading…' : q ? 'No caller matches.' : 'No calls with a caller on these days.'}
        footer={
          <TableFooter paged={paged} noun="callers" of={sumQ.data?.callers.length}>
            <Text size="xs" c="dimmed" className="nowrap">
              calls without a caller are not counted here · a row opens that caller's logs
            </Text>
          </TableFooter>
        }
      />
    </div>
  );
}
