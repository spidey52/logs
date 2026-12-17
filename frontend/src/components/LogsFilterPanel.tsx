// The Filters button of API logs and its panel. The panel edits a copy; Apply (or Enter) puts it in the URL, Cancel
// drops it. No dropdowns inside: chips to pick, boxes to type, search boxes that add.
import { useState, type ReactNode } from 'react';
import { Button, Divider, Group, Indicator, Popover, SegmentedControl, Text, TextInput } from '@mantine/core';
import { IconAdjustmentsHorizontal } from '@tabler/icons-react';
import { DEFAULT_LOG_SEARCH_FIELDS, LOG_METHOD_OPTIONS, LOG_SEARCH_FIELD_OPTIONS, defaultLogsFilters, normalizeSkipPattern, type LogStatusClass, type LogsFilters } from '../store/uiStore';
import type { Caller } from '../types';
import { statusColor } from '../badges';
import { durationLabel, timeWindowLabel } from '../lib/filterLabels';
import { TypeaheadAdd, type Option } from './TypeaheadAdd';

/** Codes shown as chips; any other code can be typed in. */
const COMMON_CODES = [200, 201, 204, 301, 302, 304, 400, 401, 403, 404, 409, 422, 429, 500, 502, 503, 504];
const CODE_NAMES: Record<number, string> = {
  200: 'OK', 201: 'Created', 204: 'No Content', 301: 'Moved Permanently', 302: 'Found', 304: 'Not Modified', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found',
  409: 'Conflict', 422: 'Unprocessable Entity', 429: 'Too Many Requests', 500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
};

type Preset = { label: string; isOn: (f: LogsFilters) => boolean; on: Partial<LogsFilters>; off: Partial<LogsFilters> };
const PRESETS: Preset[] = [
  { label: 'Slow ≥ 1s', isOn: (f) => f.minMs === 1000 && f.maxMs == null, on: { minMs: 1000, maxMs: null }, off: { minMs: null, maxMs: null } },
  { label: 'Very slow ≥ 5s', isOn: (f) => f.minMs === 5000 && f.maxMs == null, on: { minMs: 5000, maxMs: null }, off: { minMs: null, maxMs: null } },
  { label: 'Server errors 5xx', isOn: (f) => f.statusClass === '5xx' && !f.statusCodes.length, on: { statusClass: '5xx', statusCodes: [] }, off: { statusClass: null } },
  { label: 'Client errors 4xx', isOn: (f) => f.statusClass === '4xx' && !f.statusCodes.length, on: { statusClass: '4xx', statusCodes: [] }, off: { statusClass: null } },
  { label: 'All errors', isOn: (f) => f.statusClass === 'errors' && !f.statusCodes.length, on: { statusClass: 'errors', statusCodes: [] }, off: { statusClass: null } },
];
const DURATION_PRESETS: { label: string; min: number | null; max: number | null }[] = [
  { label: 'Any', min: null, max: null },
  { label: '< 200ms', min: null, max: 199 },
  { label: '≥ 500ms', min: 500, max: null },
  { label: '≥ 1s', min: 1000, max: null },
  { label: '≥ 2s', min: 2000, max: null },
  { label: '≥ 5s', min: 5000, max: null },
  { label: '≥ 10s', min: 10000, max: null },
];
const TIME_PRESETS: { label: string; from: string; to: string }[] = [
  { label: 'Whole day', from: '', to: '' },
  { label: '00–09', from: '00:00', to: '09:00' },
  { label: '09–12', from: '09:00', to: '12:00' },
  { label: '12–17', from: '12:00', to: '17:00' },
  { label: '17–24', from: '17:00', to: '' },
];
const STATUS_CLASSES: { value: LogStatusClass | 'any'; label: string }[] = [
  { value: 'any', label: 'Any' },
  { value: '2xx', label: '2xx' },
  { value: '3xx', label: '3xx' },
  { value: '4xx', label: '4xx' },
  { value: '5xx', label: '5xx' },
  { value: 'errors', label: '4xx+5xx' },
];

function Sec({ title, children, full }: { title: ReactNode; children: ReactNode; full?: boolean }) {
  return (
    <div className={`fp-sec${full ? ' full' : ''}`}>
      <div className="sec-title">{title}</div>
      {children}
    </div>
  );
}

