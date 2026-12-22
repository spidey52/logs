// API logs: every logged call of the picked days, newest first, 50 a page from the server. One toolbar line: the
// filters that are on (each removable), the days, a search box, the Filters panel, reload, copy a link. Every filter is
// in the URL (lib/logsUrl.ts), so a view is a link; a row opens the log in the drawer (?log=<id>).
import { useCallback, useMemo, useRef } from 'react';
import { ActionIcon, Alert, CopyButton, Group, Text, Tooltip } from '@mantine/core';
import { IconBan, IconCheck, IconLink } from '@tabler/icons-react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useStore } from '@tanstack/react-store';
import { countLogs, fetchLogPaths, listCallers, listLogs } from '../api/client';
import { MethodBadge, MsBadge, StatusBadge } from '../badges';
import { ActiveFilterChips } from '../components/ActiveFilterChips';
import { LiveButton, useLive } from '../components/LiveButton';
import { LogsFilterButton } from '../components/LogsFilterPanel';
import type { Option } from '../components/TypeaheadAdd';
import { DateFilter } from '../DateFilter';
import { zoneLabel } from '../format';
import { useProjectWorkspace } from '../hooks/useProjectWorkspace';
import { apiParams, filtersFromSearch, searchFromFilters } from '../lib/logsUrl';
import { logsFiltersKey, qk } from '../lib/queryKeys';
import { defaultLogsFilters, normalizeSkipPattern, pathMatchesSkipPattern, setSkipPatterns, suggestSkipPattern, uiStore, type LogsFilters } from '../store/uiStore';
import { PageFooter, useServerPage } from '../TableFooter';
import type { ApiLog, Caller } from '../types';
import { Filter, ListTable, NoProject, Refresh, When, errText, type Col } from '../ui';
import { openDialog, setParams, useParams } from '../url';

const SORTS = ['timestamp', 'caller', 'path', 'status_code', 'method', 'response_time_ms'] as const;
/** times, codes and durations sort biggest first; names A to Z */
const firstDesc = (k: string) => k === 'timestamp' || k === 'status_code' || k === 'response_time_ms';

