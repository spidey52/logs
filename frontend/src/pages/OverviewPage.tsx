// The overview of the picked project. Today (the default): four tiles against yesterday by this time, requests and slow
// requests per hour (yesterday faint behind), and the slowest endpoints, the failing endpoints and the busiest callers.
// 7 / 14 / 30 days: tiles, requests, latency and errors per day, the outcome mix, top paths and top callers.
// Everything opens the logs behind it. The view is in the URL (?view=).
import { useMemo } from 'react';
import { Badge, Group, Loader, SegmentedControl, Text, UnstyledButton } from '@mantine/core';
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { fetchCallerSummary, fetchErrorSummary, fetchHourly, fetchLogsAnalytics, fetchSlowSummary } from '../api/client';
import { dayStr, fmtInt, fmtMs, fmtPct, fmtShort, today, zoneLabel } from '../format';
import { useProjectWorkspace } from '../hooks/useProjectWorkspace';
import { logsLink } from '../lib/logsUrl';
import { qk } from '../lib/queryKeys';
import { DEFAULT_SLOW_MIN_MS, type LogsFilters } from '../store/uiStore';
import type { Caller, HourlyBucket, Project } from '../types';
import { Bars, Card, ErrorLine, NoProject, Refresh, Spacer, Tile, errText } from '../ui';
import { goHref, useParam } from '../url';

const SLOW = DEFAULT_SLOW_MIN_MS;
const EVERY = 60_000;
const LIST = 12;
const VIEWS = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: '7 days' },
  { value: '14d', label: '14 days' },
  { value: '30d', label: '30 days' },
];

const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;
const open = (f: Partial<LogsFilters>) => goHref(logsLink(f));
const asCaller = (id: string, name: string, identifier = ''): Caller => ({ id, projectId: '', name, identifier, email: null, metadata: {}, createdAt: '' });

function vsYesterday(now: number, before: number) {
  if (before <= 0) return null;
  const pct = ((now - before) / before) * 100;
  return `${pct > 0 ? '+' : ''}${pct.toFixed(0)}% vs yesterday by now`;
}

/** a list inside a card */
function Rows({ loading, error, empty, children }: { loading: boolean; error: string; empty: boolean; children: React.ReactNode }) {
  if (loading)
    return (
      <Group justify="center" py="md">
        <Loader size="sm" />
      </Group>
    );
  if (error) return <ErrorLine error={error} />;
  if (empty)
    return (
      <Text size="sm" c="dimmed" py="sm">
        Nothing yet.
      </Text>
    );
  return <div className="card-scroll">{children}</div>;
}

function Row({ main, sub, mono, onClick, title }: { main: React.ReactNode; sub: React.ReactNode; mono?: boolean; onClick: () => void; title?: string }) {
  return (
    <UnstyledButton className="list-row" onClick={onClick} title={title}>
      <div className={`l-main${mono ? ' mono' : ''}`}>{main}</div>
      <div className="l-sub">{sub}</div>
    </UnstyledButton>
  );
}

