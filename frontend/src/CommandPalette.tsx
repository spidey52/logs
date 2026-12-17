// ⌘K (Ctrl+K): one box to go anywhere. Pages, a project by name, a few actions, and what was typed as a log id, a
// trace id, a path or search text; type to narrow, ↑ ↓ to pick, Enter to open, Esc to close.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Group, Kbd, Modal, ScrollArea, Text, TextInput, UnstyledButton } from '@mantine/core';
import { IconFileSearch, IconGauge, IconHourglass, IconMoon, IconRoute, IconSearch, IconServer, IconTopologyStar } from '@tabler/icons-react';
import { useProjectWorkspace } from './hooks/useProjectWorkspace';
import { logsLink } from './lib/logsUrl';
import { PAGES } from './Shell';
import { go, goHref, setParams } from './url';

interface Item {
  id: string;
  group: string;
  label: string;
  sub?: string;
  icon: ReactNode;
  run: () => void;
}

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
export const CMD_KEY = isMac ? '⌘K' : 'Ctrl K';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function CommandPalette({ opened, onClose, onTheme }: { opened: boolean; onClose: () => void; onTheme: () => void }) {
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const { projects, selected, setSelected } = useProjectWorkspace();
  useEffect(() => {
    if (!opened) return;
    setQ('');
    setAt(0);
  }, [opened]);

  const items = useMemo<Item[]>(() => {
    const t = q.trim();
    const typed: Item[] = [];
    if (UUID.test(t)) {
      typed.push({ id: 'log', group: 'Typed', label: `Open log ${t}`, icon: <IconFileSearch size={16} />, run: () => setParams({ log: t }, true, true) });
      typed.push({ id: 'trace', group: 'Typed', label: `Logs of trace ${t}`, icon: <IconTopologyStar size={16} />, run: () => goHref(logsLink({ traceId: t })) });
    } else if (t.startsWith('/')) {
      typed.push({ id: 'exact', group: 'Typed', label: `Logs of endpoint ${t}`, icon: <IconRoute size={16} />, run: () => goHref(logsLink({ exactPath: t })) });
      typed.push({ id: 'path', group: 'Typed', label: `Logs whose path contains ${t}`, icon: <IconRoute size={16} />, run: () => goHref(logsLink({ pathContains: t })) });
    } else if (t) {
      typed.push({ id: 'search', group: 'Typed', label: `Search today's logs for "${t}"`, icon: <IconSearch size={16} />, run: () => goHref(logsLink({ search: t })) });
    }
    const out: Item[] = [
      ...PAGES.map((p) => ({ id: p.to, group: 'Pages', label: p.label, icon: <p.icon size={16} />, run: () => go(p.to) })),
      { id: 'slow1', group: 'Pages', label: 'API logs · slow today (≥ 1 s)', icon: <IconHourglass size={16} />, run: () => goHref(logsLink({ minMs: 1000 })) },
      { id: '5xx', group: 'Pages', label: 'API logs · server errors today (5xx)', icon: <IconGauge size={16} />, run: () => goHref(logsLink({ statusClass: '5xx' })) },
      { id: 'theme', group: 'Actions', label: 'Light or dark', icon: <IconMoon size={16} />, run: onTheme },
      ...projects
        .filter((p) => p.id !== selected?.id)
        .map((p) => ({ id: `p:${p.id}`, group: 'Switch project', label: p.name, sub: p.environment, icon: <IconServer size={16} />, run: () => setSelected(p) })),
    ];
    const words = t.toLowerCase().split(/\s+/).filter(Boolean);
    return [...out.filter((i) => words.every((w) => `${i.label} ${i.sub ?? ''} ${i.group}`.toLowerCase().includes(w))), ...typed];
  }, [q, projects, selected, setSelected, onTheme]);

  useEffect(() => setAt(0), [q]);
  useEffect(() => {
    list.current?.querySelector('.cmd-item.active')?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const run = (i: Item | undefined) => {
    if (!i) return;
    onClose();
    i.run();
  };

  let lastGroup = '';
  return (
    <Modal opened={opened} onClose={onClose} withCloseButton={false} size="lg" padding={0} yOffset="12vh" trapFocus>
      <TextInput
        size="md"
        variant="unstyled"
        px="md"
        py={6}
        leftSection={<IconSearch size={16} />}
        placeholder="Go to a page or a project; or type a log id, a trace id, a /path, search text…"
        value={q}
        onChange={(e) => setQ(e.currentTarget.value)}
        data-autofocus
        aria-label="Search"
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setAt((a) => Math.min(items.length - 1, a + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setAt((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            run(items[at]);
          }
        }}
        style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}
      />
      <ScrollArea.Autosize mah="55vh" p={6} viewportRef={list}>
        {!items.length && (
          <Text size="sm" c="dimmed" p="md" ta="center">
            Nothing matches.
          </Text>
        )}
        {items.map((i, n) => {
          const head = i.group !== lastGroup ? (lastGroup = i.group) : null;
          return (
            <div key={i.id}>
              {head && (
                <Text size="xs" c="dimmed" fw={600} px={10} pt={8} pb={2}>
                  {head}
                </Text>
              )}
              <UnstyledButton className={`cmd-item${n === at ? ' active' : ''}`} onMouseMove={() => setAt(n)} onClick={() => run(i)}>
                <Group gap={10} wrap="nowrap">
                  <span className="cmd-ic">{i.icon}</span>
                  <Text size="sm" style={{ flex: 1, minWidth: 0 }} truncate>
                    {i.label}
                  </Text>
                  {i.sub && (
                    <Text size="xs" c="dimmed" truncate maw="45%">
                      {i.sub}
                    </Text>
                  )}
                </Group>
              </UnstyledButton>
            </div>
          );
        })}
      </ScrollArea.Autosize>
      <Group gap="md" px="md" py={6} style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}>
        <Text size="xs" c="dimmed">
          <Kbd size="xs">↑</Kbd> <Kbd size="xs">↓</Kbd> pick · <Kbd size="xs">Enter</Kbd> open · <Kbd size="xs">Esc</Kbd> close
        </Text>
      </Group>
    </Modal>
  );
}
