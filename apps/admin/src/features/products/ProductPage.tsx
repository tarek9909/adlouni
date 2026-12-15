import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { can, useStaff } from '../../auth/session.ts';
import { useAction } from '../../data/actions.ts';
import { api, type WithEtag } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { useCategories, useSizeCharts, useSizeSets } from '../../domain/catalog.ts';
import { Field, Select } from '../../ui/fields.tsx';
import { useForm, useUnsavedGuard } from '../../lib/hooks.ts';
import { dateTime } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { Badge, Card, ErrorState, InlineAlert, PageHeader, PageSkeleton } from '../../ui/layout.tsx';
import { Dialog, Menu } from '../../ui/overlay.tsx';
import { duplicateProduct, storeProduct, updateProduct } from './actions.ts';
import { PhotoManager } from './PhotoManager.tsx';
import { changedByOthers, toForm } from './form.ts';
import type { ProductFormValues } from './ProductFields.tsx';
import { DetailsCard, PriceCard, SizeGuideCard, SizeSetSelect, validateProduct, VisibilityCard } from './ProductFields.tsx';
import { StockSection, useStockEditor } from './StockSection.tsx';
import { STATUS_LABEL, STATUS_TONE, type ProductDetail } from './types.ts';

const STORE_URL = (import.meta.env.VITE_STORE_URL as string | undefined) ?? 'http://localhost:5175';

export default function ProductPage() {
  const id = Number(useParams().id);
  const q = useQuery({
    queryKey: qk.products.detail(id),
    queryFn: ({ signal }) => api.getWithEtag<ProductDetail>(`/products/${id}`, { signal }),
    staleTime: 60_000,
    enabled: Number.isInteger(id) && id > 0,
  });
  // the editor needs these too: start them now, next to the product, instead of after it (same cache)
  useCategories();
  useSizeCharts();
  useSizeSets();
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return <Editor key={id} data={q.data} />;
}