function Today({ p }: { p: Project }) {
  const t = today();
  const y = dayStr(dayjs().subtract(1, 'day'));
  const now = dayjs();
  const nowHour = now.hour();
  const auth = [p.apiKey, p.environment] as const;
  const todayQ = useQuery({ queryKey: qk.hourly(p.id, `${t}|${SLOW}`), queryFn: () => fetchHourly(...auth, { dateFrom: t, slowMs: SLOW }), refetchInterval: EVERY });
  const yQ = useQuery({ queryKey: qk.hourly(p.id, `${y}|${SLOW}`), queryFn: () => fetchHourly(...auth, { dateFrom: y, slowMs: SLOW }), staleTime: 10 * 60_000 });
  const slowQ = useQuery({ queryKey: qk.slowSummary(p.id, `dash|${t}|${SLOW}`), queryFn: () => fetchSlowSummary(...auth, { dateFrom: t, minResponseTimeMs: SLOW }), refetchInterval: EVERY });
  const errQ = useQuery({ queryKey: qk.errorSummary(p.id, `dash|${t}`), queryFn: () => fetchErrorSummary(...auth, { dateFrom: t, limit: LIST }), refetchInterval: EVERY });
  const callersQ = useQuery({ queryKey: qk.callerSummary(p.id, `dash|${t}|${SLOW}`), queryFn: () => fetchCallerSummary(...auth, { dateFrom: t, minResponseTimeMs: SLOW }), refetchInterval: EVERY });

  const slots = useMemo(() => {
    const byHour = (rows: HourlyBucket[] | undefined) => new Map((rows ?? []).map((r) => [Number(r.hour.slice(11, 13)), r]));
    const a = byHour(todayQ.data);
    const b = byHour(yQ.data);
    return Array.from({ length: 24 }, (_, h) => ({ h, t: a.get(h) ?? null, y: b.get(h) ?? null }));
  }, [todayQ.data, yQ.data]);

  // today so far, and yesterday up to the same minute
  const sum = (pick: (b: HourlyBucket) => number, which: 't' | 'y', byNow: boolean) => {
    let n = 0;
    for (const s of slots) {
      const b = s[which];
      if (!b) continue;
      if (!byNow || s.h < nowHour) n += pick(b);
      else if (s.h === nowHour) n += pick(b) * (now.minute() / 60);
    }
    return n;
  };
  const total = sum((b) => b.total, 't', false);
  const avg = total ? sum((b) => b.avgMs * b.total, 't', false) / total : 0;
  const worst = slots.reduce<HourlyBucket | null>((w, s) => (s.t && (!w || s.t.p95Ms > w.p95Ms) ? s.t : w), null);
  const slow = sum((b) => b.slow, 't', false);
  const e5 = sum((b) => b.error5xx, 't', false);
  const e4 = sum((b) => b.error4xx, 't', false);
  const loading = todayQ.isLoading;
  const day = { dateFrom: t, dateTo: t };
  const hour = (h: number, extra: Partial<LogsFilters> = {}) => open({ ...day, timeFrom: hh(h), timeTo: h === 23 ? '' : hh(h + 1), ...extra });

  const slowEndpoints = [...(slowQ.data?.endpoints ?? [])].sort((a, b) => b.slow - a.slow).slice(0, LIST);
  const busy = [...(callersQ.data?.callers ?? [])].sort((a, b) => b.total - a.total).slice(0, LIST);

  return (
    <>
      <div className="tiles">
        <Tile label="Requests today" value={loading ? '…' : fmtInt(total)} sub={vsYesterday(total, sum((b) => b.total, 'y', true)) ?? ' '} onClick={() => open(day)} />
        <Tile label="Average response today" value={loading ? '…' : fmtMs(avg)} sub={worst ? `worst hour ${worst.hour.slice(11)} · p95 ${fmtMs(worst.p95Ms)}` : ' '} onClick={() => open({ ...day, minMs: 500 })} title="Open the calls of 500 ms or more" />
        <Tile
          label={`Slow today (≥ ${fmtMs(SLOW)})`}
          value={loading ? '…' : fmtInt(slow)}
          tone={slow ? 'warn' : undefined}
          sub={`${total ? fmtPct((slow / total) * 100) : '0%'} of calls${vsYesterday(slow, sum((b) => b.slow, 'y', true)) ? ` · ${vsYesterday(slow, sum((b) => b.slow, 'y', true))}` : ''}`}
          onClick={() => open({ ...day, minMs: SLOW })}
        />
        <Tile label="Server errors today (5xx)" value={loading ? '…' : fmtInt(e5)} tone={e5 ? 'bad' : undefined} sub={`4xx ${fmtInt(e4)} · yesterday by now ${fmtInt(sum((b) => b.error5xx, 'y', true))}`} onClick={() => open({ ...day, statusClass: '5xx' })} />
      </div>
      {todayQ.error && <ErrorLine error={errText(todayQ.error)} onRetry={() => void todayQ.refetch()} />}
      <div className="ov-grid">
        <Card className="span-3" title={`Requests per hour (${zoneLabel()})`} right={<span className="legend"><span><i style={{ background: 'var(--al-bar)' }} />today</span><span><i style={{ background: 'var(--al-ghost)' }} />yesterday</span></span>}>
          <Bars
            color="var(--al-bar)"
            every={3}
            items={slots.map((s) => ({
              key: String(s.h),
              label: String(s.h).padStart(2, '0'),
              value: s.t?.total ?? 0,
              ghost: s.y?.total ?? 0,
              now: s.h === nowHour,
              tip: `${hh(s.h)} · today ${fmtInt(s.t?.total ?? 0)} · yesterday ${fmtInt(s.y?.total ?? 0)}${s.t ? ` · avg ${fmtMs(s.t.avgMs)} · 5xx ${s.t.error5xx}` : ''}`,
              onClick: s.h <= nowHour ? () => hour(s.h) : undefined,
            }))}
          />
        </Card>
        <Card className="span-3" title={`Slow requests (≥ ${fmtMs(SLOW)}) per hour`} right={<span className="legend"><span><i style={{ background: 'var(--al-warn)' }} />today</span><span><i style={{ background: 'var(--al-ghost)' }} />yesterday</span></span>}>
          <Bars
            color="var(--al-warn)"
            every={3}
            items={slots.map((s) => ({
              key: String(s.h),
              label: String(s.h).padStart(2, '0'),
              value: s.t?.slow ?? 0,
              ghost: s.y?.slow ?? 0,
              now: s.h === nowHour,
              tip: `${hh(s.h)} · slow today ${fmtInt(s.t?.slow ?? 0)} · yesterday ${fmtInt(s.y?.slow ?? 0)}${s.t ? ` · p95 ${fmtMs(s.t.p95Ms)}` : ''}`,
              onClick: s.h <= nowHour ? () => hour(s.h, { minMs: SLOW }) : undefined,
            }))}
          />
        </Card>
        <Card className="span-2" title={`Slowest endpoints today (≥ ${fmtMs(SLOW)})`}>
          <Rows loading={slowQ.isLoading} error={errText(slowQ.error)} empty={!slowEndpoints.length}>
            {slowEndpoints.map((e) => (
              <Row
                key={e.path}
                mono
                main={e.path}
                title={e.path}
                sub={`${fmtInt(e.slow)} slow of ${fmtInt(e.total)} (${e.slowPct}%) · p95 ${fmtMs(e.p95Ms)} · max ${fmtMs(e.maxMs)}`}
                onClick={() => open({ ...day, exactPath: e.path, minMs: SLOW })}
              />
            ))}
          </Rows>
        </Card>
        <Card className="span-2" title="Failing endpoints today (4xx / 5xx)">
          <Rows loading={errQ.isLoading} error={errText(errQ.error)} empty={!(errQ.data ?? []).length}>
            {(errQ.data ?? []).map((e) => (
              <Row
                key={`${e.method} ${e.path}`}
                mono
                main={`${e.method} ${e.path}`}
                title={e.sampleError ?? `${e.method} ${e.path}`}
                sub={
                  <>
                    {e.error5xx > 0 && <Badge size="xs" color="red" variant="filled">5xx {e.error5xx}</Badge>}
                    {e.error4xx > 0 && <Badge size="xs" color="orange" variant="light">4xx {e.error4xx}</Badge>}
                    <span>
                      {e.errorPct}% of {fmtInt(e.total)}
                      {e.lastErrorAt ? ` · last ${dayjs(e.lastErrorAt).format('HH:mm')}` : ''}
                    </span>
                  </>
                }
                onClick={() => open({ ...day, exactPath: e.path, methods: [e.method], statusClass: 'errors' })}
              />
            ))}
          </Rows>
        </Card>
        <Card className="span-2" title="Busiest callers today">
          <Rows loading={callersQ.isLoading} error={errText(callersQ.error)} empty={!busy.length}>
            {busy.map((c) => (
              <Row
                key={c.callerId}
                main={c.name}
                title={c.identifier}
                sub={`${fmtInt(c.total)} calls · ${fmtInt(c.slow)} slow · ${c.error5xx} 5xx · p95 ${fmtMs(c.p95Ms)}`}
                onClick={() => open({ ...day, callerPicks: [asCaller(c.callerId, c.name, c.identifier)] })}
              />
            ))}
          </Rows>
        </Card>
      </div>
    </>
  );
}

