// Building blocks shared by the pages, after the user's pg-bus / Hostlens / db-watch rules: one toolbar line, tiles,
// cards that fill the page, and tables whose box scrolls (tinted sticky header, footer).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Button, Checkbox, CloseButton, CopyButton, Group, Paper, Popover, Stack, Table, Text, TextInput, Tooltip } from '@mantine/core';
import { modals } from '@mantine/modals';
import { notifications } from '@mantine/notifications';
import { IconArrowDown, IconArrowUp, IconArrowsSort, IconCheck, IconChevronDown, IconCopy, IconRefresh, IconSearch } from '@tabler/icons-react';
import { fmtAgo, fmtWhen, zoneLabel } from './format';

/** One figure in the row of tiles; with onClick it is a button (a tile that opens the list behind it). */
export function Tile({ label, value, sub, tone, title, onClick }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: 'bad' | 'warn' | 'good'; title?: string; onClick?: () => void }) {
  const body = (
    <>
      <div className="t-label">{label}</div>
      <div className="t-value">{value}</div>
      {sub != null && sub !== '' && <div className="t-sub">{sub}</div>}
    </>
  );
  const cls = `tile${tone ? ` ${tone}` : ''}`;
  return onClick ? (
    <button type="button" className={cls} title={title} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={cls} title={title}>
      {body}
    </div>
  );
}

/** A card on a page that fills the screen: a title line, then a body that takes the rest. */
export function Card({ title, right, className, children }: { title: ReactNode; right?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <Paper withBorder p="sm" className={`card${className ? ` ${className}` : ''}`}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, minWidth: 0 }}>
        <div className="card-title" style={{ flex: 1, minWidth: 0 }}>
          {title}
        </div>
        {right}
      </div>
      <div className="card-body">{children}</div>
    </Paper>
  );
}

/**
 * A search box for the toolbar. It types freely and writes to the URL a moment after typing stops (setQ), and
 * follows the URL when that changes (Back, a link). `/` focuses the first one on the page.
 */
