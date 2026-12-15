import { useQuery } from '@tanstack/react-query';
import { Bot, Unplug } from 'lucide-react';
import { useState } from 'react';
import { defineAction, useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { dateTime, relative } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { Badge, Card, ErrorState, Skeleton } from '../../ui/layout.tsx';
import { ConfirmDialog } from '../../ui/overlay.tsx';

interface Connection {
  id: number;
  app: string;
  kind: 'oauth' | 'server_token';
  staff: { id: number; name: string; email: string };
  connectedAt: string;
  lastUsedAt: string | null;
}
const key = ['assistant-connections'] as const;

const revokeConnection = defineAction({
  id: 'settings.assistantRevoke',
  area: 'owner',
  level: 'edit',
  describe: (i: { id: number; app: string }) => `End the assistant connection “${i.app}”`,
  run: (i: { id: number; app: string }) => api.post(`/assistant-connections/${i.id}/revoke`, {}).then(() => true),
  invalidates: () => [key],
  success: (_o, i) => `${i.app} can no longer use the store`,
});

/**
 * Settings → Assistant connections: the apps that run the store through the assistant (claude.ai,
 * the Claude phone app, Claude Code), who approved each one and when it was last used.
 * Ending one stops it at once; the app has to sign in again.
 */
export function AssistantCard() {
  const q = useQuery({ queryKey: key, queryFn: ({ signal }) => api.get<{ items: Connection[] }>('/assistant-connections', { signal }) });
  const revoke = useAction(revokeConnection);
  const [ending, setEnding] = useState<Connection | null>(null);
  const items = q.data?.items ?? [];

  return (
    <Card
      title={
        <span className="flex items-center gap-2" id="assistant">
          <Bot className="size-4" /> Assistant connections
        </span>
      }
      actions={<Badge tone={items.length ? 'ok' : 'neutral'}>{items.length ? `${items.length} connected` : 'None'}</Badge>}
    >
      {q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Skeleton className="h-24" />
      ) : !items.length ? (
        <p className="text-sm text-ink-2">
          No app is connected. Only the owner can connect the assistant for now: add this store as a connector in claude.ai and sign in with your own dashboard email and password when it asks. Staff accounts cannot connect it.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <p className="font-medium">{c.app}</p>
                <p className="text-[13px] text-ink-2">
                  {c.kind === 'server_token' ? 'Server access token, acting as ' : 'Acting as '}
                  {c.staff.name} ({c.staff.email}) · connected {dateTime(c.connectedAt)} · {c.lastUsedAt ? <span title={dateTime(c.lastUsedAt)}>last used {relative(c.lastUsedAt)}</span> : 'not used yet'}
                </p>
              </div>
              <Button variant="outline" size="sm" icon={<Unplug className="size-4" />} onClick={() => setEnding(c)}>
                End
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={ending !== null}
        onOpenChange={(o) => !o && setEnding(null)}
        title={`End “${ending?.app ?? ''}”?`}
        description={
          ending?.kind === 'server_token'
            ? 'The access token in the server settings stops working at once, until it is replaced there with a new one.'
            : 'The app stops working with the store at once. To use it again, connect it and sign in again.'
        }
        confirmLabel="End connection"
        danger
        onConfirm={() => (ending ? revoke.run({ id: ending.id, app: ending.app }).then(Boolean) : Promise.resolve(false))}
      />
    </Card>
  );
}
