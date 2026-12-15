import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { can, useStaff } from '../../auth/session.ts';
import { defineAction, useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { SortableList } from '../../domain/Sortable.tsx';
import { money } from '../../lib/format.ts';
import { Button, IconButton } from '../../ui/button.tsx';
import { Field, MoneyInput, Switch, TextField } from '../../ui/fields.tsx';
import { Badge, Card, EmptyState, ErrorState, InlineAlert, PageHeader, Skeleton } from '../../ui/layout.tsx';
import { Dialog } from '../../ui/overlay.tsx';

interface Area {
  id: number;
  name: string;
  fee_cents: number;
  is_active: boolean;
  sort_order: number;
}
interface AreaBody {
  name: string;
  feeCents: number;
  isActive: boolean;
}

const keys = () => [qk.delivery, ['store-config']];
const saveArea = defineAction({
  id: 'delivery.saveArea',
  area: 'delivery',
  level: 'edit',
  describe: (i: { id?: number; body: AreaBody }) => `${i.id ? 'Update' : 'Add'} delivery area ${i.body.name} (${money(i.body.feeCents)})`,
  run: (i: { id?: number; body: AreaBody }) => (i.id ? api.patch<Area>(`/delivery-areas/${i.id}`, i.body) : api.post<Area>('/delivery-areas', i.body)),
  invalidates: () => keys(),
  success: (_o, i) => (i.id ? 'Area saved' : `${i.body.name} added`),
});
const reorderAreas = defineAction({
  id: 'delivery.reorder',
  area: 'delivery',
  level: 'edit',
  describe: () => 'Reorder delivery areas',
  run: (i: { ids: number[] }) => api.put('/delivery-areas/order', i).then(() => true),
  invalidates: () => keys(),
  success: false,
});

/** Areas with their fee. The free-delivery threshold lives in Settings (owner only). */
export default function DeliveryPage() {
  const me = useStaff();
  const canEdit = can(me, 'delivery', 'edit');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: qk.delivery, queryFn: ({ signal }) => api.get<{ items: Area[] }>('/delivery-areas', { signal }).then((r) => r.items), staleTime: 5 * 60_000 });
  const reorder = useAction(reorderAreas);
  const save = useAction(saveArea);
  const [editing, setEditing] = useState<Area | 'new' | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  /** Flips the switch at once and puts it back when the save fails. */
  async function toggle(a: Area, on: boolean) {
    const before = qc.getQueryData<Area[]>(qk.delivery);
    qc.setQueryData<Area[]>(qk.delivery, (list) => list?.map((x) => (x.id === a.id ? { ...x, is_active: on } : x)));
    setBusyId(a.id);
    const r = await save.run({ id: a.id, body: { name: a.name, feeCents: a.fee_cents, isActive: on } }, { silent: true });
    setBusyId(null);
    if (!r && before) qc.setQueryData(qk.delivery, before);
  }

  return (
    <>
      <PageHeader
        title="Delivery"
        description="Your delivery areas: customers pick one as their Region at checkout and pay its fee in cash. Without at least one active area nobody can check out. Drag to set the order of the list."
        actions={
          canEdit && (
            <Button icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
              Add area
            </Button>
          )
        }
      />
      {me.role === 'owner' && (
        <div className="mb-4">
          <InlineAlert tone="info">The free-delivery threshold is in Settings.</InlineAlert>
        </div>
      )}
      <Card padded={false}>
        {q.error ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data ? (
          <div className="space-y-2 p-5">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : !q.data.length ? (
          <EmptyState title="No delivery areas" description="Add at least one area, or customers cannot check out." />
        ) : (
          <SortableList
            items={q.data}
            disabled={!canEdit}
            className="divide-y divide-line"
            onReorder={(next) => {
              qc.setQueryData(qk.delivery, next);
              reorder.run({ ids: next.map((a) => a.id) }).then((r) => {
                  if (!r) void qc.invalidateQueries({ queryKey: qk.delivery });
                });
            }}
            render={(a, handle) => (
              <div className="flex items-center gap-2 px-3 py-2.5 sm:px-4">
                {handle}
                <span className="flex flex-1 items-center gap-2 font-medium">
                  {a.name} {!a.is_active && <Badge>Off</Badge>}
                </span>
                <span className="text-sm tabular">{a.fee_cents ? money(a.fee_cents) : 'Free'}</span>
                {canEdit && (
                  <>
                    {busyId === a.id && <span className="text-[12px] text-ink-3">Saving…</span>}
                    <Switch checked={a.is_active} ariaLabel={`${a.name} active`} disabled={busyId !== null} onChange={(on) => toggle(a, on)} />
                    <IconButton size="sm" label={`Edit ${a.name}`} onClick={() => setEditing(a)}>
                      <Pencil className="size-4" />
                    </IconButton>
                  </>
                )}
              </div>
            )}
          />
        )}
      </Card>
      {editing && <AreaDialog area={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function AreaDialog({ area, onClose }: { area: Area | null; onClose: () => void }) {
  const save = useAction(saveArea);
  const [name, setName] = useState(area?.name ?? '');
  const [fee, setFee] = useState<number | null>(area?.fee_cents ?? 0);
  const [active, setActive] = useState(area?.is_active ?? true);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={area ? `Edit ${area.name}` : 'Add delivery area'}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={save.pending}
            onClick={async () => {
              setError(null);
              if (!name.trim()) return setError('Enter the area name.');
              if (fee === null) return setError('Enter the fee (0 for free).');
              if (await save.run({ id: area?.id, body: { name: name.trim(), feeCents: fee, isActive: active } })) onClose();
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        <TextField label="Area" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Beirut" autoFocus />
        <Field label="Delivery fee" hint="0 = free delivery to this area">
          <MoneyInput value={fee} onChange={setFee} />
        </Field>
        <Switch checked={active} onChange={setActive} label="Available at checkout" />
      </div>
    </Dialog>
  );
}