export function Filter({ q, setQ, placeholder = 'Filter', w = 220, mono, slash = true }: { q: string; setQ: (v: string) => void; placeholder?: string; w?: number; mono?: boolean; slash?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [v, setV] = useState(q);
  const last = useRef(q);
  useEffect(() => {
    if (q !== last.current) setV(q);
    last.current = q;
  }, [q]);
  useEffect(() => {
    if (v === last.current) return;
    const t = setTimeout(() => {
      last.current = v.trim();
      setQ(v.trim());
    }, 350);
    return () => clearTimeout(t);
  }, [v, setQ]);
  useEffect(() => {
    if (!slash) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
      e.preventDefault();
      ref.current?.focus();
      ref.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [slash]);
  return (
    <TextInput
      ref={ref}
      size="xs"
      placeholder={placeholder}
      aria-label={placeholder}
      style={{ flex: `0 1 ${w}px`, minWidth: 100 }}
      classNames={mono ? { input: 'mono' } : undefined}
      leftSection={<IconSearch size={14} />}
      rightSection={v ? <CloseButton size="xs" onClick={() => setV('')} aria-label="Clear" /> : null}
      value={v}
      onChange={(e) => setV(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          last.current = v.trim();
          setQ(v.trim());
        }
        if (e.key === 'Escape') e.currentTarget.blur();
      }}
    />
  );
}

/** Reload now; spins while loading, says when it last loaded. */
export function Refresh({ loading, at, onClick, every }: { loading: boolean; at: number | null | undefined; onClick: () => void; every?: number }) {
  const when = at ? `Updated ${fmtWhen(at)} ${zoneLabel()}` : 'Not loaded yet';
  return (
    <Tooltip label={`${when}${every ? ` · again every ${every} s` : ''} · reload now`}>
      <ActionIcon variant="default" onClick={() => onClick()} loading={loading} aria-label="Reload">
        <IconRefresh size={16} />
      </ActionIcon>
    </Tooltip>
  );
}

export const Spacer = () => <div style={{ flex: 1 }} />;

/** A time: the full time, and how long ago on hover. */
export function When({ t, dim }: { t: string | number | null | undefined; dim?: boolean }) {
  if (!t) return <span className="zero">—</span>;
  return (
    <Tooltip label={fmtAgo(t)} openDelay={300}>
      <Text span size="sm" c={dim ? 'dimmed' : undefined} className="nowrap" style={{ fontVariantNumeric: 'tabular-nums' }}>
        {fmtWhen(t)}
      </Text>
    </Tooltip>
  );
}

/** A count that stands out only when it matters (0 is grey). */
export const Count = ({ n, tone }: { n: number | null | undefined; tone?: 'bad' | 'warn' }) => (
  <span className={!n ? 'zero' : tone === 'bad' ? 'bad-num' : tone === 'warn' ? 'warn-num' : undefined}>{n ? Math.round(n).toLocaleString('en-IN') : 0}</span>
);

/** A small copy button. */
export function Copy({ value, label = 'Copy' }: { value: string; label?: string }) {
  return (
    <CopyButton value={value} timeout={1500}>
      {({ copied, copy }) => (
        <Tooltip label={copied ? 'Copied' : label}>
          <ActionIcon
            size="sm"
            variant="subtle"
            color={copied ? 'teal' : 'gray'}
            onClick={(e) => {
              e.stopPropagation();
              copy();
            }}
            aria-label={label}
          >
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          </ActionIcon>
        </Tooltip>
      )}
    </CopyButton>
  );
}

/** JSON (or any value) in a code block, with a copy button. */
export function JsonBlock({ value, empty = 'Nothing', wrap }: { value: unknown; empty?: string; wrap?: boolean }) {
  if (value == null || value === '' || (typeof value === 'object' && !Array.isArray(value) && !Object.keys(value as object).length)) {
    return (
      <Text size="sm" c="dimmed">
        {empty}
      </Text>
    );
  }
  let text: string;
  if (typeof value === 'string') {
    try {
      text = JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      text = value;
    }
  } else text = JSON.stringify(value, null, 2);
  return (
    <div style={{ position: 'relative' }}>
      <pre className={`code-block${wrap ? ' wrap' : ''}`}>{text}</pre>
      <div style={{ position: 'absolute', top: 4, right: 4 }}>
        <Copy value={text} />
      </div>
    </div>
  );
}

export interface Col<T> {
  key: string;
  label: ReactNode;
  num?: boolean;
  w?: number | string;
  cell: (r: T) => ReactNode;
  className?: string | ((r: T) => string);
  title?: (r: T) => string | undefined;
  /** this column sorts: the key the page sorts by (server or browser) */
  sort?: string;
}

export type SortState = { key: string; desc: boolean };

/** A page's table: its box scrolls, the header stays at the top, the footer at the bottom. */
export function ListTable<T>({
  cols,
  rows,
  rowKey,
  onRow,
  rowLabel,
  empty,
  footer,
  dense,
  sort,
  onSort,
  busy,
}: {
  cols: Col<T>[];
  rows: T[];
  rowKey: (r: T) => string;
  onRow?: (r: T) => void;
  rowLabel?: (r: T) => string;
  empty: ReactNode;
  footer?: ReactNode;
  dense?: boolean;
  sort?: SortState | null;
  onSort?: (key: string) => void;
  /** loading new rows over the old ones: they fade */
  busy?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  return (
    <Paper withBorder className="table-fill" ref={box}>
      <Table stickyHeader highlightOnHover verticalSpacing={dense ? 4 : 6} fz="sm" className={busy ? 'table-busy' : undefined}>
        <Table.Thead>
          <Table.Tr>
            {cols.map((c) => {
              const sortable = !!(c.sort && onSort);
              const on = sortable && sort?.key === c.sort;
              const cls = [c.num ? 'num' : '', sortable ? 'th-sort' : '', on ? 'on' : ''].join(' ').trim() || undefined;
              return (
                <Table.Th
                  key={c.key}
                  className={cls}
                  w={c.w}
                  onClick={sortable ? () => onSort!(c.sort!) : undefined}
                  aria-sort={on ? (sort!.desc ? 'descending' : 'ascending') : undefined}
                >
                  {c.label}
                  {sortable && <span className="sort-ic">{on ? sort!.desc ? <IconArrowDown size={12} /> : <IconArrowUp size={12} /> : <IconArrowsSort size={12} />}</span>}
                </Table.Th>
              );
            })}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((r) => (
            <Table.Tr
              key={rowKey(r)}
              className={onRow ? 'row-click' : undefined}
              onClick={
                onRow
                  ? (e) => {
                      // a button or link in the row does its own thing
                      if (!(e.target as HTMLElement).closest('button, a, [role="menu"]')) onRow(r);
                    }
                  : undefined
              }
              tabIndex={onRow ? 0 : undefined}
              aria-label={onRow && rowLabel ? rowLabel(r) : undefined}
              onKeyDown={
                onRow
                  ? (e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        onRow(r);
                      }
                    }
                  : undefined
              }
            >
              {cols.map((c) => {
                const extra = typeof c.className === 'function' ? c.className(r) : c.className;
                return (
                  <Table.Td key={c.key} className={[c.num ? 'num' : '', extra ?? ''].join(' ').trim() || undefined} title={c.title?.(r)}>
                    {c.cell(r)}
                  </Table.Td>
                );
              })}
            </Table.Tr>
          ))}
          {!rows.length && (
            <Table.Tr>
              <Table.Td colSpan={cols.length}>
                <Text size="sm" c="dimmed" ta="center" py="md">
                  {empty}
                </Text>
              </Table.Td>
            </Table.Tr>
          )}
        </Table.Tbody>
      </Table>
      {footer}
    </Paper>
  );
}

