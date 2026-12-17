// One log, in a drawer over any page (?log=<id>): what was called and how it went, the caller and the trace, the bodies
// and the headers. "Show logs for" opens API logs filtered to the calls around it; "Call again" replays the request
// (the server asks for its replay password first).
import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Drawer, Group, Loader, Modal, PasswordInput, Stack, Tabs, Text, TextInput, Tooltip } from '@mantine/core';
import { IconPlayerPlay } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { useStore } from '@tanstack/react-store';
import dayjs from 'dayjs';
import { fetchLogDetail, replayLog } from '../api/client';
import { EnvBadge, MethodBadge, MsBadge, StatusBadge } from '../badges';
import { fmtAgo, fmtFull, zoneLabel } from '../format';
import { filtersFromSearch, logsLink } from '../lib/logsUrl';
import { qk } from '../lib/queryKeys';
import { defaultLogsFilters, uiStore, type LogsFilters } from '../store/uiStore';
import type { ApiLog, LogHeadersRow, LogReplayResult, Project } from '../types';
import { Copy, ErrorLine, JsonBlock, errText } from '../ui';
import { goHref } from '../url';

const PASSWORD_KEY = 'api-logs:replay-password';
const session = {
  get: () => {
    try {
      return sessionStorage.getItem(PASSWORD_KEY) ?? '';
    } catch {
      return '';
    }
  },
  set: (v: string) => {
    try {
      if (v) sessionStorage.setItem(PASSWORD_KEY, v);
      else sessionStorage.removeItem(PASSWORD_KEY);
    } catch {
      /* private mode */
    }
  },
};

const has = (v: unknown) => v != null && v !== '' && !(typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length);

function headerMaps(h: LogHeadersRow) {
  const request: Record<string, unknown> = { ...(h?.requestHeadersExtra ?? {}) };
  const response: Record<string, unknown> = { ...(h?.responseHeadersExtra ?? {}) };
  if (!h) return { request, response };
  const req: [string, string | null | undefined][] = [
    ['content-type', h.requestContentType],
    ['accept', h.requestAccept],
    ['authorization', h.requestAuthorization],
    ['origin', h.requestOrigin],
    ['referer', h.requestReferer],
    ['x-forwarded-for', h.requestXForwardedFor],
    ['x-request-id', h.requestXRequestId],
  ];
  const res: [string, string | null | undefined][] = [
    ['content-type', h.responseContentType],
    ['cache-control', h.responseCacheControl],
    ['etag', h.responseEtag],
    ['location', h.responseLocation],
    ['x-request-id', h.responseXRequestId],
  ];
  for (const [k, v] of req) if (v) request[k] = v;
  for (const [k, v] of res) if (v) response[k] = v;
  return { request, response };
}

type Drill = 'endpoint' | 'trace' | 'caller' | 'ip';

/** The filters a "Show logs for" button opens: on API logs it narrows what is shown, elsewhere it starts from the log's day. */
function drillFilters(kind: Drill, log: ApiLog, onLogsPage: boolean, search: Record<string, string>, skip: string[]): LogsFilters {
  const day = dayjs(log.timestamp).format('YYYY-MM-DD');
  const fresh = { ...defaultLogsFilters(skip), dateFrom: day, dateTo: day };
  const base = onLogsPage ? filtersFromSearch(search, skip) : fresh;
  switch (kind) {
    case 'trace':
      // a trace is one chain of calls: no other filter, so none of it is hidden
      return { ...fresh, traceId: log.traceId ?? '' };
    case 'endpoint':
      return { ...base, exactPath: log.path, methods: [log.method], pathContains: '' };
    case 'caller':
      return log.caller ? { ...base, callerPicks: [log.caller] } : base;
    case 'ip':
      return { ...base, search: log.ipAddress, searchFields: ['ip'] };
  }
}