export function LogsPage() {
  const { selected } = useProjectWorkspace();
  const search = useParams();
  const skip = useStore(uiStore, (s) => s.skipPatterns);
  const filters = useMemo(() => filtersFromSearch(search, skip), [search, skip]);
  const sortKey = (SORTS as readonly string[]).includes(search.sort ?? '') ? search.sort! : 'timestamp';
  const desc = search.order ? search.order === 'desc' : firstDesc(sortKey);

  const setFilters = useCallback(
    (next: LogsFilters, push = false) => {
      if ([...next.excludePathPatterns].sort().join('\n') !== [...uiStore.state.skipPatterns].sort().join('\n')) setSkipPatterns(next.excludePathPatterns);
      setParams(searchFromFilters(next), push);
    },
    [],
  );
  const patch = useCallback((p: Partial<LogsFilters>) => setFilters({ ...filters, ...p }), [filters, setFilters]);
  const onSort = (k: string) => setParams({ sort: k === 'timestamp' ? null : k, order: sortKey === k ? (desc ? 'asc' : 'desc') : null });

  const params = useMemo(() => apiParams(filters), [filters]);
  const fkey = useMemo(() => logsFiltersKey(filters), [filters]);
  const sortStr = `${sortKey}:${desc ? 'desc' : 'asc'}`;
  const sp = useServerPage(`${selected?.id}|${fkey}|${sortStr}`);

  const live = useLive(selected);
  const listQ = useQuery({
    queryKey: selected ? qk.logsPage(selected.id, fkey, sortStr, sp.size, sp.offset) : ['logs', 'page', '__none'],
    queryFn: () => listLogs(selected!.apiKey, selected!.environment, { ...params, limit: sp.size, offset: sp.offset, sort: sortKey, order: desc ? 'desc' : 'asc' }),
    enabled: !!selected,
    placeholderData: keepPreviousData,
    refetchInterval: live.until ? 5_000 : false,
  });
  const countQ = useQuery({
    queryKey: selected ? ['logs', 'count', selected.id, fkey] : ['logs', 'count', '__none'],
    queryFn: () => countLogs(selected!.apiKey, selected!.environment, params),
    enabled: !!selected,
    staleTime: 30_000,
    refetchInterval: live.until ? 5_000 : false,
  });

  const loadCallers = useCallback(
    async (q: string): Promise<(Option & { caller: Caller })[]> => {
      if (!selected) return [];
      const { data } = await listCallers({ projectId: selected.id, limit: 40, search: q.trim() || undefined });
      return data.map((c) => ({ value: c.id, label: c.name, description: c.identifier, caller: c }));
    },
    [selected],
  );
  // the first one or two parts of every path seen today, and what was typed
  const paths = useRef<{ id: string; list: string[] } | null>(null);
  const loadSkipPatterns = useCallback(
    async (q: string): Promise<Option[]> => {
      if (!selected) return [];
      if (paths.current?.id !== selected.id) paths.current = { id: selected.id, list: await fetchLogPaths(selected.apiKey, selected.environment) };
      const set = new Set<string>();
      for (const p of paths.current.list) {
        const parts = p.split('/').filter(Boolean);
        if (parts.length >= 1) set.add(`/${parts[0]}`);
        if (parts.length >= 2) set.add(`/${parts[0]}/${parts[1]}`);
      }
      const t = q.trim().toLowerCase();
      const opts: Option[] = [...set]
        .sort()
        .filter((p) => !t || p.toLowerCase().includes(t))
        .slice(0, 60)
        .map((p) => ({ value: p, label: p, description: `skips *${p}*` }));
      const typed = normalizeSkipPattern(q);
      if (typed && !opts.some((o) => o.value === typed)) opts.unshift({ value: typed, label: typed, description: `skips *${typed}*` });
      return opts;
    },
    [selected],
  );

  if (!selected) return <NoProject />;

  const rows = listQ.data?.data ?? [];
  const cols: Col<ApiLog>[] = [
    { key: 'n', label: '#', num: true, w: 48, cell: (r) => <span className="zero">{sp.offset + rows.indexOf(r) + 1}</span> },
    { key: 'caller', label: 'Caller', sort: 'caller', cell: (r) => (r.caller ? <Text size="sm" fw={500} span title={r.caller.identifier}>{r.caller.name}</Text> : <span className="zero">—</span>) },
    {
      key: 'path',
      label: 'Path',
      sort: 'path',
      className: 'path-cell',
      cell: (r) => {
        const pattern = suggestSkipPattern(r.path);
        const skipped = filters.excludePathPatterns.some((p) => pathMatchesSkipPattern(r.path, p));
        return (
          <Group gap={4} wrap="nowrap">
            <span className="mono path" title={r.path}>
              {r.path}
            </span>
            {!skipped && pattern && (
              <Tooltip label={`Skip *${pattern}* (kept in this browser)`}>
                <ActionIcon size="sm" variant="subtle" color="gray" className="row-act" aria-label={`Skip *${pattern}*`} onClick={() => patch({ excludePathPatterns: [...filters.excludePathPatterns, pattern] })}>
                  <IconBan size={13} />
                </ActionIcon>
              </Tooltip>
            )}
          </Group>
        );
      },
    },
    { key: 'status', label: 'Status', sort: 'status_code', w: 80, cell: (r) => <StatusBadge code={r.statusCode} /> },
    { key: 'method', label: 'Method', sort: 'method', w: 90, cell: (r) => <MethodBadge method={r.method} /> },
    { key: 'ms', label: 'Duration', sort: 'response_time_ms', w: 100, cell: (r) => <MsBadge ms={r.responseTimeMs} /> },
    { key: 'at', label: `Time (${zoneLabel()})`, sort: 'timestamp', w: 150, cell: (r) => <When t={r.timestamp} /> },
  ];

  const reload = () => void Promise.all([listQ.refetch(), countQ.refetch()]);
  const error = errText(listQ.error);

  return (
    <div className="page-fill">
      <Group gap="xs" className="toolbar">
        <div className="toolbar-title">API logs</div>
        <div style={{ flex: '1 1 160px', minWidth: 0, overflow: 'hidden' }}>
          <ActiveFilterChips filters={filters} onPatch={patch} onClearAll={() => setFilters(defaultLogsFilters(filters.excludePathPatterns))} />
        </div>
        <DateFilter from={filters.dateFrom} to={filters.dateTo} onChange={(dateFrom, dateTo) => patch({ dateFrom, dateTo })} />
        <Filter q={filters.search} setQ={(v) => patch({ search: v })} placeholder="Search path, IP, agent…" w={210} />
        <LogsFilterButton value={filters} onApply={(f) => setFilters(f)} loadCallers={loadCallers} loadSkipPatterns={loadSkipPatterns} />
        <LiveButton project={selected} live={live} />
        <Refresh loading={listQ.isFetching} at={listQ.dataUpdatedAt} onClick={reload} />
        <CopyButton value={window.location.href} timeout={1500}>
          {({ copied, copy }) => (
            <Tooltip label={copied ? 'Link copied' : 'Copy a link to this view'}>
              <ActionIcon variant="default" color={copied ? 'teal' : undefined} onClick={copy} aria-label="Copy a link to this view">
                {copied ? <IconCheck size={16} /> : <IconLink size={16} />}
              </ActionIcon>
            </Tooltip>
          )}
        </CopyButton>
      </Group>
      {error && <Alert color="red">{error}</Alert>}
      <ListTable
        cols={cols}
        rows={rows}
        rowKey={(r) => r.id}
        onRow={(r) => openDialog({ log: r.id })}
        rowLabel={(r) => `Open ${r.method} ${r.path}`}
        sort={{ key: sortKey, desc }}
        onSort={onSort}
        busy={listQ.isFetching && listQ.isPlaceholderData}
        dense
        empty={listQ.isLoading ? 'Loading…' : 'No logs for these filters.'}
        footer={
          <PageFooter sp={sp} total={countQ.data ?? null} shown={rows.length} noun="logs">
            <Text size="xs" c="dimmed" className="nowrap">
              a row opens the log · the ⊘ by a path skips paths like it
            </Text>
          </PageFooter>
        }
      />
    </div>
  );
}
