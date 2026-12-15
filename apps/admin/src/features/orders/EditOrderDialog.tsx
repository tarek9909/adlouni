import { Minus, Plus, Trash2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { can, useStaff } from '../../auth/session.ts';
import { useAction } from '../../data/actions.ts';
import { api, errorMessage } from '../../data/api.ts';
import { ProductPicker } from '../../domain/ProductPicker.tsx';
import { useStoreConfig } from '../../domain/storeConfig.ts';
import { money } from '../../lib/format.ts';
import { Button, IconButton } from '../../ui/button.tsx';
import { Field, Select, TextArea, TextField } from '../../ui/fields.tsx';
import { InlineAlert } from '../../ui/layout.tsx';
import { Dialog } from '../../ui/overlay.tsx';
import { editOrder, type EditPreview } from './actions.ts';
import type { OrderDetail, OrderItem } from './types.ts';

interface Line {
  key: string;
  /** the order line this came from; absent for lines added in this dialog */
  orderItemId?: number;
  productId: number;
  colourId: number | null;
  sizeId: number;
  qty: number;
  title: string;
  variant: string;
  unitCents: number;
}

const PARTS = [
  ['street', 'Street', 150],
  ['building', 'Building', 100],
  ['floor', 'Floor', 30],
  ['referencePoint', 'Reference point', 150],
] as const;

/** Edit before shipping: quantities, lines, address and region. The server re-prices with today's prices. */
export function EditOrderDialog({ order, etag, onClose }: { order: OrderDetail; etag: string | null; onClose: () => void }) {
  const me = useStaff();
  const cfg = useStoreConfig();
  const edit = useAction(editOrder);
  // a line whose colour was deleted can't be re-priced: it stays as it is unless the staff member removes it
  const isOrphan = (i: OrderItem) => i.colour_id === null && i.colour_snapshot !== '';
  const orphans = useMemo(() => order.items.filter(isOrphan), [order.items]);
  const [removed, setRemoved] = useState<number[]>([]);
  const initial = useMemo<Line[]>(
    () =>
      order.items
        .filter((i) => !isOrphan(i))
        .map((i) => ({ key: `i${i.id}`, orderItemId: i.id, productId: i.product_id, colourId: i.colour_id, sizeId: i.size_id, qty: i.qty, title: i.title_snapshot, variant: i.colour_snapshot ? `${i.colour_snapshot} · ${i.size_snapshot}` : i.size_snapshot, unitCents: i.unit_price_cents })),
    [order.items],
  );
  const [lines, setLines] = useState<Line[]>(initial);
  const before = { street: order.street ?? '', building: order.building ?? '', floor: order.floor ?? '', referencePoint: order.reference_point ?? '' };
  // an order placed before the address had parts: its old text stays unless all four parts are filled in
  const legacy = order.street === null;
  const [parts, setParts] = useState(before);
  const [note, setNote] = useState(order.note ?? '');
  const [areaId, setAreaId] = useState(order.area_id);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const linesChanged = JSON.stringify(lines.map((l) => [l.orderItemId ?? null, l.productId, l.colourId, l.sizeId, l.qty])) !== JSON.stringify(initial.map((l) => [l.orderItemId ?? null, l.productId, l.colourId, l.sizeId, l.qty]));
  const trimmed = { street: parts.street.trim(), building: parts.building.trim(), floor: parts.floor.trim(), referencePoint: parts.referencePoint.trim() };
  const partsChanged = (Object.keys(trimmed) as (keyof typeof trimmed)[]).some((k) => trimmed[k] !== before[k]);
  const partsTouched = !legacy || Object.values(trimmed).some(Boolean);
  const changed = linesChanged || removed.length > 0 || partsChanged || (note.trim() || null) !== order.note || areaId !== order.area_id;
  const estimate = lines.reduce((a, l) => a + l.qty * l.unitCents, 0);
  const area = cfg.data?.deliveryAreas.find((a) => a.id === areaId);

  // what the server would do with the lines and the region: sent as a dry run, shown before Save
  const pricing = useMemo(() => {
    const b: { items?: { orderItemId?: number; productId: number; colourId: number | null; sizeId: number; qty: number }[]; remove?: number[]; areaId?: number } = {};
    if (linesChanged) b.items = lines.map(({ orderItemId, productId, colourId, sizeId, qty }) => ({ ...(orderItemId ? { orderItemId } : {}), productId, colourId, sizeId, qty }));
    if (removed.length) b.remove = removed;
    if (areaId !== order.area_id) b.areaId = areaId;
    return b;
  }, [lines, linesChanged, removed, areaId, order.area_id]);
  const wantsPreview = lines.length > 0 && Object.keys(pricing).length > 0;
  const [settled, setSettled] = useState('');
  const pricingKey = JSON.stringify(pricing);
  useEffect(() => {
    const t = setTimeout(() => setSettled(pricingKey), 350);
    return () => clearTimeout(t);
  }, [pricingKey]);
  const preview = useQuery({
    queryKey: ['order-edit-preview', order.id, settled],
    queryFn: ({ signal }) => api.patch<EditPreview>(`/orders/${order.id}`, { ...JSON.parse(settled), dryRun: true }, { signal }),
    enabled: wantsPreview && settled === pricingKey,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const previewing = wantsPreview && (settled !== pricingKey || preview.isFetching);
  const dry = wantsPreview && settled === pricingKey && !preview.isFetching ? preview.data : undefined;

  async function save() {
    setError(null);
    if (!lines.length) return setError('An order needs at least one item. Cancel the order instead.');
    if (partsChanged && partsTouched) {
      const missing = PARTS.filter(([k]) => !trimmed[k]).map(([, label]) => label.toLowerCase());
      if (missing.length) return setError(`Enter the ${missing.join(', ')}.`);
    }
    const body: Parameters<typeof edit.run>[0] = { id: order.id, etag };
    if (pricing.items) body.items = pricing.items;
    if (pricing.remove) body.remove = pricing.remove;
    if (partsChanged && partsTouched) Object.assign(body, trimmed);
    if ((note.trim() || null) !== order.note) body.note = note.trim() || null;
    if (areaId !== order.area_id) body.areaId = areaId;
    const r = await edit.run(body, { onError: (e) => setError(errorMessage(e)) });
    if (r) onClose();
  }

  return (
    <>
      <Dialog
        open
        onOpenChange={(v) => !v && onClose()}
        title={`Edit ${order.number}`}
        description="Changing items re-prices the whole order with today's prices and promotions."
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button loading={edit.pending} disabled={!changed || previewing} onClick={save}>
              Save changes
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-[13px] font-medium">Items</p>
              {can(me, 'orders', 'edit') && (
                <Button size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => setPicking(true)}>
                  Add item
                </Button>
              )}
            </div>
            <ul className="divide-y divide-line rounded-sm border border-line">
              {lines.map((l) => (
                <li key={l.key} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{l.title}</p>
                    <p className="text-[12px] text-ink-3">
                      {l.variant} · {money(l.unitCents)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <IconButton size="sm" label="One less" disabled={l.qty <= 1} onClick={() => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, qty: x.qty - 1 } : x)))}>
                      <Minus className="size-4" />
                    </IconButton>
                    <span className="w-6 text-center text-sm tabular" aria-label="Quantity">
                      {l.qty}
                    </span>
                    <IconButton size="sm" label="One more" disabled={l.qty >= 100} onClick={() => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, qty: x.qty + 1 } : x)))}>
                      <Plus className="size-4" />
                    </IconButton>
                    <IconButton size="sm" label="Remove item" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                      <Trash2 className="size-4" />
                    </IconButton>
                  </div>
                </li>
              ))}
              {orphans.map((i) => {
                const gone = removed.includes(i.id);
                return (
                  <li key={`o${i.id}`} className="flex items-center gap-3 bg-muted/50 px-3 py-2" data-testid="fixed-line">
                    <div className="min-w-0 flex-1">
                      <p className={`truncate text-sm font-medium ${gone ? 'line-through' : ''}`}>
                        {i.title_snapshot} <span className="font-normal text-ink-2">× {i.qty}</span>
                      </p>
                      <p className="text-[12px] text-ink-3">
                        {i.colour_snapshot} · {i.size_snapshot} · {money(i.unit_price_cents)} each. {gone ? 'This line will be removed.' : 'This line stays as it is unless you remove it.'}
                      </p>
                    </div>
                    {gone ? (
                      <Button size="sm" variant="outline" onClick={() => setRemoved((r) => r.filter((x) => x !== i.id))}>
                        Keep it
                      </Button>
                    ) : (
                      <Button size="sm" variant="outline" icon={<Trash2 className="size-4" />} onClick={() => setRemoved((r) => [...r, i.id])}>
                        Remove
                      </Button>
                    )}
                  </li>
                );
              })}
              {!lines.length && !orphans.length && <li className="px-3 py-4 text-center text-[13px] text-ink-3">No items</li>}
            </ul>
            {dry && (
              <div className="mt-2" aria-live="polite">
                {dry.codeRemoved && (
                  <InlineAlert tone="warn">
                    Code {dry.codeRemoved.code} will be removed: {dry.codeRemoved.reason.replace(/\.?$/, '.')} Cash to collect: {money(dry.previousTotalCents)} → {money(dry.totalCents)}
                  </InlineAlert>
                )}
                {!dry.codeRemoved && (
                  <p className="text-right text-[13px] font-medium tabular">
                    Cash to collect: {money(dry.previousTotalCents)}
                    {dry.totalCents !== dry.previousTotalCents && <> → {money(dry.totalCents)}</>}
                  </p>
                )}
              </div>
            )}
            {previewing && <p className="mt-2 text-right text-[12px] text-ink-3">Checking the new total…</p>}
            {preview.error && !previewing && <p className="mt-2 text-right text-[12px] text-danger">{errorMessage(preview.error)}</p>}
            <p className="mt-2 text-right text-[12px] text-ink-3">
              Items about {money(estimate)} before codes{area ? ` · delivery ${area.fee_cents ? money(area.fee_cents) : 'free'}` : ''}. The exact total is checked before you save.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Region (delivery area)">
              <Select value={areaId} onChange={(e) => setAreaId(Number(e.target.value))} disabled={!cfg.data}>
                {!cfg.data?.deliveryAreas.some((a) => a.id === order.area_id) && <option value={order.area_id}>{order.area_name}</option>}
                {cfg.data?.deliveryAreas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.fee_cents ? money(a.fee_cents) : 'free'})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Note" optional>
              <TextArea className="min-h-10" rows={1} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
          {legacy && (
            <InlineAlert tone="info">
              Address given at checkout: <span className="font-medium">{order.address}</span>. To change it, fill in all four fields below.
            </InlineAlert>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            {PARTS.map(([k, label, max]) => (
              <TextField key={k} label={label} value={parts[k]} maxLength={max} onChange={(e) => setParts((p) => ({ ...p, [k]: e.target.value }))} invalid={partsTouched && !trimmed[k]} />
            ))}
          </div>
        </div>
      </Dialog>
      <ProductPicker
        open={picking}
        onOpenChange={setPicking}
        onPick={(p) =>
          setLines((ls) => {
            const same = ls.find((x) => x.productId === p.productId && x.colourId === p.colourId && x.sizeId === p.sizeId);
            if (same) return ls.map((x) => (x === same ? { ...x, qty: Math.min(100, x.qty + p.qty) } : x));
            return [...ls, { key: `n${Date.now()}`, productId: p.productId, colourId: p.colourId, sizeId: p.sizeId, qty: p.qty, title: p.title, variant: p.colour ? `${p.colour} · ${p.size}` : p.size, unitCents: p.priceCents }];
          })
        }
      />
    </>
  );
}
