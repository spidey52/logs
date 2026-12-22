// Live mode: logs normally arrive about once a minute, in bulk. This makes the project's uploader send them every few
// seconds for the chosen minutes; it then goes back by itself (server: services/liveMode.ts). The uploader hears of it in
// the reply to its next upload, so until then the button says it is starting.
import { useEffect, useState } from 'react';
import { Button, Menu, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBolt, IconPlayerStop } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchLive, setLiveMinutes, type LiveState } from '../api/client';
import { qk } from '../lib/queryKeys';
import type { Project } from '../types';

const CHOICES = [5, 15, 30];

/** until: when live mode ends by this browser's clock, 0 = off */
type Live = { until: number; started: boolean };
const OFF: Live = { until: 0, started: false };
const toLive = (s: LiveState): Live => (s.msLeft > 0 ? { until: Date.now() + s.msLeft, started: s.started } : OFF);

export function useLive(project: Project | null | undefined): Live {
  const { data = OFF } = useQuery({
    queryKey: qk.live(project?.id ?? '__none'),
    queryFn: async () => toLive(await fetchLive(project!.apiKey, project!.environment)),
    enabled: !!project,
    // quick while waiting for the uploader; otherwise only because someone else may turn it on or off
    refetchInterval: (q) => (q.state.data?.until && !q.state.data.started ? 3_000 : 30_000),
  });
  const [, expire] = useState(0);
  useEffect(() => {
    const left = data.until - Date.now();
    if (left <= 0) return;
    const t = setTimeout(() => expire((n) => n + 1), left);
    return () => clearTimeout(t);
  }, [data.until]);
  return data.until > Date.now() ? data : OFF;
}

function TimeLeft({ until }: { until: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.ceil((until - now) / 1000));
  return <>{`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`}</>;
}

export function LiveButton({ project, live: { until, started } }: { project: Project; live: Live }) {
  const qc = useQueryClient();
  const set = useMutation({
    mutationFn: (minutes: number) => setLiveMinutes(project.apiKey, project.environment, minutes),
    onSuccess: (state) => qc.setQueryData(qk.live(project.id), toLive(state)),
    onError: (e) => notifications.show({ color: 'red', message: e.message }),
  });

  return (
    <Menu position="bottom-end" withArrow>
      <Menu.Target>
        <Button
          size="xs"
          variant={until ? 'light' : 'default'}
          color={until ? (started ? 'teal' : 'yellow') : undefined}
          leftSection={<IconBolt size={14} />}
          loading={set.isPending}
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {until && !started ? (
            'Starting…'
          ) : until ? (
            <span>
              Live <TimeLeft until={until} />
            </span>
          ) : (
            'Go live'
          )}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>
          <Text size="xs" maw={220}>
            {until && !started
              ? 'Waiting for the next upload, usually within a minute.'
              : 'Logs arrive in seconds instead of about a minute, then it turns off by itself.'}
          </Text>
        </Menu.Label>
        {CHOICES.map((m) => (
          <Menu.Item key={m} onClick={() => set.mutate(m)}>
            {until ? `${m} minutes from now` : `For ${m} minutes`}
          </Menu.Item>
        ))}
        {until > 0 && (
          <Menu.Item color="red" leftSection={<IconPlayerStop size={14} />} onClick={() => set.mutate(0)}>
            Stop now
          </Menu.Item>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}
