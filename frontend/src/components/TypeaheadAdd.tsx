// A search box that adds what is picked (a caller, a skip pattern) and empties again. Matches load from the server as
// you type. Its list opens inside the box's own popover, so picking does not close the Filters panel.
import { useEffect, useRef, useState } from 'react';
import { Autocomplete, Loader, Text } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';

export type Option = { value: string; label: string; description?: string };

export function TypeaheadAdd({
  placeholder,
  load,
  exclude,
  onPick,
  mono,
}: {
  placeholder: string;
  load: (q: string) => Promise<Option[]>;
  exclude?: Set<string>;
  onPick: (o: Option) => void;
  mono?: boolean;
}) {
  const [q, setQ] = useState('');
  const [opts, setOpts] = useState<Option[]>([]);
  const [loading, setLoading] = useState(false);
  const [focused, setFocused] = useState(false);
  const gen = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (!focused) return;
    const my = ++gen.current;
    setLoading(true);
    const t = setTimeout(() => {
      loadRef
        .current(q)
        .then((r) => my === gen.current && setOpts(r))
        .catch(() => my === gen.current && setOpts([]))
        .finally(() => my === gen.current && setLoading(false));
    }, 250);
    return () => clearTimeout(t);
  }, [q, focused]);

  const shown = opts.filter((o) => !exclude?.has(o.value));
  const byValue = new Map(shown.map((o) => [o.value, o]));

  return (
    <Autocomplete
      size="xs"
      placeholder={placeholder}
      aria-label={placeholder}
      value={q}
      onChange={setQ}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      data={shown.map((o) => ({ value: o.value, label: o.label }))}
      filter={({ options }) => options}
      limit={60}
      selectFirstOptionOnChange
      leftSection={<IconSearch size={14} />}
      rightSection={loading ? <Loader size={12} /> : null}
      classNames={mono ? { input: 'mono' } : undefined}
      comboboxProps={{ withinPortal: false, shadow: 'md' }}
      maxDropdownHeight={240}
      // Enter adds the picked match; it never applies the whole panel
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.preventDefault();
      }}
      onOptionSubmit={(v) => {
        const o = byValue.get(v);
        if (o) onPick(o);
        // Mantine puts the label in the box after this call; empty it after that
        setTimeout(() => setQ(''), 0);
      }}
      renderOption={({ option }) => {
        const o = byValue.get(option.value);
        return (
          <div style={{ minWidth: 0 }}>
            <Text size="sm" className={mono ? 'mono' : undefined} truncate>
              {o?.label ?? option.value}
            </Text>
            {o?.description && (
              <Text size="xs" c="dimmed" truncate>
                {o.description}
              </Text>
            )}
          </div>
        );
      }}
    />
  );
}
