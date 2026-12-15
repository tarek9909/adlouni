import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { can, useStaff } from '../../auth/session.ts';
import { useAction } from '../../data/actions.ts';
import { ProductPicker, type PickedLine } from '../../domain/ProductPicker.tsx';
import { Button, IconButton } from '../../ui/button.tsx';
import { Checkbox, NumberInput, Segmented, TextField } from '../../ui/fields.tsx';
import { InlineAlert } from '../../ui/layout.tsx';
import { Dialog } from '../../ui/overlay.tsx';
import { errorMessage } from '../../data/api.ts';
import { recordReturn } from './actions.ts';
import type { OrderDetail } from './types.ts';

/** Adds a picked replacement to the list; the same product, colour and size becomes one line with the quantities added. */
export function mergeReplacement(list: PickedLine[], p: PickedLine): PickedLine[] {
  const same = list.find((x) => x.productId === p.productId && x.colourId === p.colourId && x.sizeId === p.sizeId);
  if (!same) return [...list, p];
  return list.map((x) => (x === same ? { ...x, qty: Math.min(100, x.qty + p.qty) } : x));
}

/** Units of a line that can still come back (ordered minus what earlier returns took). */
export const leftToReturn = (i: { qty: number; returnedQty?: number }) => Math.max(0, i.qty - (i.returnedQty ?? 0));

/** Partial or full return, or an exchange that creates a linked replacement order. */
export function ReturnDialog({ order, onClose }: { order: OrderDetail; onClose: () => void }) {
  const me = useStaff();
  const navigate = useNavigate();
  const ret = useAction(recordReturn);
  const [kind, setKind] = useState<'return' | 'exchange'>('return');
  const [reason, setReason] = useState('');
  const [qty, setQty] = useState<Record<number, number>>({});
  const [restock, setRestock] = useState<Record<number, boolean>>({});
  const [replacement, setReplacement] = useState<PickedLine[]>([]);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const items = order.items.filter((i) => Math.min(qty[i.id] ?? 0, leftToReturn(i)) > 0).map((i) => ({ orderItemId: i.id, qty: Math.min(qty[i.id]!, leftToReturn(i)), restock: restock[i.id] ?? true }));
  const ready = items.length > 0 && (kind === 'return' || replacement.length > 0);

  async function save() {
    setError(null);
    const r = await ret.run(
      { id: order.id, kind, reason: reason.trim() || undefined, items, replacement: kind === 'exchange' ? replacement.map(({ productId, colourId, sizeId, qty: q }) => ({ productId, colourId, sizeId, qty: q })) : undefined },
      { onFieldErrors: (i) => setError(i.map((x) => x.message).join(' ')), onError: (e) => setError(errorMessage(e)) },
    );
    if (r) {
      onClose();
      if (r.replacementOrderId) navigate(`/orders/${r.replacementOrderId}`);
    }
  }

  return (
    <>
      <Dialog
        open
        onOpenChange={(v) => !v && onClose()}
        title={`Return or exchange · ${order.number}`}
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button loading={ret.pending} disabled={!ready} onClick={save}>
              {kind === 'exchange' ? 'Record exchange' : 'Record return'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <Segmented
            ariaLabel="Kind"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'return', label: 'Return' },
              { value: 'exchange', label: 'Exchange' },
            ]}
          />
          <div>
            <p className="mb-2 text-[13px] font-medium">What is coming back?</p>
            <ul className="divide-y divide-line rounded-sm border border-line">
              {order.items.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{i.title_snapshot}</p>
                    <p className="text-[12px] text-ink-3">
                      {i.colour_snapshot ? `${i.colour_snapshot} · ` : ''}{i.size_snapshot} · ordered {i.qty}
                      {(i.returnedQty ?? 0) > 0 && <span className="text-warn"> · {i.returnedQty} already returned</span>}
                    </p>
                  </div>
                  <label className="flex items-center gap-2 text-[13px]">
                    Qty
                    <NumberInput aria-label={`Quantity returned of ${i.title_snapshot}`} className="h-9 w-16" value={qty[i.id] ?? 0} min={0} max={leftToReturn(i)} disabled={leftToReturn(i) === 0} onChange={(n) => setQty((q) => ({ ...q, [i.id]: n ?? 0 }))} />
                  </label>
                  <Checkbox label="Back in stock" checked={restock[i.id] ?? true} onChange={(v) => setRestock((r) => ({ ...r, [i.id]: v }))} disabled={!(qty[i.id] ?? 0) || leftToReturn(i) === 0} />
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-[12px] text-ink-3">Untick “Back in stock” for damaged items. Returning every item moves the order to Returned and disables its unused loyalty codes.</p>
          </div>
          {kind === 'exchange' && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[13px] font-medium">Replacement items</p>
                {can(me, 'orders', 'edit') && (
                  <Button size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => setPicking(true)}>
                    Add item
                  </Button>
                )}
              </div>
              <ul className="divide-y divide-line rounded-sm border border-line">
                {replacement.map((r, idx) => (
                  <li key={idx} className="flex items-center gap-3 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{r.title}</p>
                      <p className="text-[12px] text-ink-3">
                        {r.colour ? `${r.colour} · ` : ''}{r.size} · Qty {r.qty}
                      </p>
                    </div>
                    <IconButton size="sm" label="Remove" onClick={() => setReplacement((x) => x.filter((_, j) => j !== idx))}>
                      <Trash2 className="size-4" />
                    </IconButton>
                  </li>
                ))}
                {!replacement.length && <li className="px-3 py-4 text-center text-[13px] text-ink-3">Add what the customer receives instead. A free linked order is created for delivery.</li>}
              </ul>
            </div>
          )}
          <TextField label="Reason" optional value={reason} maxLength={255} onChange={(e) => setReason(e.target.value)} placeholder="e.g. too small" />
        </div>
      </Dialog>
      <ProductPicker open={picking} onOpenChange={setPicking} title="Replacement item" onPick={(p) => setReplacement((r) => mergeReplacement(r, p))} />
    </>
  );
}