/** a chip that is on or off */
function Pick({ label, on, onClick, color, title }: { label: ReactNode; on: boolean; onClick: () => void; color?: string; title?: string }) {
  return (
    <Button size="compact-xs" radius="xl" variant={on ? 'filled' : 'default'} color={color} title={title} onClick={onClick} aria-pressed={on} fw={on ? 600 : 500} px={10}>
      {label}
    </Button>
  );
}

/** picked values under a search box, each with × */
function Picked({ items, onRemove, empty, mono }: { items: { key: string; label: string; title?: string }[]; onRemove: (key: string) => void; empty: string; mono?: boolean }) {
  return (
    <Group gap={4} mt={6} mih={22}>
      {!items.length ? (
        <Text size="xs" c="dimmed">
          {empty}
        </Text>
      ) : (
        items.map((i) => (
          <Button key={i.key} size="compact-xs" variant="light" title={i.title ?? 'Remove'} onClick={() => onRemove(i.key)} rightSection="×" classNames={mono ? { label: 'mono' } : undefined} maw="100%">
            {i.label}
          </Button>
        ))
      )}
    </Group>
  );
}

const msOrNull = (v: string): number | null => {
  const t = v.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

/** How many filters of the panel are on (the date and the search text are in the toolbar). */
export function countActiveFilters(f: LogsFilters): number {
  const searchFieldsChanged = f.search.trim() !== '' && (f.searchFields.length !== DEFAULT_LOG_SEARCH_FIELDS.length || !DEFAULT_LOG_SEARCH_FIELDS.every((x) => f.searchFields.includes(x)));
  return [
    f.timeFrom || f.timeTo,
    f.methods.length,
    f.statusClass || f.statusCodes.length,
    f.minMs != null || f.maxMs != null,
    f.callerPicks.length,
    f.pathContains.trim(),
    f.exactPath,
    f.traceId,
    f.excludePathPatterns.length,
    searchFieldsChanged,
  ].filter(Boolean).length;
}

export function LogsFilterButton({
  value,
  onApply,
  loadCallers,
  loadSkipPatterns,
}: {
  value: LogsFilters;
  onApply: (next: LogsFilters) => void;
  loadCallers: (q: string) => Promise<(Option & { caller: Caller })[]>;
  loadSkipPatterns: (q: string) => Promise<Option[]>;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<LogsFilters>(value);
  const [minText, setMinText] = useState('');
  const [maxText, setMaxText] = useState('');
  const [otherCode, setOtherCode] = useState('');
  const [callerMap] = useState(() => new Map<string, Caller>());
  const active = countActiveFilters(value);

  // every open starts from what is applied (the Popover opens and closes itself: target click, outside, Esc)
  const onOpenChange = (next: boolean) => {
    if (next) {
      setDraft(value);
      setMinText(value.minMs == null ? '' : String(value.minMs));
      setMaxText(value.maxMs == null ? '' : String(value.maxMs));
      setOtherCode('');
    }
    setOpen(next);
  };

  const patch = (p: Partial<LogsFilters>) => {
    setDraft((d) => ({ ...d, ...p }));
    if ('minMs' in p) setMinText(p.minMs == null ? '' : String(p.minMs));
    if ('maxMs' in p) setMaxText(p.maxMs == null ? '' : String(p.maxMs));
  };
  const typed = (d: LogsFilters): LogsFilters => ({ ...d, minMs: msOrNull(minText), maxMs: msOrNull(maxText) });
  const apply = () => {
    onApply(typed(draft));
    setOpen(false);
  };
  // keeps what lives in the toolbar (the days, the search text)
  const reset = () => patch({ ...defaultLogsFilters([]), dateFrom: draft.dateFrom, dateTo: draft.dateTo, search: draft.search });
  const pending = countActiveFilters(typed(draft));

  const toggleCode = (code: number) => {
    const on = draft.statusCodes.includes(code);
    const statusCodes = (on ? draft.statusCodes.filter((c) => c !== code) : [...draft.statusCodes, code]).sort((a, b) => a - b);
    patch(statusCodes.length ? { statusCodes, statusClass: null } : { statusCodes });
  };
  const addOtherCode = () => {
    const n = Number(otherCode);
    setOtherCode('');
    if (Number.isInteger(n) && n >= 100 && n <= 599 && !draft.statusCodes.includes(n)) toggleCode(n);
  };
  const minN = msOrNull(minText);
  const maxN = msOrNull(maxText);

  return (
    <Popover opened={open} onChange={onOpenChange} position="bottom-end" shadow="md" width={640} trapFocus={false} closeOnEscape>
      <Popover.Target>
        <Indicator label={active} size={16} disabled={!active} offset={4}>
          <Button size="xs" variant={active ? 'filled' : 'default'} leftSection={<IconAdjustmentsHorizontal size={14} />} onClick={() => onOpenChange(!open)}>
            Filters
          </Button>
        </Indicator>
      </Popover.Target>
      <Popover.Dropdown p={0} maw="calc(100vw - 24px)">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            apply();
          }}
        >
          <div style={{ padding: 14, maxHeight: '70vh', overflow: 'auto' }}>
            <Sec title="Quick" full>
              <Group gap={6}>
                {PRESETS.map((p) => {
                  const on = p.isOn(typed(draft));
                  return <Pick key={p.label} label={p.label} on={on} onClick={() => patch(on ? p.off : p.on)} />;
                })}
              </Group>
            </Sec>
            <Divider my="sm" />
            <div className="fp-grid">
              <Sec title="Status" full>
                <Group gap="xs">
                  <SegmentedControl
                    size="xs"
                    data={STATUS_CLASSES}
                    value={draft.statusCodes.length ? 'none' : (draft.statusClass ?? 'any')}
                    onChange={(v) => patch({ statusClass: v === 'any' ? null : (v as LogStatusClass), statusCodes: [] })}
                  />
                  <Text size="xs" c="dimmed">
                    or exact codes
                  </Text>
                </Group>
                <Group gap={4} mt={8}>
                  {[...new Set([...COMMON_CODES, ...draft.statusCodes])]
                    .sort((a, b) => a - b)
                    .map((code) => (
                      <Pick key={code} label={code} title={CODE_NAMES[code]} on={draft.statusCodes.includes(code)} color={statusColor(code)} onClick={() => toggleCode(code)} />
                    ))}
                  <TextInput
                    size="xs"
                    w={74}
                    placeholder="Other…"
                    value={otherCode}
                    onChange={(e) => setOtherCode(e.currentTarget.value.replace(/[^\d]/g, '').slice(0, 3))}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return;
                      e.preventDefault();
                      addOtherCode();
                    }}
                    onBlur={addOtherCode}
                    inputMode="numeric"
                    aria-label="Other status code"
                    styles={{ input: { height: 24, minHeight: 24 } }}
                  />
                </Group>
              </Sec>

              <Sec title="Methods">
                <Group gap={6}>
                  <Pick label="All" on={!draft.methods.length} onClick={() => patch({ methods: [] })} />
                  {LOG_METHOD_OPTIONS.map((m) => {
                    const on = draft.methods.includes(m);
                    return <Pick key={m} label={m} on={on} onClick={() => patch({ methods: on ? draft.methods.filter((x) => x !== m) : [...draft.methods, m] })} />;
                  })}
                </Group>
              </Sec>

              <Sec title={`Duration${minN != null || maxN != null ? ` · ${durationLabel(minN, maxN)}` : ''}`}>
                <Group gap={6} mb={8}>
                  {DURATION_PRESETS.map((p) => (
                    <Pick key={p.label} label={p.label} on={minN === p.min && maxN === p.max} onClick={() => patch({ minMs: p.min, maxMs: p.max })} />
                  ))}
                </Group>
                <Group gap={6} wrap="nowrap">
                  <TextInput size="xs" placeholder="Min ms" aria-label="Min ms" value={minText} onChange={(e) => setMinText(e.currentTarget.value.replace(/[^\d]/g, ''))} inputMode="numeric" style={{ flex: 1 }} />
                  <Text c="dimmed">–</Text>
                  <TextInput size="xs" placeholder="Max ms" aria-label="Max ms" value={maxText} onChange={(e) => setMaxText(e.currentTarget.value.replace(/[^\d]/g, ''))} inputMode="numeric" style={{ flex: 1 }} />
                </Group>
              </Sec>

              <Sec title={`Time of day${draft.timeFrom || draft.timeTo ? ` · ${timeWindowLabel(draft.timeFrom, draft.timeTo)}` : ''}`}>
                <Group gap={6} mb={8}>
                  {TIME_PRESETS.map((p) => (
                    <Pick key={p.label} label={p.label} on={draft.timeFrom === p.from && draft.timeTo === p.to} onClick={() => patch({ timeFrom: p.from, timeTo: p.to })} />
                  ))}
                </Group>
                <Group gap={6} wrap="nowrap">
                  <TextInput size="xs" type="time" aria-label="From" value={draft.timeFrom} onChange={(e) => patch({ timeFrom: e.currentTarget.value })} style={{ flex: 1 }} />
                  <Text c="dimmed">–</Text>
                  <TextInput size="xs" type="time" aria-label="To" value={draft.timeTo} onChange={(e) => patch({ timeTo: e.currentTarget.value })} style={{ flex: 1 }} />
                </Group>
              </Sec>

              <Sec title="Callers">
                <TypeaheadAdd
                  placeholder="Search name, identifier…"
                  exclude={new Set(draft.callerPicks.map((c) => c.id))}
                  load={async (q) => {
                    const r = await loadCallers(q);
                    for (const o of r) callerMap.set(o.value, o.caller);
                    return r;
                  }}
                  onPick={(o) => {
                    const c = callerMap.get(o.value);
                    if (c) patch({ callerPicks: [...draft.callerPicks, c] });
                  }}
                />
                <Picked items={draft.callerPicks.map((c) => ({ key: c.id, label: c.name, title: c.identifier }))} empty="Any caller" onRemove={(id) => patch({ callerPicks: draft.callerPicks.filter((c) => c.id !== id) })} />
              </Sec>

              <Sec title="Skip paths (saved in this browser)">
                <TypeaheadAdd
                  placeholder="e.g. internal or /cron, Enter to add"
                  mono
                  exclude={new Set(draft.excludePathPatterns)}
                  load={loadSkipPatterns}
                  onPick={(o) => {
                    const p = normalizeSkipPattern(o.value);
                    if (p && !draft.excludePathPatterns.includes(p)) patch({ excludePathPatterns: [...draft.excludePathPatterns, p] });
                  }}
                />
                <Picked items={draft.excludePathPatterns.map((p) => ({ key: p, label: `*${p}*` }))} mono empty="Nothing skipped" onRemove={(p) => patch({ excludePathPatterns: draft.excludePathPatterns.filter((x) => x !== p) })} />
              </Sec>

              <Sec title="Path contains">
                <TextInput size="xs" placeholder="e.g. /billing" value={draft.pathContains} onChange={(e) => patch({ pathContains: e.currentTarget.value })} />
              </Sec>
              <Sec title="Exact endpoint">
                <TextInput size="xs" placeholder="/api/v1/…" classNames={{ input: 'mono' }} value={draft.exactPath} onChange={(e) => patch({ exactPath: e.currentTarget.value.trim() })} />
              </Sec>
              <Sec title="Trace ID" full>
                <TextInput size="xs" classNames={{ input: 'mono' }} value={draft.traceId} onChange={(e) => patch({ traceId: e.currentTarget.value.trim() })} />
              </Sec>

              <Sec title="Search box looks in" full>
                <Group gap={6}>
                  {LOG_SEARCH_FIELD_OPTIONS.map((o) => {
                    const on = draft.searchFields.includes(o.value);
                    return (
                      <Pick
                        key={o.value}
                        label={o.label}
                        on={on}
                        onClick={() => {
                          const next = on ? draft.searchFields.filter((x) => x !== o.value) : [...draft.searchFields, o.value];
                          patch({ searchFields: next.length ? next : [...DEFAULT_LOG_SEARCH_FIELDS] });
                        }}
                      />
                    );
                  })}
                </Group>
              </Sec>
            </div>
          </div>
          <Divider />
          <Group px={14} py={10} gap="xs">
            <Button size="xs" variant="subtle" color="gray" onClick={reset}>
              Reset
            </Button>
            <div style={{ flex: 1 }} />
            <Button size="xs" variant="default" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button size="xs" type="submit">
              Apply{pending ? ` (${pending})` : ''}
            </Button>
          </Group>
        </form>
      </Popover.Dropdown>
    </Popover>
  );
}
