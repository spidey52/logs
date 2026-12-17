// The days a page looks at: one button ("Today", "10 – 16 Dec") that opens the common ranges and a calendar. Pick one
// day twice for that day, or two days for a range.
import { useEffect, useState } from 'react';
import { Button, Divider, Group, Popover, Stack } from '@mantine/core';
import { DatePicker } from '@mantine/dates';
import { IconCalendar } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { dayStr, rangeLabel, today } from './format';

const PRESETS: { label: string; range: () => [string, string] }[] = [
  { label: 'Today', range: () => [today(), today()] },
  { label: 'Yesterday', range: () => [dayStr(dayjs().subtract(1, 'day')), dayStr(dayjs().subtract(1, 'day'))] },
  { label: 'Last 7 days', range: () => [dayStr(dayjs().subtract(6, 'day')), today()] },
  { label: 'Last 14 days', range: () => [dayStr(dayjs().subtract(13, 'day')), today()] },
  { label: 'Last 30 days', range: () => [dayStr(dayjs().subtract(29, 'day')), today()] },
  { label: 'This month', range: () => [dayStr(dayjs().startOf('month')), today()] },
  { label: 'Last month', range: () => [dayStr(dayjs().subtract(1, 'month').startOf('month')), dayStr(dayjs().subtract(1, 'month').endOf('month'))] },
];

export function DateFilter({ from, to, onChange, w = 150 }: { from: string; to: string; onChange: (from: string, to: string) => void; w?: number }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<[string | null, string | null]>([from, to]);
  useEffect(() => {
    if (open) setDraft([from, to]);
  }, [open, from, to]);
  const pick = (a: string, b: string) => {
    setOpen(false);
    onChange(a, b);
  };
  return (
    <Popover opened={open} onChange={setOpen} position="bottom-end" shadow="md" trapFocus>
      <Popover.Target>
        <Button size="xs" variant="default" leftSection={<IconCalendar size={14} />} w={w} onClick={() => setOpen((o) => !o)} styles={{ inner: { justifyContent: 'flex-start' } }} aria-label="Days">
          {rangeLabel(from, to)}
        </Button>
      </Popover.Target>
      <Popover.Dropdown p="xs">
        <Group align="flex-start" gap="xs" wrap="nowrap">
          <Stack gap={2} w={112}>
            {PRESETS.map((p) => {
              const [a, b] = p.range();
              const on = a === from && b === to;
              return (
                <Button key={p.label} size="compact-sm" variant={on ? 'light' : 'subtle'} color={on ? 'blue' : 'gray'} justify="flex-start" fw={on ? 600 : 400} onClick={() => pick(a, b)}>
                  {p.label}
                </Button>
              );
            })}
          </Stack>
          <Divider orientation="vertical" />
          <DatePicker
            type="range"
            allowSingleDateInRange
            size="sm"
            maxDate={today()}
            value={draft}
            defaultDate={to}
            onChange={(v) => {
              setDraft(v);
              const [a, b] = v;
              if (a && b) pick(a, b);
            }}
          />
        </Group>
      </Popover.Dropdown>
    </Popover>
  );
}
