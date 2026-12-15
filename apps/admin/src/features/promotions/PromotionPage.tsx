import { useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { can, useStaff } from '../../auth/session.ts';
import { useAction } from '../../data/actions.ts';
import { api, type WithEtag } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { categoryOptions, useCategories } from '../../domain/catalog.ts';
import { Thumb, useProductSearch } from '../../domain/ProductPicker.tsx';
import { useForm, useUnsavedGuard } from '../../lib/hooks.ts';
import { isoToLocalInput, localInputToIso, money, timeZone } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { Checkbox, Field, MoneyInput, NumberInput, SearchInput, Segmented, Switch, TextField , TextInput } from '../../ui/fields.tsx';
import { Badge, Card, ErrorState, InlineAlert, PageHeader, PageSkeleton } from '../../ui/layout.tsx';
import { ConfirmDialog } from '../../ui/overlay.tsx';
import { changedBody, createPromotion, DEFAULT_VALUE, discountText, promotionCommand, STATUS_TEXT, STATUS_TONE, updatePromotion, type PromotionBody, type PromotionDetail, type PromoKind, type PromoTarget } from './shared.ts';

interface Values extends Record<string, unknown> {
  name: string;
  kind: PromoKind;
  value: number | null;
  minOrderCents: number | null;
  target: PromoTarget;
  products: { id: number; title: string }[];
  categoryIds: number[];
  startsAt: string; // datetime-local in store time
  endsAt: string;
  noEnd: boolean;
}

// the current minute, rounded down: a promotion created "now" is running at once, not "scheduled" for up to a minute
const nowLocal = () => isoToLocalInput(new Date(Math.floor(Date.now() / 60000) * 60000).toISOString());

const fromDetail = (p: PromotionDetail): Values => ({
  name: p.name,
  kind: p.kind,
  value: p.value,
  minOrderCents: p.min_order_cents,
  target: p.target,
  products: p.products,
  categoryIds: p.categories.map((c) => c.id),
  startsAt: isoToLocalInput(p.starts_at),
  endsAt: isoToLocalInput(p.ends_at),
  noEnd: !p.ends_at,
});

const EMPTY = (): Values => ({ name: '', kind: 'percent', value: 20, minOrderCents: null, target: 'store', products: [], categoryIds: [], startsAt: nowLocal(), endsAt: '', noEnd: true });

export default function PromotionPage() {
  const params = useParams();
  const id = params.id ? Number(params.id) : null;
  const q = useQuery({
    queryKey: qk.promotions.detail(id ?? 0),
    queryFn: ({ signal }) => api.getWithEtag<PromotionDetail>(`/promotions/${id}`, { signal }),
    enabled: !!id,
    staleTime: 30_000,
  });
  // the form needs the categories: start them now, next to the promotion, instead of after it (same cache)
  useCategories();
  const me = useStaff();
  // a viewer can't create: send them to the list instead of an empty, disabled form
  const viewerOnNew = !id && !can(me, 'promotions', 'edit');
  useEffect(() => {
    if (viewerOnNew) toast.info('You can view promotions but not create them.');
  }, [viewerOnNew]);
  if (viewerOnNew) return <Navigate to="/promotions" replace />;
  if (id && q.isLoading) return <PageSkeleton />;
  if (id && (q.error || !q.data)) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return <PromotionForm key={id ?? 'new'} existing={q.data ?? null} />;
}

interface Preview {
  productCount: number | null;
  example: { sentence: string } | null;
  freeCount?: number;
  freeProducts?: string[];
  cheapest?: { title: string; priceCents: number } | null;
  warning?: string | null;
}

function toBody(v: Values): PromotionBody | string {
  if (!v.name.trim()) return 'Give the promotion a name.';
  if (!v.value || v.value < 1) return 'Enter the discount.';
  if (v.kind === 'percent' && v.value > 100) return 'A percentage cannot be over 100.';
  if (v.kind === 'order_amount' && !v.minOrderCents) return 'Enter the minimum order amount.';
  if (v.target === 'products' && !v.products.length) return 'Choose at least one product.';
  if (v.target === 'categories' && !v.categoryIds.length) return 'Choose at least one category.';
  const startsAt = localInputToIso(v.startsAt);
  if (!startsAt) return 'Enter a start date.';
  const endsAt = v.noEnd ? null : localInputToIso(v.endsAt);
  if (!v.noEnd && !endsAt) return 'Enter an end date or choose No end date.';
  if (endsAt && endsAt <= startsAt) return 'The end must be after the start.';
  return {
    name: v.name.trim(),
    kind: v.kind,
    value: v.value,
    minOrderCents: v.kind === 'order_amount' ? v.minOrderCents : null,
    target: v.kind === 'order_amount' ? 'store' : v.target,
    productIds: v.target === 'products' ? v.products.map((p) => p.id) : [],
    categoryIds: v.target === 'categories' ? v.categoryIds : [],
    startsAt,
    endsAt,
  };
}

function PromotionForm({ existing }: { existing: WithEtag<PromotionDetail> | null }) {
  const me = useStaff();
  const canEdit = can(me, 'promotions', 'edit');
  const navigate = useNavigate();
  const qc = useQueryClient();
  const p = existing?.data;
  const form = useForm<Values>(p ? fromDetail(p) : EMPTY());
  const guard = useUnsavedGuard(form.dirty);
  const create = useAction(createPromotion);
  const update = useAction(updatePromotion);
  const cmd = useAction(promotionCommand);
  const cats = useCategories();
  const [error, setError] = useState<string | null>(null);
  const [endOpen, setEndOpen] = useState(false);
  const [productQ, setProductQ] = useState('');
  const search = useProductSearch(productQ, { enabled: form.values.target === 'products' && canEdit });
  const v = form.values;
  const body = useMemo(() => toBody(v), [v]);

  // live preview: "Customers pay $32 instead of $40 on 9 products"
  const [preview, setPreview] = useState<Preview | null>(null);
  const [savedWarning, setSavedWarning] = useState<string | null>(null);
  useEffect(() => {
    if (!canEdit || typeof body === 'string') return setPreview(null);
    const ctl = new AbortController();
    const t = setTimeout(() => {
      api
        .post<Preview>('/promotions/preview', body, { signal: ctl.signal })
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 400);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [body, canEdit]);

  async function save() {
    setError(null);
    if (typeof body === 'string') return setError(body);
    if (!p) {
      const r = await create.run(body);
      if (r) {
        if (r.warning) toast.warning(r.warning, { duration: 12_000 });
        guard.allowLeave();
        qc.setQueryData(qk.promotions.detail(r.id), { data: r, etag: `W/"${Date.parse(r.updated_at)}"` });
        navigate(`/promotions/${r.id}`, { replace: true });
      }
    } else {
      // only the fields that changed: saving a new name must not send the dates again
      const patch = changedBody(body, Object.keys(form.changed));
      const r = await update.run({ id: p.id, patch, etag: existing!.etag });
      if (r) {
        setSavedWarning(r.warning ?? null);
        qc.setQueryData(qk.promotions.detail(r.id), { data: r, etag: `W/"${Date.parse(r.updated_at)}"` });
        form.reset(fromDetail(r));
      }
    }
  }

  // Pause, Resume and End now answer with the promotion as it is now: the form takes it as its starting point
  async function runCommand(c: 'pause' | 'resume' | 'end') {
    if (!p) return false;
    const r = await cmd.run({ id: p.id, cmd: c, name: p.name });
    if (!r) return false;
    qc.setQueryData(qk.promotions.detail(r.id), { data: r, etag: `W/"${Date.parse(r.updated_at)}"` });
    form.reset(fromDetail(r));
    setSavedWarning(null);
    return true;
  }

  const ended = p?.status === 'ended';
  const toggleCat = (id: number, on: boolean) => form.set('categoryIds', on ? [...v.categoryIds, id] : v.categoryIds.filter((x) => x !== id));

  return (
    <div className="pb-20">
      {guard.dialog}
      <PageHeader
        back={{ to: '/promotions', label: 'Promotions' }}
        title={p ? p.name : 'New promotion'}
        description={
          p ? (
            <span className="flex items-center gap-2">
              <Badge tone={STATUS_TONE[p.status]}>{STATUS_TEXT[p.status]}</Badge> {discountText(p.kind, p.value, p.min_order_cents)}
            </span>
          ) : (
            `Times are in the store's time zone (${timeZone()}).`
          )
        }
        actions={
          p &&
          canEdit && (
            <>
              {(p.status === 'running' || p.status === 'scheduled') && (
                <Button size="sm" variant="outline" loading={cmd.pending} onClick={() => runCommand('pause')}>
                  Pause
                </Button>
              )}
              {p.status === 'paused' && (
                <Button size="sm" variant="outline" loading={cmd.pending} onClick={() => runCommand('resume')}>
                  Resume
                </Button>
              )}
              {!ended && (
                <Button size="sm" variant="danger" onClick={() => setEndOpen(true)}>
                  End now
                </Button>
              )}
            </>
          )
        }
      />
      {ended && (
        <div className="mb-4">
          <InlineAlert tone="info">This promotion has ended. Change its dates to run it again.</InlineAlert>
        </div>
      )}
      <fieldset disabled={!canEdit} className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card title="Discount">
            <div className="flex flex-col gap-4">
              <TextField label="Name" hint="Only staff see this" value={v.name} maxLength={120} onChange={(e) => form.set('name', e.target.value)} placeholder="Winter sale" />
              <Field label="Type">
                <Segmented
                  ariaLabel="Type"
                  value={v.kind}
                  onChange={(k) => {
                    if (k === v.kind) return;
                    form.set('kind', k);
                    // 20% must not turn into $0.20: each type starts at its own default
                    form.set('value', DEFAULT_VALUE[k]);
                  }}
                  options={[
                    { value: 'percent', label: 'Percent' },
                    { value: 'fixed', label: 'Amount per item' },
                    { value: 'order_amount', label: 'Amount off order' },
                  ]}
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                {v.kind === 'percent' ? (
                  <Field label="Percent off">
                    <div className="relative">
                      <NumberInput value={v.value} onChange={(n) => form.set('value', n)} min={0} max={100} className="pr-8" />
                      <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-ink-3">%</span>
                    </div>
                  </Field>
                ) : (
                  <Field label={v.kind === 'fixed' ? 'Amount off each item' : 'Amount off the order'}>
                    <MoneyInput value={v.value} onChange={(c) => form.set('value', c)} />
                  </Field>
                )}
                {v.kind === 'order_amount' && (
                  <Field label="When the order is at least">
                    <MoneyInput value={v.minOrderCents} onChange={(c) => form.set('minOrderCents', c)} />
                  </Field>
                )}
              </div>
            </div>
          </Card>

          {v.kind !== 'order_amount' && (
            <Card title="Applies to">
              <div className="flex flex-col gap-4">
                <Segmented
                  ariaLabel="Applies to"
                  value={v.target}
                  onChange={(t) => form.set('target', t)}
                  options={[
                    { value: 'store', label: 'Whole store' },
                    { value: 'categories', label: 'Categories' },
                    { value: 'products', label: 'Products' },
                  ]}
                />
                {v.target === 'categories' && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {categoryOptions(cats.data).map((c) => (
                      <Checkbox key={c.id} label={c.label} checked={v.categoryIds.includes(c.id)} onChange={(on) => toggleCat(c.id, on)} />
                    ))}
                  </div>
                )}
                {v.target === 'products' && (
                  <div className="flex flex-col gap-3">
                    {v.products.length > 0 && (
                      <ul className="flex flex-wrap gap-2">
                        {v.products.map((x) => (
                          <li key={x.id} className="inline-flex h-8 items-center gap-1 rounded-sm bg-muted pr-1 pl-2.5 text-[13px]">
                            <span className="max-w-56 truncate">{x.title}</span>
                            <button type="button" aria-label={`Remove ${x.title}`} className="rounded-xs p-1 hover:bg-muted-2" onClick={() => form.set('products', v.products.filter((y) => y.id !== x.id))}>
                              <X className="size-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {canEdit && (
                      <>
                        <SearchInput value={productQ} onChange={setProductQ} placeholder="Search products to add" />
                        <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-sm border border-line">
                          {search.data?.items
                            .filter((r) => !v.products.some((x) => x.id === r.id))
                            .map((r) => (
                              <li key={r.id}>
                                <button type="button" className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted" onClick={() => form.set('products', [...v.products, { id: r.id, title: r.title }])}>
                                  <Thumb src={r.cover} alt="" className="size-8" />
                                  <span className="min-w-0 flex-1 truncate text-sm">{r.title}</span>
                                  <span className="text-[12px] text-ink-3">{money(r.price_cents)}</span>
                                </button>
                              </li>
                            ))}
                        </ul>
                      </>
                    )}
                  </div>
                )}
              </div>
            </Card>
          )}
        </div>

        <div className="flex flex-col gap-4">
          <Card title="When">
            <div className="flex flex-col gap-4">
              <Field label="Starts" hint={`Store time (${timeZone()})`}>
                <TextInput type="datetime-local" value={v.startsAt} onChange={(e) => form.set('startsAt', e.target.value)} />
              </Field>
              <Switch checked={v.noEnd} onChange={(b) => form.set('noEnd', b)} label="No end date" description="Runs until you end it" />
              {!v.noEnd && (
                <Field label="Ends">
                  <TextInput type="datetime-local" value={v.endsAt} min={v.startsAt} onChange={(e) => form.set('endsAt', e.target.value)} />
                </Field>
              )}
            </div>
          </Card>
          <Card title="Preview">
            {typeof body === 'string' ? (
              <p className="text-[13px] text-ink-3">{body}</p>
            ) : preview ? (
              <div className="flex flex-col gap-1 text-sm">
                {preview.example ? <p>{preview.example.sentence}</p> : <p>{discountText(body.kind, body.value, body.minOrderCents)} for every order that qualifies.</p>}
                {preview.productCount !== null && <p className="text-[13px] text-ink-2">{preview.productCount} published products affected</p>}
                {(preview.freeCount ?? 0) > 0 && (
                  <InlineAlert tone="warn">
                    {preview.freeCount === 1 ? '1 product would be free' : `${preview.freeCount} products would be free`}: {preview.freeProducts?.join(', ')}
                    {(preview.freeCount ?? 0) > (preview.freeProducts?.length ?? 0) ? ' and more' : ''}.{preview.cheapest ? ` The cheapest in this offer is ${preview.cheapest.title} at ${money(preview.cheapest.priceCents)}.` : ''}
                  </InlineAlert>
                )}
                {!(preview.freeCount ?? 0) && preview.warning && <InlineAlert tone="warn">{preview.warning}</InlineAlert>}
              </div>
            ) : (
              <p className="text-[13px] text-ink-3">{discountText(v.kind, v.value ?? 0, v.minOrderCents)}</p>
            )}
          </Card>
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          {savedWarning && <InlineAlert tone="warn">Saved. {savedWarning}</InlineAlert>}
        </div>
      </fieldset>

      {canEdit && (!p || form.dirty) && (
        <div className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card/95 backdrop-blur md:left-16 xl:left-60">
          <div className="mx-auto flex max-w-[1400px] items-center justify-end gap-2 px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-6 lg:px-8">
            <Button variant="outline" onClick={() => (p ? form.reset(fromDetail(p)) : navigate('/promotions'))}>
              {p ? 'Discard' : 'Cancel'}
            </Button>
            <Button loading={create.pending || update.pending} onClick={save}>
              {p ? 'Save' : 'Create promotion'}
            </Button>
          </div>
        </div>
      )}
      {p && (
        <ConfirmDialog
          open={endOpen}
          onOpenChange={setEndOpen}
          title={`End “${p.name}” now?`}
          description="Prices go back to normal straight away. Orders already placed keep their discount."
          confirmLabel="End now"
          danger
          onConfirm={() => runCommand('end')}
        />
      )}
    </div>
  );
}
