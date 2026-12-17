// The footer every table shares: how many rows are shown of how many, and pages (a list held in the browser, or one
// the server pages) or "Load more" (a list the server sends by cursor). It sits at the bottom of the table's box, so it
// stays while the rows scroll.
import { useEffect, useState, type ReactNode } from 'react';
import { Button, Group, Pagination, Select, Text } from '@mantine/core';

const SIZES = ['50', '100', '250', 'all'];
const SERVER_SIZES = ['25', '50', '100', '200'];
const SIZE_KEY = 'api-logs.pageSize';
const SERVER_SIZE_KEY = 'api-logs.serverPageSize';

const plural = (n: number, noun: string) => (n === 1 ? noun.replace(/s$/, '') : noun);
const n = (x: number) => x.toLocaleString('en-IN');

/** Pages over a list held in the browser. Back to page 1 when `resetOn` changes. */
export function usePaged<T>(rows: T[], resetOn: unknown = null) {
  const [size, setSizeState] = useState(() => localStorage.getItem(SIZE_KEY) ?? '100');
  const [page, setPage] = useState(1);
  const per = size === 'all' ? Math.max(1, rows.length) : Number(size);
  const pages = Math.max(1, Math.ceil(rows.length / per));
  useEffect(() => setPage(1), [resetOn, size]);
  const cur = Math.min(page, pages);
  const from = rows.length ? (cur - 1) * per : 0;
  const setSize = (v: string) => {
    localStorage.setItem(SIZE_KEY, v); // one page size for every table, kept in this browser
    setSizeState(v);
  };
  return { rows: rows.slice(from, from + per), total: rows.length, from, to: Math.min(rows.length, from + per), page: cur, pages, setPage, size, setSize };
}

export type Paged<T = unknown> = Omit<ReturnType<typeof usePaged<T>>, 'rows'> & { rows: T[] };

export function TableFooter({ paged, noun = 'rows', of, children }: { paged: Paged; noun?: string; of?: number; children?: ReactNode }) {
  const { total, from, to, page, pages, setPage, size, setSize } = paged;
  return (
    <Group className="table-foot" justify="space-between" wrap="nowrap" gap="md">
      <Text size="xs" c="dimmed" className="nowrap">
        {total ? (pages > 1 ? `${n(from + 1)}–${n(to)} of ${n(total)} ${noun}` : `${n(total)} ${plural(total, noun)}`) : `No ${noun}`}
        {of != null && of !== total ? ` (${n(of)} in all)` : ''}
      </Text>
      <Group gap="lg" wrap="nowrap" style={{ minWidth: 0, overflow: 'hidden' }}>
        {children}
      </Group>
      <Group gap="xs" wrap="nowrap">
        {pages > 1 && <Pagination size="xs" total={pages} value={page} onChange={setPage} siblings={1} boundaries={1} />}
        <Select
          size="xs"
          w={112}
          value={size}
          onChange={(v) => v && setSize(v)}
          allowDeselect={false}
          data={SIZES.map((s) => ({ value: s, label: s === 'all' ? 'All' : `${s} / page` }))}
          aria-label="Rows per page"
          comboboxProps={{ position: 'top' }}
        />
      </Group>
    </Group>
  );
}

/** Page size for a list the server pages (limit / offset), kept in this browser. */
export function useServerPage(resetOn: unknown) {
  const [size, setSizeState] = useState(() => Number(localStorage.getItem(SERVER_SIZE_KEY) ?? 50) || 50);
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [resetOn, size]);
  const setSize = (v: number) => {
    localStorage.setItem(SERVER_SIZE_KEY, String(v));
    setSizeState(v);
  };
  return { size, page, setPage, setSize, offset: (page - 1) * size };
}

/** The footer of a list the server pages: "1–50 of 262,008 logs", pages, rows per page. `total` null = still counting. */
export function PageFooter({ sp, total, shown, noun, children }: { sp: ReturnType<typeof useServerPage>; total: number | null; shown: number; noun: string; children?: ReactNode }) {
  const pages = total != null ? Math.max(1, Math.ceil(total / sp.size)) : sp.page + (shown === sp.size ? 1 : 0);
  const from = sp.offset;
  return (
    <Group className="table-foot" justify="space-between" wrap="nowrap" gap="md">
      <Text size="xs" c="dimmed" className="nowrap">
        {shown ? `${n(from + 1)}–${n(from + shown)} of ${total != null ? n(total) : '…'} ${noun}` : total === 0 || total == null ? `No ${noun}` : `Past the last page (${n(total)} ${noun})`}
      </Text>
      <Group gap="lg" wrap="nowrap" style={{ minWidth: 0, overflow: 'hidden' }}>
        {children}
      </Group>
      <Group gap="xs" wrap="nowrap">
        {pages > 1 && <Pagination size="xs" total={pages} value={sp.page} onChange={sp.setPage} siblings={1} boundaries={1} />}
        <Select
          size="xs"
          w={112}
          value={String(sp.size)}
          onChange={(v) => v && sp.setSize(Number(v))}
          allowDeselect={false}
          data={SERVER_SIZES.map((s) => ({ value: s, label: `${s} / page` }))}
          aria-label="Rows per page"
          comboboxProps={{ position: 'top' }}
        />
      </Group>
    </Group>
  );
}

/** The footer of a list the server sends by cursor: how many are loaded, and the next page. */
export function MoreFooter({ count, noun, hasMore, loading, onMore, children }: { count: number; noun: string; hasMore: boolean; loading: boolean; onMore: () => void; children?: ReactNode }) {
  return (
    <Group className="table-foot" justify="space-between" wrap="nowrap" gap="md">
      <Text size="xs" c="dimmed" className="nowrap">
        {count ? `${n(count)}${hasMore ? '+' : ''} ${plural(count, noun)}` : `No ${noun}`}
      </Text>
      <Group gap="lg" wrap="nowrap" style={{ minWidth: 0, overflow: 'hidden' }}>
        {children}
      </Group>
      {hasMore ? (
        <Button size="compact-xs" variant="default" onClick={onMore} loading={loading}>
          Load more
        </Button>
      ) : (
        <span />
      )}
    </Group>
  );
}