function Editor({ data }: { data: WithEtag<ProductDetail> }) {
  const me = useStaff();
  const canEdit = can(me, 'products', 'edit');
  const qc = useQueryClient();
  const navigate = useNavigate();
  const loc = useLocation();
  const p = data.data;
  const form = useForm<ProductFormValues>(toForm(p));
  const update = useAction(updateProduct);
  const dup = useAction(duplicateProduct);
  const base = useRef(p.updated_at);
  // the main form's fields as last saved or loaded; "someone else saved" is judged on these alone
  const known = useRef(toForm(p));
  const [stale, setStale] = useState(false);
  const stock = useStockEditor(p);
  const sizeSets = useSizeSets();
  const [dupOpen, setDupOpen] = useState(false);
  const [dupSet, setDupSet] = useState<number | null>(null);
  // typed stock counts too: leaving the page asks first (audit P3.8)
  const guard = useUnsavedGuard(form.dirty || stock.dirty);

  // Someone else changed the main fields: refresh the form if it is untouched, else warn. Your own stock,
  // photo, colour and size saves also move updated_at but change none of these fields, so they are ignored (P3.7).
  useEffect(() => {
    if (p.updated_at === base.current) return;
    base.current = p.updated_at;
    if (!changedByOthers(known.current, p)) return;
    known.current = toForm(p);
    if (!form.dirty) form.reset(known.current);
    else setStale(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.updated_at]);

  useEffect(() => {
    if (loc.hash) document.getElementById(loc.hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [loc.hash]);

  async function save() {
    const v = form.values;
    const errs = validateProduct(v);
    form.setErrors(errs);
    if (Object.keys(errs).length) return;
    const c = form.changed;
    const patch: Record<string, unknown> = {};
    if ('title' in c) patch.title = v.title.trim();
    if ('description' in c) patch.description = v.description.trim() || null;
    if ('fabricCare' in c) patch.fabricCare = v.fabricCare.trim() || null;
    if ('categoryId' in c) patch.categoryId = v.categoryId;
    if ('sizeSetId' in c) patch.sizeSetId = v.sizeSetId!;
    if ('priceCents' in c) patch.priceCents = v.priceCents;
    if ('costCents' in c) patch.costCents = v.costCents;
    if ('status' in c) patch.status = v.status;
    if ('isFeatured' in c) patch.isFeatured = v.isFeatured;
    if ('sizeGuideOn' in c || 'sizeChartId' in c) {
      patch.sizeGuideOn = v.sizeGuideOn;
      patch.sizeChartId = v.sizeGuideOn ? v.sizeChartId : null;
    }
    const r = await update.run({ id: p.id, patch, etag: data.etag }, { onFieldErrors: form.setServerErrors });
    if (r) {
      base.current = r.updated_at;
      known.current = toForm(r);
      storeProduct(qc, r);
      form.reset(known.current);
      setStale(false);
    }
  }

  const discardAll = () => {
    form.reset(toForm(p));
    stock.discard();
  };

  const v = form.values;
  const totalAvailable = p.stock.reduce((a, s) => a + s.available, 0);

  return (
    <div className="pb-28">
      {guard.dialog}
      <PageHeader
        back={{ to: '/products', label: 'Products' }}
        title={p.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={STATUS_TONE[p.status]}>{STATUS_LABEL[p.status]}</Badge>
            {p.is_featured && <Badge tone="info">Featured</Badge>}
            <span>{totalAvailable > 0 ? `${totalAvailable} available` : 'Sold out'}</span>
            <span className="text-ink-3">· Updated {dateTime(p.updated_at)}</span>
          </span>
        }
        actions={
          <>
            {p.status === 'published' && (
              <a href={`${STORE_URL}/products/${p.slug}`} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-2 rounded-sm border border-line-strong bg-card px-3 text-[13px] font-medium hover:bg-muted">
                <ExternalLink className="size-4" /> View in store
              </a>
            )}
            {canEdit && (
              <Menu
                label="Product actions"
                items={[
                  {
                    label: 'Duplicate',
                    icon: <Copy className="size-4" />,
                    onSelect: () => {
                      setDupSet(p.size_set_id);
                      setDupOpen(true);
                    },
                  },
                ]}
              />
            )}
          </>
        }
      />
      {new URLSearchParams(loc.search).get('new') && p.photos.length === 0 && (
        <div className="mb-4">
          <InlineAlert tone="ok">Product created. Now add its photos. Stock can be changed below at any time.</InlineAlert>
        </div>
      )}
      {stale && (
        <div className="mb-4">
          <InlineAlert
            tone="warn"
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  form.reset(toForm(p));
                  setStale(false);
                }}
              >
                Load their version
              </Button>
            }
          >
            Someone else saved this product while you were editing. Saving now would be refused.
          </InlineAlert>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
          <DetailsCard v={v} set={form.set} errors={form.errors} disabled={!canEdit} renameHint />
          <PhotoManager product={p} canEdit={canEdit} />
          <StockSection product={p} canEdit={canEdit} lowStock={me.store?.lowStockThreshold ?? 3} editor={stock} />
        </div>
        <div className="flex flex-col gap-4">
          <VisibilityCard v={v} set={form.set} disabled={!canEdit} />
          <PriceCard v={v} set={form.set} errors={form.errors} disabled={!canEdit} />
          <Card title="Size set">
            <SizeSetSelect
              value={v.sizeSetId}
              onChange={(id) => form.set('sizeSetId', id)}
              error={form.errors.sizeSetId}
              disabled={!canEdit}
              lock={p.size_set_lock}
              hint={v.sizeSetId !== p.size_set_id ? 'Saving offers every size of the new set, with 0 in stock.' : undefined}
            />
          </Card>
          <SizeGuideCard v={v} set={form.set} errors={form.errors} disabled={!canEdit} />
          {v.status === 'published' && p.photos.length === 0 && (
            <Card>
              <InlineAlert tone="warn">This product is published without photos.</InlineAlert>
            </Card>
          )}
        </div>
      </div>
      {canEdit && (form.dirty || stock.dirty) && (
        <div className="no-print fixed inset-x-0 bottom-0 z-30 animate-pop-in border-t border-line bg-card/95 backdrop-blur md:left-16 xl:left-60">
          <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-end gap-2 px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-6 lg:px-8">
            <span className="mr-auto hidden text-[13px] text-ink-2 sm:block">
              {Object.keys(form.errors).length ? (
                <span className="text-danger">Some fields need attention.</span>
              ) : (
                `Unsaved: ${[form.dirty && 'product details', stock.dirty && `${stock.count} stock ${stock.count === 1 ? 'cell' : 'cells'}`].filter(Boolean).join(' and ')}`
              )}
            </span>
            <Button variant="outline" onClick={discardAll}>
              Discard
            </Button>
            {form.dirty && (
              <Button loading={update.pending} onClick={save}>
                Save product
              </Button>
            )}
            {stock.dirty && (
              <Button variant={form.dirty ? 'outline' : 'primary'} loading={stock.saving} onClick={() => void stock.save()}>
                Save stock
              </Button>
            )}
          </div>
        </div>
      )}
      <Dialog
        open={dupOpen}
        onOpenChange={setDupOpen}
        title="Duplicate this product"
        description="The copy starts as a draft, with the same colours, no photos and no stock."
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setDupOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={dup.pending}
              onClick={() =>
                dup.run({ id: p.id, title: p.title, sizeSetId: dupSet && dupSet !== p.size_set_id ? dupSet : undefined }, {
                  onSuccess: (n) => {
                    storeProduct(qc, n);
                    setDupOpen(false);
                    navigate(`/products/${n.id}`);
                  },
                })
              }
            >
              Create copy
            </Button>
          </>
        }
      >
        <Field label="Size set for the copy">
          <Select value={dupSet ?? ''} onChange={(e) => setDupSet(e.target.value ? Number(e.target.value) : null)}>
            {sizeSets.data?.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name} ({z.sizes.map((x) => x.label).join(', ')})
              </option>
            ))}
          </Select>
        </Field>
      </Dialog>
    </div>
  );
}
