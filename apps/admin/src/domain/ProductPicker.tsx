import { useQuery } from '@tanstack/react-query';
import { ImageOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../data/api.ts';
import { qk } from '../data/keys.ts';
import { cx, money } from '../lib/format.ts';
import { Button } from '../ui/button.tsx';
import { Field, NumberInput, SearchInput, Select } from '../ui/fields.tsx';
import { EmptyState, Skeleton } from '../ui/layout.tsx';
import { Dialog } from '../ui/overlay.tsx';

export interface PickerRow {
  id: number;
  title: string;
  price_cents: number;
  status: string;
  cover: string | null;
  stock_available: number;
  category: string;
}

export interface ProductDetailLite {
  id: number;
  title: string;
  price_cents: number;
  sizes: { id: number; label: string }[];
  colours: { id: number; name: string; hex: string }[];
  stock: { colour_id: number | null; size_id: number; available: number }[];
}

export interface PickedLine {
  productId: number;
  colourId: number | null;
  sizeId: number;
  qty: number;
  title: string;
  colour: string;
  size: string;
  priceCents: number;
}

export function useProductSearch(q: string, opts: { status?: string; enabled?: boolean } = {}) {
  return useQuery({
    queryKey: qk.products.picker(`${opts.status ?? ''}|${q}`),
    queryFn: ({ signal }) => api.get<{ items: PickerRow[] }>('/products', { query: { q: q || undefined, status: opts.status, limit: 20 }, signal }),
    staleTime: 60_000,
    enabled: opts.enabled ?? true,
    placeholderData: (p) => p,
  });
}

export function Thumb({ src, alt, className }: { src: string | null | undefined; alt: string; className?: string }) {
  return src ? (
    <img src={src} alt={alt} loading="lazy" decoding="async" className={cx('size-10 shrink-0 rounded-sm bg-muted object-cover', className)} />
  ) : (
    <span className={cx('flex size-10 shrink-0 items-center justify-center rounded-sm bg-muted text-ink-3', className)} aria-hidden>
      <ImageOff className="size-4" />
    </span>
  );
}

/** Choose a product, optional colour, size and quantity (order edits and exchanges). */
export function ProductPicker({ open, onOpenChange, onPick, title = 'Add an item' }: { open: boolean; onOpenChange: (v: boolean) => void; onPick: (l: PickedLine) => void; title?: string }) {
  const [q, setQ] = useState('');
  const [productId, setProductId] = useState<number | null>(null);
  const [colourId, setColourId] = useState<number | null>(null);
  const [sizeId, setSizeId] = useState<number | null>(null);
  const [qty, setQty] = useState<number | null>(1);
  const search = useProductSearch(q, { status: 'published', enabled: open && !productId });
  const detail = useQuery({
    queryKey: qk.products.detail(productId ?? 0),
    // same cache entry as the product editor: { data, etag }
    queryFn: ({ signal }) => api.getWithEtag<ProductDetailLite>(`/products/${productId}`, { signal }),
    enabled: !!productId,
    staleTime: 15_000,
    select: (r) => r.data,
  });

  useEffect(() => {
    if (!open) {
      setQ('');
      setProductId(null);
      setColourId(null);
      setSizeId(null);
      setQty(1);
    }
  }, [open]);
  // start from the first colour with no size when a product is chosen. Keyed on the product's id, not on
  // the data: a refetch (the window regained focus) hands back a new object and must not clear the size (P3.14)
  const chosenId = detail.data?.id;
  useEffect(() => {
    const d = detail.data;
    if (d) {
      setColourId(d.colours[0]?.id ?? null);
      setSizeId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosenId]);

  const d = detail.data;
  const colourOptions = d ? [
    ...d.colours,
    // "No colour" is a choice only for a product without colours, or while leftover no-colour stock exists (audit P3.3)
    ...(d.stock.some((x) => x.colour_id === null && (d.colours.length === 0 || x.available > 0)) ? [{ id: null, name: 'No colour', hex: '#E9E5E1' }] : []),
  ] : [];
  const avail = (c: number | null, s: number) => d?.stock.find((x) => x.colour_id === c && x.size_id === s)?.available ?? 0;
  const max = d && sizeId ? avail(colourId, sizeId) : 0;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      size="md"
      footer={
        productId ? (
          <>
            <Button variant="outline" onClick={() => setProductId(null)}>
              Back
            </Button>
            <Button
              disabled={!d || !sizeId || !qty || qty < 1}
              onClick={() => {
                if (!d || !sizeId || !qty) return;
                onPick({
                  productId: d.id,
                  colourId,
                  sizeId,
                  qty,
                  title: d.title,
                  colour: colourOptions.find((c) => c.id === colourId)?.name === 'No colour' ? '' : colourOptions.find((c) => c.id === colourId)?.name ?? '',
                  size: d.sizes.find((s) => s.id === sizeId)!.label,
                  priceCents: d.price_cents,
                });
                onOpenChange(false);
              }}
            >
              Add
            </Button>
          </>
        ) : undefined
      }
    >
      {!productId ? (
        <div className="flex flex-col gap-3">
          <SearchInput value={q} onChange={setQ} placeholder="Search published products" />
          <ul className="max-h-[50dvh] divide-y divide-line overflow-y-auto">
            {search.isLoading && Array.from({ length: 4 }, (_, i) => <li key={i} className="py-2"><Skeleton className="h-10" /></li>)}
            {search.data?.items.map((p) => (
              <li key={p.id}>
                <button type="button" className="flex w-full items-center gap-3 rounded-sm px-1 py-2 text-left hover:bg-muted" onClick={() => setProductId(p.id)}>
                  <Thumb src={p.cover} alt="" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{p.title}</span>
                    <span className="text-[12px] text-ink-3">
                      {p.category} · {p.stock_available > 0 ? `${p.stock_available} in stock` : 'Sold out'}
                    </span>
                  </span>
                  <span className="text-sm tabular">{money(p.price_cents)}</span>
                </button>
              </li>
            ))}
            {search.data && !search.data.items.length && <EmptyState title="No published products match" />}
          </ul>
        </div>
      ) : !d ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4">
          <p className="font-medium">
            {d.title} <span className="font-normal text-ink-2">· {money(d.price_cents)}</span>
          </p>
          {colourOptions.some((c) => c.id !== null) && <Field label="Colour">
            <Select value={colourId ?? ''} onChange={(e) => { setColourId(e.target.value === '' ? null : Number(e.target.value)); setSizeId(null); }}>
              {colourOptions.map((c) => (
                <option key={c.id ?? 'none'} value={c.id ?? ''}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>}
          <Field label="Size">
            <div className="flex flex-wrap gap-2">
              {d.sizes.map((s) => {
                const a = avail(colourId, s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    disabled={a <= 0}
                    onClick={() => setSizeId(s.id)}
                    className={cx('h-10 min-w-12 rounded-sm border px-3 text-sm disabled:cursor-not-allowed disabled:opacity-40 disabled:line-through', sizeId === s.id ? 'border-primary bg-primary text-white' : 'border-line-strong hover:border-ink')}
                    aria-pressed={sizeId === s.id}
                    title={a > 0 ? `${a} available` : 'Sold out'}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label="Quantity" hint={sizeId ? `${max} available` : 'Choose a size first'}>
            <NumberInput value={qty} onChange={setQty} min={1} max={Math.max(1, max)} className="w-28" disabled={!sizeId} />
          </Field>
        </div>
      )}
    </Dialog>
  );
}