function Summary({ log }: { log: ApiLog }) {
  const c = log.caller;
  return (
    <Stack gap="md">
      <dl className="kv">
        <dt>When</dt>
        <dd>
          {fmtFull(log.timestamp)} {zoneLabel()}{' '}
          <Text span size="xs" c="dimmed">
            ({fmtAgo(log.timestamp)})
          </Text>
        </dd>
        <dt>Status</dt>
        <dd>
          <StatusBadge code={log.statusCode} />
        </dd>
        <dt>Duration</dt>
        <dd>
          <MsBadge ms={log.responseTimeMs} />
        </dd>
        {log.contentLength ? (
          <>
            <dt>Size</dt>
            <dd>{log.contentLength.toLocaleString('en-IN')} bytes</dd>
          </>
        ) : null}
        {log.errorMessage && (
          <>
            <dt>Error</dt>
            <dd>
              <Text size="sm" c="red" style={{ whiteSpace: 'pre-wrap' }}>
                {log.errorMessage}
              </Text>
            </dd>
          </>
        )}
        {log.host && (
          <>
            <dt>Host</dt>
            <dd className="mono">{log.host}</dd>
          </>
        )}
        {log.service && (
          <>
            <dt>Service</dt>
            <dd className="mono">{log.service}</dd>
          </>
        )}
        {log.ipAddress && (
          <>
            <dt>IP address</dt>
            <dd className="mono">{log.ipAddress}</dd>
          </>
        )}
        {log.userAgent && (
          <>
            <dt>User agent</dt>
            <dd className="mono">{log.userAgent}</dd>
          </>
        )}
        <dt>Environment</dt>
        <dd>
          <EnvBadge env={log.environment} />
        </dd>
      </dl>

      {(c || log.traceId || log.spanId || log.requestId) && (
        <div>
          <div className="sec-title">Caller and tracing</div>
          <dl className="kv">
            {c && (
              <>
                <dt>Caller</dt>
                <dd>
                  <Text size="sm" fw={600} span>
                    {c.name}
                  </Text>{' '}
                  <Text size="xs" c="dimmed" span className="mono">
                    {c.identifier}
                  </Text>
                  {c.email && (
                    <Text size="xs" c="dimmed">
                      {c.email}
                    </Text>
                  )}
                </dd>
              </>
            )}
            {log.traceId && (
              <>
                <dt>Trace id</dt>
                <dd>
                  <Group gap={4} wrap="nowrap">
                    <span className="mono">{log.traceId}</span>
                    <Copy value={log.traceId} label="Copy the trace id" />
                  </Group>
                </dd>
              </>
            )}
            {log.spanId && (
              <>
                <dt>Span id</dt>
                <dd className="mono">{log.spanId}</dd>
              </>
            )}
            {log.requestId && (
              <>
                <dt>Request id</dt>
                <dd>
                  <Group gap={4} wrap="nowrap">
                    <span className="mono">{log.requestId}</span>
                    <Copy value={log.requestId} label="Copy the request id" />
                  </Group>
                </dd>
              </>
            )}
            <dt>Log id</dt>
            <dd>
              <Group gap={4} wrap="nowrap">
                <span className="mono">{log.id}</span>
                <Copy value={log.id} label="Copy the log id" />
              </Group>
            </dd>
          </dl>
          {c && has(c.metadata) && (
            <div style={{ marginTop: 8 }}>
              <JsonBlock value={c.metadata} />
            </div>
          )}
        </div>
      )}

      {has(log.params) && (
        <div>
          <div className="sec-title">Path params</div>
          <JsonBlock value={log.params} />
        </div>
      )}
      {has(log.queryParams) && (
        <div>
          <div className="sec-title">Query params</div>
          <JsonBlock value={log.queryParams} />
        </div>
      )}
    </Stack>
  );
}

