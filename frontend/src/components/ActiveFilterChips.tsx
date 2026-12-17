// What the Filters panel has applied, one removable pill each, on the toolbar line (it scrolls sideways rather than
// wrapping). The days and the search text have their own boxes in the toolbar.
import { Button, CloseButton, Group, Tooltip } from '@mantine/core';
import { DEFAULT_LOG_SEARCH_FIELDS, defaultLogsFilters, type LogsFilters } from '../store/uiStore';
import { durationLabel, timeWindowLabel } from '../lib/filterLabels';

const CLASS_LABEL: Record<string, string> = { '2xx': '2xx', '3xx': '3xx', '4xx': '4xx', '5xx': '5xx', errors: '4xx+5xx' };

type Item = { key: string; label: string; title?: string; color?: string; mono?: boolean; clear: Partial<LogsFilters> };

export function ActiveFilterChips({ filters: f, onPatch, onClearAll }: { filters: LogsFilters; onPatch: (p: Partial<LogsFilters>) => void; onClearAll: () => void }) {
  const items: Item[] = [];
  if (f.timeFrom || f.timeTo) items.push({ key: 'time', label: timeWindowLabel(f.timeFrom, f.timeTo), clear: { timeFrom: '', timeTo: '' } });
  if (f.methods.length) items.push({ key: 'methods', label: f.methods.join(', '), clear: { methods: [] } });
  if (f.statusCodes.length) items.push({ key: 'codes', label: f.statusCodes.join(', '), color: 'red', clear: { statusCodes: [] } });
  else if (f.statusClass) items.push({ key: 'class', label: CLASS_LABEL[f.statusClass] ?? f.statusClass, color: f.statusClass === '2xx' || f.statusClass === '3xx' ? 'teal' : 'red', clear: { statusClass: null } });
  if (f.minMs != null || f.maxMs != null) items.push({ key: 'dur', label: durationLabel(f.minMs, f.maxMs), color: 'orange', clear: { minMs: null, maxMs: null } });
  for (const c of f.callerPicks) items.push({ key: `caller-${c.id}`, label: c.name, title: c.identifier, color: 'violet', clear: { callerPicks: f.callerPicks.filter((x) => x.id !== c.id) } });
  if (f.pathContains.trim()) items.push({ key: 'path', label: `Path ~ ${f.pathContains.trim()}`, mono: true, clear: { pathContains: '' } });
  if (f.exactPath) items.push({ key: 'exact', label: `Endpoint ${f.exactPath}`, mono: true, color: 'violet', clear: { exactPath: '' } });
  if (f.traceId) items.push({ key: 'trace', label: `Trace ${f.traceId}`, mono: true, color: 'violet', clear: { traceId: '' } });
  if (f.search.trim()) {
    const def = f.searchFields.length === DEFAULT_LOG_SEARCH_FIELDS.length && DEFAULT_LOG_SEARCH_FIELDS.every((x) => f.searchFields.includes(x));
    if (!def && f.searchFields.length) items.push({ key: 'in', label: `Search in ${f.searchFields.join(', ')}`, clear: { searchFields: [...DEFAULT_LOG_SEARCH_FIELDS] } });
  }
  if (f.excludePathPatterns.length) items.push({ key: 'skip', label: `${f.excludePathPatterns.length} skipped`, title: f.excludePathPatterns.map((p) => `*${p}*`).join('  '), color: 'gray', clear: { excludePathPatterns: [] } });

  const d = defaultLogsFilters();
  const notToday = f.dateFrom !== d.dateFrom || f.dateTo !== d.dateTo;
  const clearable = items.some((i) => i.key !== 'skip') || notToday || !!f.search.trim();
  if (!items.length && !clearable) return null;

  return (
    <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
      <div className="chips-line">
        {items.map((i) => (
          <Tooltip key={i.key} label={i.title ?? `Remove: ${i.label}`} openDelay={400}>
            <Button
              size="compact-xs"
              radius="xl"
              variant="light"
              color={i.color ?? 'blue'}
              maw={300}
              classNames={i.mono ? { label: 'mono' } : undefined}
              rightSection={<CloseButton size={14} component="span" aria-hidden />}
              onClick={() => onPatch(i.clear)}
              aria-label={`Remove ${i.label}`}
            >
              {i.label}
            </Button>
          </Tooltip>
        ))}
      </div>
      {clearable && (
        <Button size="compact-xs" variant="subtle" onClick={onClearAll} className="nowrap" style={{ flexShrink: 0 }}>
          Clear all
        </Button>
      )}
    </Group>
  );
}
