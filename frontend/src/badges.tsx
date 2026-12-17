// The small coloured labels every list uses: method, status code, duration, environment.
import { Badge } from '@mantine/core';
import { fmtMs } from './format';

const METHOD: Record<string, string> = { GET: 'teal', POST: 'blue', PUT: 'orange', PATCH: 'violet', DELETE: 'red', HEAD: 'cyan', OPTIONS: 'gray' };

export const statusColor = (code: number) => (code >= 500 ? 'red' : code >= 400 ? 'orange' : code >= 300 ? 'cyan' : 'teal');
/** fast is green, then blue, orange, red at 1.5 s */
export const msColor = (ms: number) => (ms < 120 ? 'teal' : ms < 400 ? 'blue' : ms < 1500 ? 'orange' : 'red');

export function MethodBadge({ method }: { method: string }) {
  const m = method.toUpperCase();
  return (
    <Badge size="sm" variant="light" color={METHOD[m] ?? 'gray'} radius="sm" miw={58} style={{ letterSpacing: '0.03em' }}>
      {m}
    </Badge>
  );
}

export function StatusBadge({ code }: { code: number }) {
  return (
    <Badge size="sm" variant={code >= 400 ? 'filled' : 'light'} color={statusColor(code)} radius="sm" miw={44} style={{ fontVariantNumeric: 'tabular-nums' }}>
      {code}
    </Badge>
  );
}

export function MsBadge({ ms }: { ms: number }) {
  return (
    <Badge size="sm" variant="outline" color={msColor(ms)} radius="sm" style={{ fontVariantNumeric: 'tabular-nums' }}>
      {fmtMs(ms)}
    </Badge>
  );
}

export function EnvBadge({ env }: { env: string }) {
  return (
    <Badge size="sm" variant={env === 'production' ? 'filled' : 'light'} color={env === 'production' ? 'red' : 'blue'} radius="sm">
      {env}
    </Badge>
  );
}