function ReplayResult({ r, onClose }: { r: LogReplayResult; onClose: () => void }) {
  const [body, setBody] = useState(false);
  const failed = !!r.error || r.statusCode == null;
  const color = failed ? 'red' : r.statusCode! < 400 ? 'teal' : r.statusCode! < 500 ? 'orange' : 'red';
  return (
    <Alert color={color} withCloseButton onClose={onClose} title={failed ? `Call failed · ${r.responseTimeMs} ms` : `Called again → ${r.statusCode} · ${r.responseTimeMs} ms`}>
      {r.error && (
        <Text size="sm" mb={4}>
          {r.error}
        </Text>
      )}
      {r.url && (
        <Text size="xs" className="mono" style={{ wordBreak: 'break-all' }}>
          {r.method} {r.url}
        </Text>
      )}
      {!failed && (
        <>
          <Button size="compact-xs" variant="subtle" mt={6} onClick={() => setBody((b) => !b)}>
            {body ? 'Hide the answer' : 'Show the answer'}
          </Button>
          {body && (
            <div style={{ marginTop: 6 }}>
              <JsonBlock value={r.responseBody} empty="No body" />
            </div>
          )}
        </>
      )}
    </Alert>
  );
}

export function LogDrawer({ project, id, onClose }: { project: Project; id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: qk.logDetail(project.id, id), queryFn: () => fetchLogDetail(project.apiKey, project.environment, id) });
  const log = q.data?.log;
  const path = useRouterState({ select: (s) => s.location.pathname });
  const search = useRouterState({ select: (s) => s.location.search }) as Record<string, string>;
  const skip = useStore(uiStore, (s) => s.skipPatterns);
  const [tab, setTab] = useState<string | null>('summary');

  // calling it again
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LogReplayResult | null>(null);
  const [replayError, setReplayError] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [needBase, setNeedBase] = useState(false);
  const [askPw, setAskPw] = useState(false);
  const [pw, setPw] = useState('');
  const [pwError, setPwError] = useState('');
  const [remember, setRemember] = useState(true);

  useEffect(() => {
    setTab('summary');
    setResult(null);
    setReplayError('');
    setBaseUrl('');
    setAskPw(false);
  }, [id]);
  useEffect(() => setNeedBase(!!log && !log.host), [log]);

  const replay = async (password: string) => {
    setBusy(true);
    setReplayError('');
    setResult(null);
    setPwError('');
    try {
      const r = await replayLog(project.apiKey, project.environment, id, { password, ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}) });
      session.set(remember ? password : '');
      setAskPw(false);
      setPw('');
      if (r.error === 'missing_host') {
        setNeedBase(true);
        setReplayError('This log has no host: give the address to call.');
        return;
      }
      setResult(r);
    } catch (e) {
      const msg = errText(e);
      if (msg === 'invalid_password') {
        session.set('');
        setAskPw(true);
        setPwError('That password is wrong.');
      } else {
        setAskPw(false);
        if (msg === 'missing_host') {
          setNeedBase(true);
          setReplayError('This log has no host: give the address to call.');
        } else setReplayError(msg);
      }
    } finally {
      setBusy(false);
    }
  };
  const callAgain = () => {
    if (needBase && !baseUrl.trim()) return;
    const saved = session.get();
    if (saved) void replay(saved);
    else {
      setPw('');
      setPwError('');
      setAskPw(true);
    }
  };

  const drill = (kind: Drill) => {
    if (!log) return;
    goHref(logsLink(drillFilters(kind, log, path === '/logs', search, skip)));
  };
  const headers = q.data ? headerMaps(q.data.headers) : null;

  return (
    <>
      <Drawer
        opened
        onClose={onClose}
        position="right"
        size="xl"
        title={
          log ? (
            <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
              <MethodBadge method={log.method} />
              <Text fw={650} className="mono" fz={14} truncate title={log.path}>
                {log.path}
              </Text>
            </Group>
          ) : (
            <Text fw={650}>Log</Text>
          )
        }
        styles={{ body: { paddingTop: 4 }, title: { minWidth: 0, flex: 1 } }}
      >
        {q.isLoading && (
          <Group justify="center" py="xl">
            <Loader size="sm" />
          </Group>
        )}
        {q.error && <ErrorLine error={errText(q.error)} onRetry={() => void q.refetch()} />}
        {log && q.data && (
          <Stack gap="md">
            <Group gap={6} justify="space-between" wrap="nowrap" align="flex-start">
              <Group gap={6}>
                <Text size="xs" c="dimmed" fw={600}>
                  Show logs for
                </Text>
                <Button size="compact-xs" variant="light" onClick={() => drill('endpoint')}>
                  This endpoint ({log.method})
                </Button>
                {log.traceId && (
                  <Button size="compact-xs" variant="light" onClick={() => drill('trace')}>
                    The whole trace
                  </Button>
                )}
                {log.caller && (
                  <Button size="compact-xs" variant="light" onClick={() => drill('caller')}>
                    {log.caller.name}
                  </Button>
                )}
                {log.ipAddress && (
                  <Button size="compact-xs" variant="light" onClick={() => drill('ip')}>
                    IP {log.ipAddress}
                  </Button>
                )}
              </Group>
              <Tooltip label="Send the same request again: method, headers and body">
                <Button size="xs" leftSection={<IconPlayerPlay size={14} />} loading={busy} disabled={needBase && !baseUrl.trim()} onClick={callAgain} style={{ flexShrink: 0 }}>
                  Call again
                </Button>
              </Tooltip>
            </Group>
            {needBase && (
              <TextInput size="xs" label="Address to call" description="This log has no host" placeholder="https://api.example.com" value={baseUrl} onChange={(e) => setBaseUrl(e.currentTarget.value)} />
            )}
            {replayError && (
              <Alert color="red" withCloseButton onClose={() => setReplayError('')}>
                {replayError}
              </Alert>
            )}
            {result && <ReplayResult r={result} onClose={() => setResult(null)} />}

            <Tabs value={tab} onChange={setTab} keepMounted={false}>
              <Tabs.List>
                <Tabs.Tab value="summary">Summary</Tabs.Tab>
                <Tabs.Tab value="body">Body</Tabs.Tab>
                <Tabs.Tab value="headers">Headers</Tabs.Tab>
              </Tabs.List>
              <Tabs.Panel value="summary" pt="md">
                <Summary log={log} />
              </Tabs.Panel>
              <Tabs.Panel value="body" pt="md">
                <Stack gap="md">
                  <div>
                    <div className="sec-title">Request body</div>
                    <JsonBlock value={q.data.body?.requestBody} empty="None kept" />
                  </div>
                  <div>
                    <div className="sec-title">Response body</div>
                    <JsonBlock value={q.data.body?.responseBody} empty="None kept" />
                  </div>
                </Stack>
              </Tabs.Panel>
              <Tabs.Panel value="headers" pt="md">
                <Stack gap="md">
                  <div>
                    <div className="sec-title">Request headers</div>
                    <JsonBlock value={headers?.request} empty="None kept" />
                  </div>
                  <div>
                    <div className="sec-title">Response headers</div>
                    <JsonBlock value={headers?.response} empty="None kept" />
                  </div>
                </Stack>
              </Tabs.Panel>
            </Tabs>
          </Stack>
        )}
      </Drawer>

      <Modal opened={askPw} onClose={() => !busy && setAskPw(false)} title={<Text fw={600}>Call this request again</Text>} centered size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (pw.trim()) void replay(pw.trim());
            else setPwError('The password is needed.');
          }}
        >
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              The server sends the request only after it checks its replay password.
            </Text>
            <PasswordInput
              label="Replay password"
              value={pw}
              onChange={(e) => {
                setPw(e.currentTarget.value);
                setPwError('');
              }}
              error={pwError || undefined}
              data-autofocus
              disabled={busy}
            />
            <Checkbox size="xs" label="Remember it in this tab until it is closed" checked={remember} onChange={(e) => setRemember(e.currentTarget.checked)} disabled={busy} />
            <Group justify="flex-end" gap="xs">
              <Button variant="default" onClick={() => setAskPw(false)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" loading={busy} leftSection={<IconPlayerPlay size={14} />} disabled={!pw.trim()}>
                Call again
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </>
  );
}
