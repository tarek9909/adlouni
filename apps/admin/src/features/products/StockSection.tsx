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
import { addColour, deleteColour, saveStock, setProductSizes, storeProduct, updateColour } from './actions.ts';
import { cellKey as key, emptyCells, pruneEdits, stockItems, type Edits } from './stockEdits.ts';
import type { ProductDetail } from './types.ts';

/**
 * The typed stock numbers of one product, kept by the product page so that its single save bar can
 * save them together with the main form (audit P3.8), and so that leaving the page asks first.
 */
export function useStockEditor(product: ProductDetail) {
  const qc = useQueryClient();
  const stock = useAction(saveStock);
  const [edits, setEdits] = useState<Edits>({});
  const [flash, setFlash] = useState<Set<string>>(new Set());
  // a size that is unticked or a colour that is removed takes its typed numbers with it (P3.6)
  useEffect(() => {
    setEdits((e) => pruneEdits(e, product));
  }, [product]);
  const invalid = emptyCells(edits);

  async function save(): Promise<boolean> {
    const { items, keys } = stockItems(edits, product);
    if (!items.length) {
      // nothing differs from what is saved: the typed numbers equal it, so just forget them (cleared cells stay marked)
      setEdits((e) => Object.fromEntries(Object.entries(e).filter(([, v]) => v === null)));
      return invalid.length === 0;
    }
    const r = await stock.run({ id: product.id, items }, { onSuccess: (d) => storeProduct(qc, d) });
    if (!r) return false;
    setFlash(new Set(keys));
    // saved cells are done; cleared ones stay, marked "Enter a number"
    setEdits((e) => Object.fromEntries(Object.entries(e).filter(([, v]) => v === null)));
    return invalid.length === 0;
  }

  return {
    edits,
    setEdits,
    flash,
    setFlash,
    save,
    discard: () => setEdits({}),
    saving: stock.pending,
    dirty: Object.keys(edits).length > 0,
    count: Object.keys(edits).length,
    invalid,
  };
}
export type StockEditor = ReturnType<typeof useStockEditor>;

