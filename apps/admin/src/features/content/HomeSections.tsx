import { useQuery } from '@tanstack/react-query';
import { Film, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { defineAction, useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { useCategories } from '../../domain/catalog.ts';
import { Thumb, useProductSearch, type PickerRow } from '../../domain/ProductPicker.tsx';
import { money } from '../../lib/format.ts';
import { Button, IconButton } from '../../ui/button.tsx';
import { Field, SearchInput, Select, Switch } from '../../ui/fields.tsx';
import { Card, EmptyState, ErrorState, Skeleton } from '../../ui/layout.tsx';
import { Dialog } from '../../ui/overlay.tsx';

type ProductView = { id: number; title: string; status: string; cover: string | null };
interface Sections {
  heroVideo: boolean;
  pieceOfWeek: { product: ProductView; colourId: number | null; colours: { id: number; name: string; hex: string }[] } | null;
  spotlight: { categoryId: number; products: ProductView[] } | null;
}
type Patch = Partial<{ heroVideo: boolean; pieceOfWeek: { productId: number; colourId: number | null } | null; spotlight: { categoryId: number; productIds: number[] } | null }>;

const KEY = ['home-sections'];
const saveSections = defineAction({
  id: 'content.homeSections',
  area: 'content',
  level: 'edit',
  describe: () => 'Change the home page sections',
  run: (i: Patch) => api.patch<Sections>('/home-sections', i),
  invalidates: () => [KEY],
  success: () => 'Home page saved',
});

/** Search published products and pick one. */
function ProductChooser({ open, onOpenChange, onPick, title }: { open: boolean; onOpenChange: (v: boolean) => void; onPick: (p: PickerRow) => void; title: string }) {
  const [q, setQ] = useState('');
  const search = useProductSearch(q, { status: 'published', enabled: open });
  useEffect(() => {
    if (!open) setQ('');
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} size="md">
      <div className="flex flex-col gap-3">
        <SearchInput value={q} onChange={setQ} placeholder="Search published products" />
        <ul className="max-h-[50dvh] divide-y divide-line overflow-y-auto">
          {search.isLoading && Array.from({ length: 4 }, (_, i) => <li key={i} className="py-2"><Skeleton className="h-10" /></li>)}
          {search.data?.items.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-sm px-1 py-2 text-left hover:bg-muted"
                onClick={() => {
                  onPick(p);
                  onOpenChange(false);
                }}
              >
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
    </Dialog>
  );
}

function Picked({ p, onRemove, label = 'Remove' }: { p: ProductView; onRemove?: () => void; label?: string }) {
  return (
    <div className="flex items-center gap-3 rounded-sm border border-line px-2 py-1.5">
      <Thumb src={p.cover} alt="" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{p.title}</span>
        {p.status !== 'published' && <span className="text-[12px] text-danger">{p.status === 'deleted' ? 'Deleted: choose another' : 'Not published: the store picks one automatically'}</span>}
      </span>
      {onRemove && (
        <IconButton size="sm" label={label} onClick={onRemove}>
          <X className="size-4" />
        </IconButton>
      )}
    </div>
  );
}

/**
 * The home page sections that are chosen rather than uploaded: the banner film, the Piece of the
 * week and the category spotlight. Anything left on Automatic is picked by the store.
 */
export function HomeSections({ canEdit }: { canEdit: boolean }) {
  const q = useQuery({ queryKey: KEY, queryFn: ({ signal }) => api.get<Sections>('/home-sections', { signal }), staleTime: 60_000 });
  const cats = useCategories();
  const save = useAction(saveSections);
  const [choose, setChoose] = useState<'week' | 'spot' | null>(null);
  const s = q.data;
  const run = (patch: Patch) => save.run(patch);
  const spotIds = s?.spotlight?.products.map((p) => p.id) ?? [];
  const top = (cats.data ?? []).filter((c) => !c.parent_id && c.is_visible);

  return (
    <Card title="Home page sections">
      {q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !s ? (
        <Skeleton className="h-48" />
      ) : (
        <div className="flex flex-col gap-6">
          <Switch
            checked={s.heroVideo}
            disabled={!canEdit || save.pending}
            onChange={(heroVideo) => run({ heroVideo })}
            label={
              <span className="inline-flex items-center gap-1.5">
                <Film className="size-4" /> Family film behind the slides
              </span>
            }
            description="The top of the home page plays the family film, with your slides as headlines over it. Off: the slides' own photos are shown instead."
          />

          <Field label="Piece of the week" hint="A product shown large on a dark band, with its own colour and size buttons. Automatic: the newest featured piece with a worn photo.">
            <div className="flex flex-col gap-2">
              {s.pieceOfWeek ? (
                <>
                  <Picked p={s.pieceOfWeek.product} />
                  {s.pieceOfWeek.colours.length > 1 && (
                    <Select
                      aria-label="Colour shown first"
                      value={s.pieceOfWeek.colourId ?? ''}
                      disabled={!canEdit || save.pending}
                      onChange={(e) => run({ pieceOfWeek: { productId: s.pieceOfWeek!.product.id, colourId: e.target.value ? Number(e.target.value) : null } })}
                    >
                      <option value="">First colour in stock</option>
                      {s.pieceOfWeek.colours.map((c) => (
                        <option key={c.id} value={c.id}>
                          Show {c.name} first
                        </option>
                      ))}
                    </Select>
                  )}
                </>
              ) : (
                <p className="flex items-center gap-1.5 text-[13px] text-ink-2">
                  <Sparkles className="size-4" /> Automatic
                </p>
              )}
              {canEdit && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setChoose('week')}>
                    {s.pieceOfWeek ? 'Change' : 'Choose a product'}
                  </Button>
                  {s.pieceOfWeek && (
                    <Button size="sm" variant="ghost" loading={save.pending} onClick={() => run({ pieceOfWeek: null })}>
                      Back to automatic
                    </Button>
                  )}
                </div>
              )}
            </div>
          </Field>

          <Field label="Spotlight" hint="A category's photo beside four of its pieces. Automatic: the first category with a photo and its newest pieces in stock.">
            <div className="flex flex-col gap-2">
              <Select
                aria-label="Spotlight category"
                value={s.spotlight?.categoryId ?? ''}
                disabled={!canEdit || save.pending || !cats.data}
                onChange={(e) => run({ spotlight: e.target.value ? { categoryId: Number(e.target.value), productIds: [] } : null })}
              >
                <option value="">Automatic</option>
                {top.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              {s.spotlight && (
                <>
                  {s.spotlight.products.map((p) => (
                    <Picked
                      key={p.id}
                      p={p}
                      label={`Remove ${p.title}`}
                      onRemove={canEdit ? () => run({ spotlight: { categoryId: s.spotlight!.categoryId, productIds: spotIds.filter((id) => id !== p.id) } }) : undefined}
                    />
                  ))}
                  <p className="text-[12px] text-ink-3">
                    {spotIds.length < 4 ? `${4 - spotIds.length} more ${4 - spotIds.length === 1 ? 'piece is' : 'pieces are'} picked from the category automatically.` : 'Four pieces chosen.'}
                  </p>
                  {canEdit && spotIds.length < 4 && (
                    <div>
                      <Button size="sm" variant="outline" onClick={() => setChoose('spot')}>
                        Add a piece
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
          </Field>
        </div>
      )}
      <ProductChooser
        open={choose !== null}
        onOpenChange={(v) => !v && setChoose(null)}
        title={choose === 'week' ? 'Piece of the week' : 'Add a piece to the spotlight'}
        onPick={(p) => {
          if (choose === 'week') void run({ pieceOfWeek: { productId: p.id, colourId: null } });
          else if (s?.spotlight && !spotIds.includes(p.id)) void run({ spotlight: { categoryId: s.spotlight.categoryId, productIds: [...spotIds, p.id] } });
        }}
      />
    </Card>
  );
}
