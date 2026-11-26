import { useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useAction } from '../../data/actions.ts';
import { useSizeSets } from '../../domain/catalog.ts';
import { cx } from '../../lib/format.ts';
import { Button, IconButton } from '../../ui/button.tsx';
import { Checkbox, Field, NumberInput, TextInput } from '../../ui/fields.tsx';
import { Card, InlineAlert } from '../../ui/layout.tsx';
import { ConfirmDialog, Dialog } from '../../ui/overlay.tsx';
import { addColour, deleteColour, saveStock, setProductSizes, storeProduct, updateColour, type StockChange } from './actions.ts';
import type { ProductDetail } from './types.ts';

const key = (c: number, s: number) => `${c}:${s}`;

/** Sizes offered, colours, and the stock grid (colours × sizes) with low and zero cells highlighted. */
export function StockSection({ product, canEdit, lowStock }: { product: ProductDetail; canEdit: boolean; lowStock: number }) {
  const qc = useQueryClient();
  const sets = useSizeSets();
  const sizesAction = useAction(setProductSizes);
  const stock = useAction(saveStock);
  const add = useAction(addColour);
  const upd = useAction(updateColour);
  const del = useAction(deleteColour);
  const [edits, setEdits] = useState<Record<string, number | null>>({});
  const [bulkValue, setBulkValue] = useState<number | null>(null);
  const [newColour, setNewColour] = useState({ name: '', hex: '#111111' });
  const [editColour, setEditColour] = useState<{ id: number; name: string; hex: string } | null>(null);
  const [removeColour, setRemoveColour] = useState<{ id: number; name: string } | null>(null);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const set = sets.data?.find((s) => s.id === product.size_set_id);
  const offered = new Set(product.sizes.map((s) => s.id));
  const sizes = product.sizes;
  const byKey = useMemo(() => new Map(product.stock.map((s) => [key(s.colour_id, s.size_id), s])), [product.stock]);
  const dirty = Object.keys(edits).length > 0;

  useEffect(() => {
    if (!flash.size) return;
    const t = setTimeout(() => setFlash(new Set()), 900);
    return () => clearTimeout(t);
  }, [flash]);

  const done = (d: ProductDetail) => storeProduct(qc, d);

  async function toggleSize(id: number, on: boolean) {
    const ids = set ? set.sizes.filter((s) => (s.id === id ? on : offered.has(s.id))).map((s) => s.id) : [];
    await sizesAction.run({ id: product.id, sizeIds: ids }, { onSuccess: done });
  }

  async function save() {
    const items: StockChange[] = [];
    for (const [k, v] of Object.entries(edits)) {
      if (v === null) continue;
      const [c, s] = k.split(':').map(Number) as [number, number];
      if (byKey.get(k)?.on_hand !== v) items.push({ colourId: c, sizeId: s, set: v });
    }
    if (!items.length) return setEdits({});
    const r = await stock.run({ id: product.id, items }, { onSuccess: done });
    if (r) {
      setFlash(new Set(Object.keys(edits)));
      setEdits({});
    }
  }

  function applyAll(mode: 'set' | 'add') {
    if (bulkValue === null) return;
    const next: Record<string, number | null> = { ...edits };
    for (const c of product.colours)
      for (const s of sizes) {
        const k = key(c.id, s.id);
        const row = byKey.get(k);
        const current = next[k] ?? row?.on_hand ?? 0;
        next[k] = Math.max(row?.reserved ?? 0, mode === 'set' ? bulkValue : current + bulkValue);
      }
    setEdits(next);
  }

  return (
    <Card title="Sizes and stock">
      <div id="stock" className="scroll-mt-20" />
      <div className="flex flex-col gap-6">
        <Field label={`Sizes offered${set ? ` (${set.name})` : ''}`} hint="Untick a size to stop selling it. A size that still has stock must be set to 0 first.">
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {set?.sizes.map((s) => (
              <Checkbox key={s.id} label={s.label} checked={offered.has(s.id)} disabled={!canEdit || sizesAction.pending} onChange={(on) => toggleSize(s.id, on)} />
            ))}
          </div>
        </Field>

        <Field label="Colours">
          <ul className="flex flex-wrap gap-2">
            {product.colours.map((c) => (
              <li key={c.id} className="inline-flex h-9 items-center gap-2 rounded-sm border border-line-strong pr-1 pl-2 text-sm">
                <span className="size-4 rounded-full border border-black/10" style={{ background: c.hex }} />
                {c.name}
                {canEdit && (
                  <>
                    <IconButton size="sm" className="size-7" label={`Edit ${c.name}`} onClick={() => setEditColour({ id: c.id, name: c.name, hex: c.hex })}>
                      <Pencil className="size-3.5" />
                    </IconButton>
                    <IconButton size="sm" className="size-7" label={`Remove ${c.name}`} onClick={() => setRemoveColour({ id: c.id, name: c.name })} disabled={product.colours.length <= 1}>
                      <Trash2 className="size-3.5" />
                    </IconButton>
                  </>
                )}
              </li>
            ))}
          </ul>
          {canEdit && (
            <form
              className="mt-2 flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const name = newColour.name.trim();
                if (!name) return;
                const r = await add.run({ id: product.id, name, hex: newColour.hex.toUpperCase() }, { onSuccess: done });
                if (r) setNewColour((c) => ({ ...c, name: '' }));
              }}
            >
              <input type="color" aria-label="New colour swatch" value={newColour.hex} onChange={(e) => setNewColour((c) => ({ ...c, hex: e.target.value }))} className="h-10 w-12 shrink-0 cursor-pointer rounded-sm border border-line-strong bg-card p-1" />
              <TextInput placeholder="Add a colour" maxLength={60} value={newColour.name} onChange={(e) => setNewColour((c) => ({ ...c, name: e.target.value }))} className="sm:max-w-60" />
              <Button type="submit" variant="outline" icon={<Plus className="size-4" />} loading={add.pending} disabled={!newColour.name.trim()}>
                Add
              </Button>
            </form>
          )}
        </Field>

        {sizes.length > 0 && product.colours.length > 0 ? (
          <div>
            <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
              <p className="text-[13px] font-medium">On hand</p>
              {canEdit && (
                <div className="flex items-center gap-2">
                  <NumberInput aria-label="Quantity for every cell" className="h-8 w-20" value={bulkValue} onChange={setBulkValue} min={0} max={100000} placeholder="Qty" />
                  <Button size="sm" variant="outline" disabled={bulkValue === null} onClick={() => applyAll('set')}>
                    Set all
                  </Button>
                  <Button size="sm" variant="outline" disabled={bulkValue === null} onClick={() => applyAll('add')}>
                    Add to all
                  </Button>
                </div>
              )}
            </div>
            <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
              <table className="w-full min-w-max border-collapse text-sm">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-10 bg-card py-2 pr-3 text-left text-[12px] font-semibold text-ink-2">Colour</th>
                    {sizes.map((s) => (
                      <th key={s.id} className="px-1 py-2 text-center text-[12px] font-semibold text-ink-2">
                        {s.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {product.colours.map((c) => (
                    <tr key={c.id} className="border-t border-line">
                      <th scope="row" className="sticky left-0 z-10 bg-card py-2 pr-3 text-left font-medium whitespace-nowrap">
                        <span className="inline-flex items-center gap-2">
                          <span className="size-3 rounded-full border border-black/10" style={{ background: c.hex }} />
                          {c.name}
                        </span>
                      </th>
                      {sizes.map((s) => {
                        const k = key(c.id, s.id);
                        const row = byKey.get(k);
                        const edited = k in edits;
                        const val = edited ? edits[k] : (row?.on_hand ?? 0);
                        const avail = (val ?? 0) - (row?.reserved ?? 0);
                        return (
                          <td key={s.id} className={cx('px-1 py-1.5 text-center', flash.has(k) && 'animate-flash')}>
                            <input
                              inputMode="numeric"
                              aria-label={`${c.name} ${s.label} on hand`}
                              disabled={!canEdit}
                              value={val ?? ''}
                              onChange={(e) => {
                                const raw = e.target.value.replace(/\D/g, '');
                                setEdits((x) => ({ ...x, [k]: raw === '' ? null : Math.min(100000, Number(raw)) }));
                              }}
                              onFocus={(e) => e.target.select()}
                              className={cx(
                                'h-9 w-16 rounded-sm border text-center tabular focus:border-ink focus:outline-none disabled:bg-transparent',
                                edited ? 'border-ink bg-[#fffbe6]' : avail <= 0 ? 'border-danger/40 bg-danger-soft/50' : avail <= lowStock ? 'border-warn/30 bg-warn-soft/50' : 'border-line-strong bg-card',
                              )}
                            />
                            {(row?.reserved ?? 0) > 0 && <div className="mt-0.5 text-[10px] text-ink-3">{row!.reserved} held</div>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[12px] text-ink-3">
              <span className="mr-3 inline-block size-2.5 rounded-xs bg-danger-soft align-middle" /> Sold out
              <span className="mr-3 ml-4 inline-block size-2.5 rounded-xs bg-warn-soft align-middle" /> {lowStock} or fewer left · “held” = reserved by open orders
            </p>
            {dirty && canEdit && (
              <div className="mt-3 flex animate-pop-in flex-col gap-2 rounded-sm bg-muted p-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-[13px]">Unsaved stock changes</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setEdits({})}>
                    Discard
                  </Button>
                  <Button size="sm" loading={stock.pending} onClick={save}>
                    Save stock
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <InlineAlert tone="warn">Tick at least one size and add a colour to enter stock.</InlineAlert>
        )}
      </div>

      <Dialog
        open={!!editColour}
        onOpenChange={(v) => !v && setEditColour(null)}
        title="Edit colour"
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setEditColour(null)}>
              Cancel
            </Button>
            <Button
              loading={upd.pending}
              disabled={!editColour?.name.trim()}
              onClick={async () => {
                if (!editColour) return;
                const r = await upd.run({ id: product.id, colourId: editColour.id, name: editColour.name.trim(), hex: editColour.hex.toUpperCase() }, { onSuccess: done });
                if (r) {
                  setEditColour(null);
                  toast.success('Colour saved');
                }
              }}
            >
              Save
            </Button>
          </>
        }
      >
        {editColour && (
          <div className="flex gap-2">
            <input type="color" aria-label="Swatch" value={editColour.hex} onChange={(e) => setEditColour({ ...editColour, hex: e.target.value })} className="h-10 w-12 shrink-0 cursor-pointer rounded-sm border border-line-strong bg-card p-1" />
            <TextInput aria-label="Colour name" maxLength={60} value={editColour.name} onChange={(e) => setEditColour({ ...editColour, name: e.target.value })} />
          </div>
        )}
      </Dialog>
      <ConfirmDialog
        open={!!removeColour}
        onOpenChange={(v) => !v && setRemoveColour(null)}
        title={`Remove ${removeColour?.name}?`}
        description="Its stock rows are deleted and its photos are shown for every colour. Past orders keep their details."
        confirmLabel="Remove colour"
        danger
        onConfirm={() => del.run({ id: product.id, colourId: removeColour!.id, name: removeColour!.name }, { onSuccess: done }).then(Boolean)}
      />
    </Card>
  );
}
