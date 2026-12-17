// Callers of the picked project: who sends requests (the SDK sends a caller identifier with each one, and the caller is
// made then; there is no "add" here). Find by name or identifier (?q, on the server), 100 at a time; edit (?edit=<id>)
// the name, email and metadata, or delete a stale one. A row opens that caller's logs for today.
import { useMemo, useState } from 'react';
import { ActionIcon, Button, Group, Menu, Modal, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { IconDots, IconList, IconPencil, IconTrash } from '@tabler/icons-react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { deleteCaller, listCallers, updateCaller } from '../api/client';
import { useProjectWorkspace } from '../hooks/useProjectWorkspace';
import { logsLink } from '../lib/logsUrl';
import { qk } from '../lib/queryKeys';
import { MoreFooter } from '../TableFooter';
import type { Caller } from '../types';
import { Filter, ListTable, NoProject, Refresh, When, confirm, done, errText, fail, type Col } from '../ui';
import { closeDialog, goHref, openDialog, setParams, useParams } from '../url';

const PAGE = 100;

function CallerModal({ caller, onClose, onSaved }: { caller: Caller; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(caller.name);
  const [identifier, setIdentifier] = useState(caller.identifier);
  const [email, setEmail] = useState(caller.email ?? '');
  const [meta, setMeta] = useState(() => (caller.metadata && Object.keys(caller.metadata).length ? JSON.stringify(caller.metadata, null, 2) : ''));
  const metaError = useMemo(() => {
    if (!meta.trim()) return '';
    try {
      const v = JSON.parse(meta);
      return v && typeof v === 'object' && !Array.isArray(v) ? '' : 'Metadata is a JSON object: { … }';
    } catch {
      return 'Not valid JSON';
    }
  }, [meta]);
  const save = useMutation({
    mutationFn: () => updateCaller(caller.id, { name: name.trim(), identifier: identifier.trim(), email: email.trim() || null, metadata: meta.trim() ? JSON.parse(meta) : {} }),
    onSuccess: () => {
      done('Caller saved');
      onSaved();
      onClose();
    },
    onError: fail,
  });
  const ok = name.trim() && identifier.trim() && !metaError;
  return (
    <Modal opened onClose={onClose} title={<Text fw={600}>Edit caller</Text>} centered size="lg">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) save.mutate();
        }}
      >
        <Stack gap="sm">
          <TextInput label="Name" value={name} onChange={(e) => setName(e.currentTarget.value)} required data-autofocus />
          <TextInput label="Identifier" description="What the SDK sends; change it only if the services send the new one" classNames={{ input: 'mono' }} value={identifier} onChange={(e) => setIdentifier(e.currentTarget.value)} required />
          <TextInput label="Email" type="email" value={email} onChange={(e) => setEmail(e.currentTarget.value)} />
          <Textarea label="Metadata (JSON)" classNames={{ input: 'mono' }} autosize minRows={3} maxRows={12} value={meta} onChange={(e) => setMeta(e.currentTarget.value)} error={metaError || undefined} placeholder="{ }" />
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending} disabled={!ok}>
              Save
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

export function CallersPage() {
  const { selected } = useProjectWorkspace();
  const qc = useQueryClient();
  const s = useParams();
  const q = (s.q ?? '').trim();
  const listQ = useInfiniteQuery({
    queryKey: selected ? [...qk.callersInfinite(selected.id), q] : ['callers', 'infinite', '__none'],
    queryFn: ({ pageParam }) => listCallers({ projectId: selected!.id, limit: PAGE, cursor: pageParam || undefined, search: q || undefined, withCount: !pageParam }),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: !!selected,
  });
  const rows = useMemo(() => listQ.data?.pages.flatMap((p) => p.data) ?? [], [listQ.data]);
  const total = listQ.data?.pages[0]?.total ?? null;
  const editing = s.edit ? (rows.find((c) => c.id === s.edit) ?? null) : null;
  const reload = () => void qc.invalidateQueries({ queryKey: ['callers'] });

  if (!selected) return <NoProject />;

  const remove = async (c: Caller) => {
    const ok = await confirm({ title: `Delete ${c.name}?`, body: 'Its logs stay, without a caller. If the SDK sends this identifier again, the caller is made again.', label: 'Delete', danger: true });
    if (!ok) return;
    try {
      await deleteCaller(c.id);
      reload();
      done(`${c.name} deleted`);
    } catch (e) {
      fail(e);
    }
  };

  const cols: Col<Caller>[] = [
    { key: 'name', label: 'Name', cell: (c) => <Text size="sm" fw={500}>{c.name}</Text> },
    { key: 'id', label: 'Identifier', cell: (c) => <span className="mono">{c.identifier}</span> },
    { key: 'email', label: 'Email', cell: (c) => c.email ?? <span className="zero">—</span> },
    { key: 'meta', label: 'Metadata', cell: (c) => (c.metadata && Object.keys(c.metadata).length ? <Text size="xs" c="dimmed" className="mono" truncate maw={260}>{JSON.stringify(c.metadata)}</Text> : <span className="zero">—</span>) },
    { key: 'at', label: 'First seen', w: 150, cell: (c) => <When t={c.createdAt} dim /> },
    {
      key: 'act',
      label: '',
      w: 44,
      cell: (c) => (
        <Menu position="bottom-end" withinPortal>
          <Menu.Target>
            <ActionIcon variant="subtle" color="gray" aria-label={`More for ${c.name}`}>
              <IconDots size={16} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconList size={14} />} onClick={() => goHref(logsLink({ callerPicks: [c] }))}>
              Today's logs
            </Menu.Item>
            <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => openDialog({ edit: c.id })}>
              Edit
            </Menu.Item>
            <Menu.Divider />
            <Menu.Item color="red" leftSection={<IconTrash size={14} />} onClick={() => void remove(c)}>
              Delete
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      ),
    },
  ];

  return (
    <div className="page-fill">
      <Group gap="xs" className="toolbar">
        <div className="toolbar-title">Callers</div>
        <div style={{ flex: 1 }} />
        <Filter q={s.q ?? ''} setQ={(v) => setParams({ q: v || null })} placeholder="Find name or identifier" w={230} />
        <Refresh loading={listQ.isFetching} at={listQ.dataUpdatedAt} onClick={reload} />
      </Group>
      {listQ.error && <Text c="red" size="sm">{errText(listQ.error)}</Text>}
      <ListTable
        cols={cols}
        rows={rows}
        rowKey={(c) => c.id}
        onRow={(c) => goHref(logsLink({ callerPicks: [c] }))}
        rowLabel={(c) => `Open today's logs of ${c.name}`}
        dense
        empty={listQ.isLoading ? 'Loading…' : q ? 'No caller matches.' : 'No callers yet: they appear when requests carry a caller.'}
        footer={
          <MoreFooter count={rows.length} noun="callers" hasMore={!!listQ.hasNextPage} loading={listQ.isFetchingNextPage} onMore={() => void listQ.fetchNextPage()}>
            <Text size="xs" c="dimmed" className="nowrap">
              {total != null && total > rows.length ? `${total.toLocaleString('en-IN')} in all · ` : ''}
              made when the SDK sends a caller · a row opens today's logs
            </Text>
          </MoreFooter>
        }
      />
      {editing && <CallerModal key={editing.id} caller={editing} onClose={() => closeDialog({ edit: null })} onSaved={reload} />}
    </div>
  );
}