function Days({ p, n }: { p: Project; n: number }) {
  const [lat, setLat] = useParam('lat', 'p95');
  const q = useQuery({ queryKey: qk.logsAnalytics(p.id, `${today()}|${n}`), queryFn: () => fetchLogsAnalytics(p.apiKey, p.environment, { days: n }), refetchInterval: 5 * EVERY });
  const a = q.data;
  const from = dayStr(dayjs().subtract(n - 1, 'day'));
  const range = { dateFrom: a?.dateFrom ?? from, dateTo: a?.dateTo ?? today() };
  if (q.isLoading)
    return (
      <Group justify="center" py="xl">
        <Loader size="sm" />
      </Group>
    );
  if (!a) return <ErrorLine error={errText(q.error) || 'No figures.'} onRetry={() => void q.refetch()} />;
  const s = a.summary;
  const errors = s.clientError4xx + s.serverError5xx;
  const every = n > 14 ? 5 : n > 7 ? 2 : 1;
  const dayLabel = (d: string) => dayjs(d).format('D MMM');
  const openDay = (d: string, extra: Partial<LogsFilters> = {}) => open({ dateFrom: d, dateTo: d, ...extra });
  const share = (() => {
    let r3 = 0;
    for (const [code, c] of Object.entries(s.statusCodeDistribution)) if (Number(code) >= 300 && Number(code) < 400) r3 += c;
    return [
      { key: '2xx', label: 'Success 2xx', n: s.success2xx, color: 'var(--al-good)', f: { statusClass: '2xx' as const } },
      { key: '3xx', label: 'Redirect 3xx', n: r3, color: 'var(--mantine-color-cyan-6)', f: { statusClass: '3xx' as const } },
      { key: '4xx', label: 'Client error 4xx', n: s.clientError4xx, color: 'var(--al-warn)', f: { statusClass: '4xx' as const } },
      { key: '5xx', label: 'Server error 5xx', n: s.serverError5xx, color: 'var(--al-bad)', f: { statusClass: '5xx' as const } },
    ];
  })();
  const all = share.reduce((x, y) => x + y.n, 0) || 1;

  return (
    <>
      <div className="tiles">
        <Tile label={`Requests, last ${n} days`} value={fmtInt(s.totalRequests)} sub={`${dayLabel(a.dateFrom)} – ${dayLabel(a.dateTo)} · ${fmtShort(s.totalRequests / n)} a day`} onClick={() => open(range)} />
        <Tile label="Average response" value={fmtMs(s.avgResponseTimeMs)} sub={`p95 ${fmtMs(s.p95ResponseTimeMs)}`} onClick={() => open({ ...range, minMs: SLOW })} title={`Open the calls of ${fmtMs(SLOW)} or more`} />
        <Tile label="Error rate" value={fmtPct((errors / (s.totalRequests || 1)) * 100, 2)} tone={s.serverError5xx ? 'bad' : undefined} sub={`4xx ${fmtInt(s.clientError4xx)} · 5xx ${fmtInt(s.serverError5xx)}`} onClick={() => open({ ...range, statusClass: 'errors' })} />
        <Tile label="Callers" value={fmtInt(s.uniqueCallers)} sub={`${fmtInt(s.uniquePaths)} different paths`} />
      </div>
      <div className="ov-grid">
        <Card className="span-2" title={`Requests per day (${a.timeZone})`}>
          <Bars color="var(--al-bar)" every={every} items={a.days.map((d) => ({ key: d.date, label: dayLabel(d.date), value: d.totalRequests, tip: `${dayLabel(d.date)} · ${fmtInt(d.totalRequests)} calls · avg ${fmtMs(d.avgResponseTimeMs)}`, onClick: () => openDay(d.date) }))} />
        </Card>
        <Card
          className="span-2"
          title={`${lat === 'avg' ? 'Average' : 'p95'} response per day`}
          right={<SegmentedControl size="xs" value={lat} onChange={(v) => setLat(v)} data={[{ value: 'p95', label: 'p95' }, { value: 'avg', label: 'Avg' }]} />}
        >
          <Bars
            color={lat === 'avg' ? 'var(--al-good)' : 'var(--al-warn)'}
            every={every}
            items={a.days.map((d) => ({ key: d.date, label: dayLabel(d.date), value: lat === 'avg' ? d.avgResponseTimeMs : d.p95ResponseTimeMs, tip: `${dayLabel(d.date)} · avg ${fmtMs(d.avgResponseTimeMs)} · p95 ${fmtMs(d.p95ResponseTimeMs)}`, onClick: () => openDay(d.date, { minMs: SLOW }) }))}
          />
        </Card>
        <Card className="span-2" title="Errors per day (4xx + 5xx)">
          <Bars
            color="var(--al-bad)"
            every={every}
            items={a.days.map((d) => ({ key: d.date, label: dayLabel(d.date), value: d.clientError4xx + d.serverError5xx, tip: `${dayLabel(d.date)} · 4xx ${fmtInt(d.clientError4xx)} · 5xx ${fmtInt(d.serverError5xx)}`, onClick: () => openDay(d.date, { statusClass: 'errors' }) }))}
          />
        </Card>
        <Card className="span-2" title="Outcomes">
          <div className="share" style={{ marginBottom: 10 }}>
            {share.filter((x) => x.n).map((x) => (
              <span key={x.key} style={{ width: `${(x.n / all) * 100}%`, background: x.color }} title={`${x.label}: ${fmtInt(x.n)}`} />
            ))}
          </div>
          <div className="card-scroll">
            {share.map((x) => (
              <Row
                key={x.key}
                main={
                  <Group gap={8} wrap="nowrap" justify="space-between">
                    <span>
                      <span className="dot" style={{ background: x.color, borderRadius: 2, marginRight: 8 }} />
                      {x.label}
                    </span>
                    <span className="num">{fmtInt(x.n)}</span>
                  </Group>
                }
                sub={fmtPct((x.n / all) * 100)}
                onClick={() => open({ ...range, ...x.f })}
              />
            ))}
          </div>
        </Card>
        <Card className="span-2" title="Top paths">
          <Rows loading={false} error="" empty={!s.topPaths.length}>
            {s.topPaths.map((x) => (
              <Row key={x.path} mono main={x.path} title={x.path} sub={`${fmtInt(x.count)} calls`} onClick={() => open({ ...range, exactPath: x.path })} />
            ))}
          </Rows>
        </Card>
        <Card className="span-2" title="Top callers">
          <Rows loading={false} error="" empty={!s.topCallers.length}>
            {s.topCallers.map((c, i) => (
              <Row
                key={c.callerId ?? `none-${i}`}
                main={c.name ?? 'No caller'}
                sub={`${fmtInt(c.count)} calls`}
                onClick={() => (c.callerId ? open({ ...range, callerPicks: [asCaller(c.callerId, c.name ?? c.callerId.slice(0, 8))] }) : open(range))}
              />
            ))}
          </Rows>
        </Card>
      </div>
    </>
  );
}

