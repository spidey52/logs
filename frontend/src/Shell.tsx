// The frame: a header (the project every page looks at, whether the API answers, ⌘K, light or dark), the sidebar with
// the pages, and the page itself. ?log=<id> on any page opens that log in the drawer.
import { useCallback, useEffect, useState } from 'react';
import { ActionIcon, AppShell, Burger, Button, Group, Kbd, NavLink, Paper, Select, Text, Title, Tooltip, UnstyledButton, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import { useDisclosure, useMediaQuery } from '@mantine/hooks';
import { IconDashboard, IconGauge, IconList, IconMoon, IconSearch, IconServer, IconSun, IconUserSearch, IconUsers } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { healthCheck } from './api/client';
import { ProjectWorkspaceSync } from './components/ProjectWorkspaceSync';
import { LogDrawer } from './components/LogDrawer';
import { useProjectWorkspace } from './hooks/useProjectWorkspace';
import { qk } from './lib/queryKeys';
import { CMD_KEY, CommandPalette } from './CommandPalette';
import { closeDialog, escGoesBack, useParam } from './url';

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="7" fill="#2a78d6" />
      <path d="M8 10h16M8 16h11M8 22h14" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

export const PAGES = [
  { to: '/', label: 'Overview', icon: IconDashboard },
  { to: '/logs', label: 'API logs', icon: IconList },
  { to: '/caller-logs', label: 'Caller logs', icon: IconUserSearch },
  { to: '/slow', label: 'Slow requests', icon: IconGauge },
  { to: '/projects', label: 'Projects', icon: IconServer },
  { to: '/callers', label: 'Callers', icon: IconUsers },
] as const;

const isOn = (path: string, to: string) => (to === '/' ? path === '/' : path === to || path.startsWith(to + '/'));

/** The project every page looks at, in the header. */
function ProjectPick() {
  const { projects, selected, setSelected, isLoading } = useProjectWorkspace();
  return (
    <Select
      size="xs"
      w={230}
      placeholder={isLoading ? 'Loading projects…' : 'Pick a project'}
      data={projects.map((p) => ({ value: p.id, label: `${p.name} · ${p.environment}` }))}
      value={selected?.id ?? null}
      onChange={(id) => setSelected(projects.find((p) => p.id === id) ?? null)}
      allowDeselect={false}
      searchable
      nothingFoundMessage="No such project"
      aria-label="Project"
      disabled={!projects.length}
    />
  );
}

/** A dot: green while the API answers its health check (every 30 s). */
function ApiStatus() {
  const health = useQuery({ queryKey: qk.health, queryFn: healthCheck, refetchInterval: 30_000 });
  const state = health.isLoading ? 'checking' : health.data ? 'online' : 'offline';
  const color = state === 'online' ? 'var(--al-good)' : state === 'offline' ? 'var(--al-bad)' : 'var(--mantine-color-dimmed)';
  return (
    <Tooltip label={state === 'online' ? 'The API answers' : state === 'offline' ? 'The API does not answer' : 'Checking the API…'}>
      <Group gap={6} wrap="nowrap" visibleFrom="sm">
        <span className="dot" style={{ background: color }} />
        <Text size="xs" c="dimmed" className="nowrap">
          API {state}
        </Text>
      </Group>
    </Tooltip>
  );
}

export function Shell() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [nav, { toggle: toggleNav, close: closeNav }] = useDisclosure(false);
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme('light');
  const [cmdOpen, setCmdOpen] = useState(false);
  const [logId] = useParam('log');
  const { selected } = useProjectWorkspace();
  const toggleTheme = useCallback(() => setColorScheme(scheme === 'dark' ? 'light' : 'dark'), [scheme, setColorScheme]);

  useEffect(() => escGoesBack(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // between a phone and a wide screen the sidebar is icons only, so the page keeps its room
  const slim = useMediaQuery('(min-width: 48em) and (max-width: 74.99em)') ?? false;

  return (
    <AppShell header={{ height: 52 }} navbar={{ width: { base: 200, sm: 64, lg: 200 }, breakpoint: 'sm', collapsed: { mobile: !nav } }} padding="md">
      <ProjectWorkspaceSync />
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="md" wrap="nowrap" style={{ minWidth: 0 }}>
            <Burger opened={nav} onClick={toggleNav} hiddenFrom="sm" size="sm" aria-label="Pages" />
            <Link to="/" style={{ color: 'inherit', textDecoration: 'none' }}>
              <Group gap={8} wrap="nowrap">
                <Logo />
                <Title order={4} className="nowrap">
                  API Logs
                </Title>
              </Group>
            </Link>
            <ProjectPick />
          </Group>
          <Group gap="xs" wrap="nowrap">
            <ApiStatus />
            <UnstyledButton className="cmd-hint" onClick={() => setCmdOpen(true)} aria-label="Search" title="Go to a page or a project, open a log or a trace">
              <IconSearch size={14} />
              <Kbd size="xs">{CMD_KEY}</Kbd>
            </UnstyledButton>
            <Tooltip label={scheme === 'dark' ? 'Light mode' : 'Dark mode'}>
              <ActionIcon variant="default" aria-label="Light or dark" onClick={toggleTheme}>
                {scheme === 'dark' ? <IconSun size={16} /> : <IconMoon size={16} />}
              </ActionIcon>
            </Tooltip>
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar p="sm">
        {PAGES.map((p) => (
          <Tooltip key={p.to} label={p.label} position="right" disabled={!slim}>
            <NavLink
              component={Link}
              to={p.to}
              label={slim ? undefined : p.label}
              aria-label={p.label}
              leftSection={<p.icon size={18} stroke={1.6} />}
              active={isOn(path, p.to)}
              onClick={closeNav}
              style={{ borderRadius: 6 }}
            />
          </Tooltip>
        ))}
      </AppShell.Navbar>

      <CommandPalette opened={cmdOpen} onClose={() => setCmdOpen(false)} onTheme={toggleTheme} />
      <AppShell.Main className="main-fill">
        <Outlet />
      </AppShell.Main>
      {selected && logId && <LogDrawer project={selected} id={logId} onClose={() => closeDialog({ log: null })} />}
    </AppShell>
  );
}

export function NotFound() {
  return (
    <Paper withBorder radius="md" p="lg">
      <Title order={2} fz={16} mb={4}>
        No such page
      </Title>
      <Text c="dimmed" fz={13} mb="sm">
        API Logs has Overview, API logs, Caller logs, Slow requests, Projects and Callers.
      </Text>
      <Button component={Link} to="/" size="xs" variant="default">
        Go to the overview
      </Button>
    </Paper>
  );
}