/** Sort rows in the browser by a column's value; the same column again flips the order. */
export function sortRows<T>(rows: T[], sort: SortState | null, value: (r: T, key: string) => number | string) {
  if (!sort) return rows;
  const dir = sort.desc ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = value(a, sort.key);
    const y = value(b, sort.key);
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir;
  });
}

/**
 * Pick several of a short list (methods) from a toolbar button: "All methods" or "GET, POST". Nothing picked = all.
 */
export function MultiPick({ label, allLabel, options, value, onChange, w = 130 }: { label: string; allLabel: string; options: readonly string[]; value: string[]; onChange: (v: string[]) => void; w?: number }) {
  const text = value.length ? value.join(', ') : allLabel;
  return (
    <Popover position="bottom-start" shadow="md" width={200}>
      <Popover.Target>
        <Button size="xs" variant={value.length ? 'light' : 'default'} rightSection={<IconChevronDown size={14} />} w={w} styles={{ label: { overflow: 'hidden', textOverflow: 'ellipsis' }, inner: { justifyContent: 'space-between' } }} aria-label={label} title={text}>
          {text}
        </Button>
      </Popover.Target>
      <Popover.Dropdown p="xs">
        <Stack gap={6}>
          {options.map((o) => (
            <Checkbox key={o} size="xs" label={o} checked={value.includes(o)} onChange={(e) => onChange(e.currentTarget.checked ? [...value, o] : value.filter((x) => x !== o))} />
          ))}
          {value.length > 0 && (
            <Button size="compact-xs" variant="subtle" color="gray" onClick={() => onChange([])}>
              {allLabel}
            </Button>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

export type BarItem = { key: string; value: number; ghost?: number; label?: string; tip: ReactNode; now?: boolean; onClick?: () => void };

/** A bar per hour or day; `ghost` is drawn faint behind (yesterday, the day before). Hover says the figures. */
export function Bars({ items, color, every = 1 }: { items: BarItem[]; color: string; every?: number }) {
  const max = Math.max(1, ...items.map((i) => Math.max(i.value, i.ghost ?? 0)));
  return (
    <>
      <div className="bars">
        {items.map((i) => (
          <Tooltip key={i.key} label={i.tip} openDelay={0} transitionProps={{ duration: 0 }} multiline maw={300}>
            <div className={`col${i.onClick ? ' click' : ''}`} onClick={i.onClick}>
              {i.ghost != null && i.ghost > 0 && <div className="ghost" style={{ height: `${(i.ghost / max) * 100}%` }} />}
              <div className={`bar${i.now ? ' now' : ''}`} style={{ height: `${(i.value / max) * 100}%`, background: color }} />
            </div>
          </Tooltip>
        ))}
      </div>
      <div className="bars-axis">
        {items.map((i, n) => (
          <span key={i.key}>{n % every === 0 ? (i.label ?? '') : ''}</span>
        ))}
      </div>
    </>
  );
}

/** What to show on a page that needs a project when none is picked. */
export function NoProject() {
  return (
    <Paper withBorder p="lg">
      <Text fw={600} mb={4}>
        No project picked
      </Text>
      <Text size="sm" c="dimmed">
        Pick a project at the top, or make one under Projects.
      </Text>
    </Paper>
  );
}

/** A line of text and a button under it, for an error inside a card or drawer. */
export function ErrorLine({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <Group gap="xs">
      <Text size="sm" c="red">
        {error}
      </Text>
      {onRetry && (
        <Button size="compact-xs" variant="default" onClick={onRetry}>
          Try again
        </Button>
      )}
    </Group>
  );
}

// ---------------------------------------------------------------- messages

export const done = (message: string) => notifications.show({ message, color: 'teal', icon: <IconCheck size={16} />, autoClose: 2500 });
export const fail = (e: unknown) => notifications.show({ title: 'Not done', message: (e as Error)?.message ?? String(e), color: 'red', autoClose: 7000 });

/** Ask before an action: resolves true when confirmed. */
export function confirm({ title, body, label, danger }: { title: string; body: ReactNode; label: string; danger?: boolean }) {
  return new Promise<boolean>((resolve) => {
    modals.openConfirmModal({
      title: <Text fw={600}>{title}</Text>,
      children: <Text size="sm">{body}</Text>,
      labels: { confirm: label, cancel: 'Cancel' },
      confirmProps: { color: danger ? 'red' : undefined },
      centered: true,
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false),
      onClose: () => resolve(false),
    });
  });
}

/** An error from React Query as text. */
export const errText = (e: unknown) => (e instanceof Error ? e.message : e ? String(e) : '');