export function OverviewPage() {
  const { selected } = useProjectWorkspace();
  const [view, setView] = useParam('view', 'today');
  const days = view === '7d' ? 7 : view === '14d' ? 14 : view === '30d' ? 30 : 0;
  if (!selected) return <NoProject />;
  return (
    <div className="page-fill dash">
      <Group gap="xs" className="toolbar">
        <div className="toolbar-title">Overview</div>
        <SegmentedControl size="xs" data={VIEWS} value={days ? view : 'today'} onChange={(v) => setView(v, true)} />
        <Text size="xs" c="dimmed" className="nowrap">
          {selected.name} · {selected.environment}
        </Text>
        <Spacer />
        <RefreshAll id={selected.id} />
      </Group>
      {days ? <Days key={`${selected.id}-${days}`} p={selected} n={days} /> : <Today key={selected.id} p={selected} />}
    </div>
  );
}

/** reloads every figure of this project on the page */
function RefreshAll({ id }: { id: string }) {
  const qc = useQueryClient();
  const mine = (k: readonly unknown[]) => k[0] === 'logs' && k.includes(id);
  const busy = useIsFetching({ predicate: (q) => mine(q.queryKey) }) > 0;
  const at = Math.max(0, ...qc.getQueryCache().findAll({ predicate: (q) => mine(q.queryKey) }).map((q) => q.state.dataUpdatedAt));
  return <Refresh loading={busy} at={at || null} onClick={() => void qc.invalidateQueries({ predicate: (q) => mine(q.queryKey) })} every={60} />;
}
