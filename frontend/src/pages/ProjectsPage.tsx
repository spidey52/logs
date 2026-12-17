// Projects: every project that sends logs, with its API key (the SDK sends it with each batch). New (?new=1) and edit
// (?edit=<id>) open a dialog; a key can be copied or replaced; a project can be removed with all its logs.
import { useState } from 'react';
import { ActionIcon, Badge, Button, Group, Menu, Modal, SegmentedControl, Stack, Switch, Text, TextInput, Textarea } from '@mantine/core';
import { IconDots, IconKey, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createProject, deleteProject, regenerateProjectKey, updateProject } from '../api/client';
import { EnvBadge } from '../badges';
import { useProjectWorkspace } from '../hooks/useProjectWorkspace';
import { qk } from '../lib/queryKeys';
import { TableFooter, usePaged } from '../TableFooter';
import type { Environment, Project } from '../types';
import { Copy, Filter, ListTable, Refresh, When, confirm, done, fail, type Col } from '../ui';
import { closeDialog, openDialog, setParams, useParams } from '../url';

const mask = (k: string) => (k.length > 12 ? `${k.slice(0, 6)}…${k.slice(-4)}` : k);

function ProjectModal({ project, onClose }: { project: Project | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(project?.name ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [environment, setEnvironment] = useState<Environment>(project?.environment ?? 'dev');
  const [isActive, setActive] = useState(project?.isActive ?? true);
  const save = useMutation({
    mutationFn: () =>
      project
        ? updateProject(project.id, { name: name.trim(), description: description.trim(), environment, isActive })
        : createProject({ name: name.trim(), description: description.trim() || undefined, environment }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.projects });
      done(project ? 'Project saved' : 'Project made; copy its key from the list');
      onClose();
    },
    onError: fail,
  });
  return (
    <Modal opened onClose={onClose} title={<Text fw={600}>{project ? `Edit ${project.name}` : 'New project'}</Text>} centered>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) save.mutate();
        }}
      >
        <Stack gap="sm">
          <TextInput label="Name" value={name} onChange={(e) => setName(e.currentTarget.value)} required data-autofocus />
          <Textarea label="Description" value={description} onChange={(e) => setDescription(e.currentTarget.value)} autosize minRows={2} />
          <div>
            <Text size="sm" fw={500} mb={4}>
              Environment
            </Text>
            <SegmentedControl
              data={[
                { value: 'dev', label: 'Dev' },
                { value: 'production', label: 'Production' },
              ]}
              value={environment}
              onChange={(v) => setEnvironment(v as Environment)}
            />
          </div>
          {project && <Switch label="Takes logs" description="Off: the API turns batches with this key away" checked={isActive} onChange={(e) => setActive(e.currentTarget.checked)} />}
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending} disabled={!name.trim()}>
              {project ? 'Save' : 'Make the project'}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

export function ProjectsPage() {
  const { projects, isFetching, refreshProjects, selected, setSelected } = useProjectWorkspace();
  const qc = useQueryClient();
  const s = useParams();
  const q = (s.q ?? '').trim().toLowerCase();
  const rows = projects.filter((p) => !q || `${p.name} ${p.description} ${p.environment}`.toLowerCase().includes(q));
  const paged = usePaged(rows, q);
  const editing = s.edit ? (projects.find((p) => p.id === s.edit) ?? null) : null;

  const regen = async (p: Project) => {
    const ok = await confirm({ title: `New key for ${p.name}?`, body: 'The old key stops working at once: every service that sends logs with it must get the new one.', label: 'Make a new key', danger: true });
    if (!ok) return;
    try {
      await regenerateProjectKey(p.id);
      await qc.invalidateQueries({ queryKey: qk.projects });
      done('New key made; copy it from the list');
    } catch (e) {
      fail(e);
    }
  };
  const remove = async (p: Project) => {
    const ok = await confirm({ title: `Delete ${p.name}?`, body: 'The project and all its logs and callers go for good. This cannot be undone.', label: 'Delete', danger: true });
    if (!ok) return;
    try {
      await deleteProject(p.id);
      if (selected?.id === p.id) setSelected(null);
      await qc.invalidateQueries({ queryKey: qk.projects });
      done(`${p.name} deleted`);
    } catch (e) {
      fail(e);
    }
  };

  const cols: Col<Project>[] = [
    {
      key: 'name',
      label: 'Project',
      cell: (p) => (
        <div style={{ minWidth: 0 }}>
          <Group gap={6} wrap="nowrap">
            <Text size="sm" fw={600} truncate>
              {p.name}
            </Text>
            {selected?.id === p.id && (
              <Badge size="xs" variant="light">
                looking at
              </Badge>
            )}
          </Group>
          {p.description && (
            <Text size="xs" c="dimmed" truncate>
              {p.description}
            </Text>
          )}
        </div>
      ),
    },
    { key: 'env', label: 'Environment', w: 120, cell: (p) => <EnvBadge env={p.environment} /> },
    { key: 'active', label: 'Takes logs', w: 100, cell: (p) => (p.isActive ? <Badge size="sm" color="teal" variant="light">yes</Badge> : <Badge size="sm" color="gray" variant="light">off</Badge>) },
    {
      key: 'key',
      label: 'API key',
      w: 200,
      cell: (p) => (
        <Group gap={4} wrap="nowrap">
          <span className="mono">{mask(p.apiKey)}</span>
          <Copy value={p.apiKey} label="Copy the API key" />
        </Group>
      ),
    },
    { key: 'at', label: 'Made', w: 150, cell: (p) => <When t={p.createdAt} dim /> },
    {
      key: 'act',
      label: '',
      w: 44,
      cell: (p) => (
        <Menu position="bottom-end" withinPortal>
          <Menu.Target>
            <ActionIcon variant="subtle" color="gray" aria-label={`More for ${p.name}`}>
              <IconDots size={16} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => openDialog({ edit: p.id })}>
              Edit
            </Menu.Item>
            <Menu.Item leftSection={<IconKey size={14} />} onClick={() => void regen(p)}>
              Make a new key
            </Menu.Item>
            <Menu.Divider />
            <Menu.Item color="red" leftSection={<IconTrash size={14} />} onClick={() => void remove(p)}>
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
        <div className="toolbar-title">Projects</div>
        <div style={{ flex: 1 }} />
        <Filter q={s.q ?? ''} setQ={(v) => setParams({ q: v || null })} placeholder="Find a project" w={200} />
        <Refresh loading={isFetching} at={qc.getQueryState(qk.projects)?.dataUpdatedAt} onClick={() => void refreshProjects()} />
        <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => openDialog({ new: '1' })}>
          New project
        </Button>
      </Group>
      <ListTable
        cols={cols}
        rows={paged.rows}
        rowKey={(p) => p.id}
        onRow={(p) => setSelected(p)}
        rowLabel={(p) => `Look at ${p.name}`}
        empty={q ? 'No project matches.' : 'No projects yet.'}
        footer={
          <TableFooter paged={paged} noun="projects">
            <Text size="xs" c="dimmed" className="nowrap">
              a row makes it the project every page looks at
            </Text>
          </TableFooter>
        }
      />
      {(s.new === '1' || editing) && <ProjectModal key={editing?.id ?? 'new'} project={editing} onClose={() => closeDialog({ new: null, edit: null })} />}
    </div>
  );
}