/** Sizes offered, colours, and the stock grid (colour variants × sizes) with low and zero cells highlighted. */
export function StockSection({ product, canEdit, lowStock, editor: shared }: { product: ProductDetail; canEdit: boolean; lowStock: number; editor?: StockEditor }) {
  // on the product page the page's save bar saves the stock; on the Stock page the section brings its own bar
  const own = useStockEditor(product);
  const editor = shared ?? own;
  const qc = useQueryClient();
  const sets = useSizeSets();
  const sizesAction = useAction(setProductSizes);
  const add = useAction(addColour);
  const upd = useAction(updateColour);
  const del = useAction(deleteColour);
  const { edits, setEdits, flash, setFlash, invalid } = editor;
  const [bulkValue, setBulkValue] = useState<number | null>(null);
  const [newColour, setNewColour] = useState({ name: '', hex: '#111111' });
  const [editColour, setEditColour] = useState<{ id: number; name: string; hex: string } | null>(null);
  const [removeColour, setRemoveColour] = useState<{ id: number; name: string } | null>(null);
  const [firstColour, setFirstColour] = useState<{ name: string; hex: string } | null>(null);
  const set = sets.data?.find((s) => s.id === product.size_set_id);
  const offered = new Set(product.sizes.map((s) => s.id));
  const sizes = product.sizes;
  const byKey = useMemo(() => new Map(product.stock.map((s) => [key(s.colour_id, s.size_id), s])), [product.stock]);
  const stockColours = [
    ...product.colours,
    ...(product.stock.some((s) => s.colour_id === null) ? [{ id: null, name: 'No colour', hex: '#E9E5E1', sort_order: 0 }] : []),
  ];
  const noColourPieces = product.stock.filter((s) => s.colour_id === null).reduce((n, s) => n + s.on_hand, 0);
  const cellValue = (c: number | null, s: number) => { const k = key(c, s); return (k in edits ? edits[k] : byKey.get(k)?.on_hand) ?? 0; };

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

  async function addNewColour(c: { name: string; hex: string }) {
    const r = await add.run({ id: product.id, name: c.name, hex: c.hex }, { onSuccess: done });
    if (r) setNewColour((x) => ({ ...x, name: '' }));
    return r;
  }

  function applyAll(mode: 'set' | 'add') {
    if (bulkValue === null) return;
    const next: Record<string, number | null> = { ...edits };
    for (const c of stockColours)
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
                    <IconButton size="sm" className="size-7" label={`Remove ${c.name}`} onClick={() => setRemoveColour({ id: c.id, name: c.name })}>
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
                const c = { name, hex: newColour.hex.toUpperCase() };
                // the first colour of a product that has stock takes that stock over: say so before it happens
                if (!product.colours.length && noColourPieces > 0) return setFirstColour(c);
                await addNewColour(c);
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

        {sizes.length > 0 && stockColours.length > 0 ? (
          <div>
            <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-[13px] font-semibold">Stock by colour and size</p>
                <p className="mt-0.5 text-[12px] text-ink-3">Enter what is on the shelf. Available is on hand minus what open orders hold.</p>
              </div>
              {canEdit && (
                <div className="flex h-9 items-center rounded-sm border border-line-strong bg-card">
                  <NumberInput aria-label="Quantity for every cell" className="h-full w-16 rounded-none border-0 bg-transparent px-2 text-center focus:ring-0" value={bulkValue} onChange={setBulkValue} min={0} max={100000} placeholder="Qty" />
                  {(['set', 'add'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      disabled={bulkValue === null}
                      onClick={() => applyAll(mode)}
                      className="h-full border-l border-line-strong px-3 text-[13px] font-medium whitespace-nowrap transition-colors hover:bg-muted disabled:text-ink-3 disabled:hover:bg-transparent"
                    >
                      {mode === 'set' ? 'Set all' : 'Add to all'}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="overflow-x-auto rounded-md border border-line">
              <table className="min-w-full border-collapse text-sm">
                <thead>
                  <tr className="bg-surface">
                    <th className="sticky left-0 z-10 w-full min-w-32 bg-surface px-3 py-2 text-left text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{product.colours.length ? 'Colour' : 'Variant'}</th>
                    {sizes.map((s) => (
                      <th key={s.id} className="min-w-[84px] px-2 py-2 text-center text-[12px] font-semibold text-ink-2">
                        {s.label}
                      </th>
                    ))}
                    <th className="border-l border-line px-3 py-2 text-right text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {stockColours.map((c) => {
                    let rowOnHand = 0;
                    let rowAvail = 0;
                    return (
                      <tr key={c.id} className="border-t border-line">
                        <th scope="row" className="sticky left-0 z-10 bg-card px-3 py-2 text-left font-medium whitespace-nowrap">
                          <span className="inline-flex items-center gap-2">
                            {c.id !== null && <span className="size-3.5 rounded-full border border-black/10" style={{ background: c.hex }} />}
                            {c.name}
                          </span>
                        </th>
                        {sizes.map((s) => {
                          const k = key(c.id, s.id);
                          const row = byKey.get(k);
                          const edited = k in edits;
                          const empty = edits[k] === null;
                          const val = edited ? edits[k] : (row?.on_hand ?? 0);
                          const held = row?.reserved ?? 0;
                          const avail = (val ?? 0) - held;
                          rowOnHand += val ?? 0;
                          rowAvail += Math.max(0, avail);
                          return (
                            <td key={s.id} className={cx('px-2 pt-2 pb-1 text-center align-top', flash.has(k) && 'animate-flash')}>
                              <input
                                inputMode="numeric"
                                aria-label={`${c.name} ${s.label} on hand`}
                                aria-invalid={empty || undefined}
                                disabled={!canEdit}
                                value={val ?? ''}
                                onChange={(e) => {
                                  const raw = e.target.value.replace(/\D/g, '');
                                  setEdits((x) => ({ ...x, [k]: raw === '' ? null : Math.min(100000, Number(raw)) }));
                                }}
                                onFocus={(e) => e.target.select()}
                                className={cx(
                                  'h-10 w-[68px] rounded-sm border text-center text-[15px] font-medium tabular transition-colors focus:border-ink focus:ring-1 focus:ring-ink focus:outline-none disabled:cursor-default',
                                  empty
                                    ? 'border-danger bg-danger-soft/60 ring-1 ring-danger'
                                    : edited
                                    ? 'border-ink bg-[#fffbe6] ring-1 ring-ink'
                                    : avail <= 0
                                      ? 'border-danger/30 bg-danger-soft/60 text-danger'
                                      : avail <= lowStock
                                        ? 'border-warn/30 bg-warn-soft/60 text-warn'
                                        : 'border-line-strong bg-card hover:border-ink-3',
                                )}
                              />
                              <div className={cx('mt-1 h-3.5 text-[10px] leading-none', empty ? 'text-danger' : 'text-ink-3')}>{empty ? 'Enter a number' : held > 0 ? `${held} held` : ''}</div>
                            </td>
                          );
                        })}
                        <td className="border-l border-line px-3 py-2 text-right align-top whitespace-nowrap">
                          <span className="block text-[15px] font-semibold tabular">{rowOnHand.toLocaleString('en-US')}</span>
                          <span className="block text-[11px] text-ink-3 tabular">{rowAvail.toLocaleString('en-US')} available</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                {stockColours.length > 1 && (
                  <tfoot>
                    <tr className="border-t border-line bg-surface">
                      <th scope="row" className="sticky left-0 z-10 bg-surface px-3 py-2 text-left text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
                        All colours
                      </th>
                      {sizes.map((s) => (
                        <td key={s.id} className="px-2 py-2 text-center text-[13px] font-semibold tabular">
                          {stockColours.reduce((n, c) => n + cellValue(c.id, s.id), 0).toLocaleString('en-US')}
                        </td>
                      ))}
                      <td className="border-l border-line px-3 py-2 text-right text-[13px] font-semibold tabular">
                        {stockColours.reduce((n, c) => n + sizes.reduce((m, s) => m + cellValue(c.id, s.id), 0), 0).toLocaleString('en-US')}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-ink-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-3 rounded-xs border border-danger/30 bg-danger-soft/60" /> Sold out
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-3 rounded-xs border border-warn/30 bg-warn-soft/60" /> {lowStock} or fewer available
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-3 rounded-xs border border-ink bg-[#fffbe6]" /> Not saved yet
              </span>
              <span>“held” = reserved by open orders</span>
            </div>
            {!shared && editor.dirty && canEdit && (
              <div className="sticky bottom-3 z-20 mt-4 flex animate-pop-in flex-col gap-2 rounded-md bg-ink p-3 pl-4 text-white shadow-lg sm:flex-row sm:items-center sm:justify-between">
                <span className="text-[13px] font-medium">
                  Unsaved stock changes · {editor.count} {editor.count === 1 ? 'cell' : 'cells'}
                </span>
                <div className="flex gap-2">
                  <button type="button" onClick={editor.discard} className="h-8 rounded-sm px-3 text-[13px] font-medium text-white/80 transition-colors hover:bg-white/10 hover:text-white">
                    Discard
                  </button>
                  <Button size="sm" variant="outline" className="border-transparent" loading={editor.saving} onClick={() => void editor.save()}>
                    Save stock
                  </Button>
                </div>
              </div>
            )}
            {invalid.length > 0 && <p className="mt-2 text-[12px] text-danger">{invalid.length === 1 ? 'One box is empty.' : `${invalid.length} boxes are empty.`} Enter a number in each, or discard; the other numbers can still be saved.</p>}
          </div>
        ) : (
          <InlineAlert tone="warn">Tick at least one size to enter stock.</InlineAlert>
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
        open={!!firstColour}
        onOpenChange={(v) => !v && setFirstColour(null)}
        title={`Add ${firstColour?.name} as the first colour?`}
        description={`The ${noColourPieces} ${noColourPieces === 1 ? 'piece' : 'pieces'} in stock will become ${firstColour?.name}. Colours you add after that start at 0.`}
        confirmLabel="Add colour"
        onConfirm={async () => {
          const r = await addNewColour(firstColour!);
          return Boolean(r);
        }}
      />
      <ConfirmDialog
        open={!!removeColour}
        onOpenChange={(v) => !v && setRemoveColour(null)}
        title={`Remove ${removeColour?.name}?`}
        description={
          product.colours.length === 1
            ? `This is the only colour. The product goes back to having no colour, and the ${product.stock.filter((x) => x.colour_id === removeColour?.id).reduce((n, x) => n + x.on_hand, 0)} pieces counted for ${removeColour?.name} are removed (stock starts again at 0). Photos are shown for every colour. Past orders keep their details.`
            : 'Its stock rows are deleted and its photos are shown for every colour. Past orders keep their details.'
        }
        confirmLabel="Remove colour"
        danger
        onConfirm={() => del.run({ id: product.id, colourId: removeColour!.id, name: removeColour!.name }, { onSuccess: done }).then(Boolean)}
      />
    </Card>
  );
}
