import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { can, useStaff } from '../../auth/session.ts';
import { useAction } from '../../data/actions.ts';
import { api, type WithEtag } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { useCategories, useSizeCharts, useSizeSets } from '../../domain/catalog.ts';
import { useForm, useUnsavedGuard } from '../../lib/hooks.ts';
import { dateTime } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { Badge, Card, ErrorState, InlineAlert, PageHeader, PageSkeleton } from '../../ui/layout.tsx';
import { Menu } from '../../ui/overlay.tsx';
import { duplicateProduct, storeProduct, updateProduct } from './actions.ts';
import { PhotoManager } from './PhotoManager.tsx';
import { DetailsCard, PriceCard, SizeGuideCard, validateProduct, VisibilityCard, type ProductFormValues } from './ProductFields.tsx';
import { StockSection } from './StockSection.tsx';
import { STATUS_LABEL, STATUS_TONE, type ProductDetail } from './types.ts';

const STORE_URL = (import.meta.env.VITE_STORE_URL as string | undefined) ?? 'http://localhost:5175';

const toForm = (p: ProductDetail): ProductFormValues => ({
  title: p.title,
  slug: p.slug,
  description: p.description ?? '',
  fabricCare: p.fabric_care ?? '',
  categoryId: p.category_id,
  sizeSetId: p.size_set_id,
  priceCents: p.price_cents,
  costCents: p.cost_cents,
  status: p.status,
  isFeatured: p.is_featured,
  sizeGuideOn: p.size_guide_on,
  sizeChartId: p.size_chart_id,
});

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
  const [stale, setStale] = useState(false);
  const guard = useUnsavedGuard(form.dirty);

  // someone else (or a sub-section save) changed the main fields: refresh the form if it is untouched
  useEffect(() => {
    if (p.updated_at === base.current) return;
    base.current = p.updated_at;
    if (!form.dirty) form.reset(toForm(p));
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
    if ('slug' in c) patch.slug = v.slug.trim();
    if ('description' in c) patch.description = v.description.trim() || null;
    if ('fabricCare' in c) patch.fabricCare = v.fabricCare.trim() || null;
    if ('categoryId' in c) patch.categoryId = v.categoryId;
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
      storeProduct(qc, r);
      form.reset(toForm(r));
      setStale(false);
    }
  }

  const v = form.values;
  const totalAvailable = p.stock.reduce((a, s) => a + s.available, 0);

  return (
    <div className="pb-20">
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
                    onSelect: () =>
                      dup.run({ id: p.id, title: p.title }, {
                        onSuccess: (n) => {
                          storeProduct(qc, n);
                          navigate(`/products/${n.id}`);
                        },
                      }),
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
          <DetailsCard v={v} set={form.set} errors={form.errors} disabled={!canEdit} showSlug />
          <PhotoManager product={p} canEdit={canEdit} />
          <StockSection product={p} canEdit={canEdit} lowStock={me.store?.lowStockThreshold ?? 3} />
        </div>
        <div className="flex flex-col gap-4">
          <VisibilityCard v={v} set={form.set} disabled={!canEdit} />
          <PriceCard v={v} set={form.set} errors={form.errors} disabled={!canEdit} />
          <SizeGuideCard v={v} set={form.set} errors={form.errors} disabled={!canEdit} />
          {v.status === 'published' && p.photos.length === 0 && (
            <Card>
              <InlineAlert tone="warn">This product is published without photos.</InlineAlert>
            </Card>
          )}
        </div>
      </div>
      {canEdit && form.dirty && (
        <div className="no-print fixed inset-x-0 bottom-0 z-30 animate-pop-in border-t border-line bg-card/95 backdrop-blur md:left-16 xl:left-60">
          <div className="mx-auto flex max-w-[1400px] items-center justify-end gap-2 px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-6 lg:px-8">
            <span className="mr-auto hidden text-[13px] text-ink-2 sm:block">{Object.keys(form.errors).length ? <span className="text-danger">Some fields need attention.</span> : 'Unsaved changes'}</span>
            <Button variant="outline" onClick={() => form.reset(toForm(p))}>
              Discard
            </Button>
            <Button loading={update.pending} onClick={save}>
              Save
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
