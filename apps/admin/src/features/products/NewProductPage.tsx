import { useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { can, useStaff } from '../../auth/session.ts';
import { useAction } from '../../data/actions.ts';
import { useSizeSets } from '../../domain/catalog.ts';
import { useForm, useUnsavedGuard } from '../../lib/hooks.ts';
import { Button } from '../../ui/button.tsx';
import { Checkbox, Field, TextInput } from '../../ui/fields.tsx';
import { Card, InlineAlert, PageHeader } from '../../ui/layout.tsx';
import { Forbidden } from '../../app/pages.tsx';
import { createProduct, storeProduct } from './actions.ts';
import { DetailsCard, PriceCard, SizeGuideCard, SizeSetSelect, validateProduct, VisibilityCard, type ProductFormValues } from './ProductFields.tsx';

const EMPTY: ProductFormValues = {
  title: '',
  slug: '',
  description: '',
  fabricCare: '',
  categoryId: null,
  sizeSetId: null,
  priceCents: null,
  costCents: null,
  status: 'draft',
  isFeatured: false,
  sizeGuideOn: false,
  sizeChartId: null,
};

/** Step 1: the basics, sizes and colours. Photos and stock follow on the product page. */
export default function NewProductPage() {
  const me = useStaff();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const sets = useSizeSets();
  const form = useForm(EMPTY);
  const [sizeIds, setSizeIds] = useState<number[]>([]);
  const [colours, setColours] = useState<{ name: string; hex: string }[]>([]);
  const [colour, setColour] = useState({ name: '', hex: '#111111' });
  const create = useAction(createProduct);
  const guard = useUnsavedGuard(form.dirty);

  // the first size set is the usual choice: pick it and tick all its sizes
  useEffect(() => {
    if (!form.values.sizeSetId && sets.data?.length) {
      form.set('sizeSetId', sets.data[0]!.id);
      setSizeIds(sets.data[0]!.sizes.map((s) => s.id));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sets.data]);

  if (!can(me, 'products', 'edit')) return <Forbidden />;
  const v = form.values;
  const set = sets.data?.find((s) => s.id === v.sizeSetId);

  function addColour() {
    const name = colour.name.trim();
    if (!name || colours.some((c) => c.name.toLowerCase() === name.toLowerCase())) return;
    setColours((cs) => [...cs, { name, hex: colour.hex.toUpperCase() }]);
    setColour({ name: '', hex: colour.hex });
  }

  async function save() {
    const e = validateProduct(v);
    if (!sizeIds.length) e.sizes = 'Tick at least one size.';
    if (!colours.length) e.colours = 'Add at least one colour (for example the main colour of the item).';
    form.setErrors(e);
    if (Object.keys(e).length) return;
    const p = await create.run(
      {
        title: v.title.trim(),
        description: v.description.trim() || null,
        fabricCare: v.fabricCare.trim() || null,
        categoryId: v.categoryId!,
        sizeSetId: v.sizeSetId!,
        priceCents: v.priceCents!,
        costCents: v.costCents,
        status: v.status,
        isFeatured: v.isFeatured,
        sizeGuideOn: v.sizeGuideOn,
        sizeChartId: v.sizeGuideOn ? v.sizeChartId : null,
        sizeIds,
        colours,
      },
      { onFieldErrors: form.setServerErrors },
    );
    if (p) {
      guard.allowLeave();
      storeProduct(qc, p);
      navigate(`/products/${p.id}?new=1#photos`, { replace: true });
    }
  }

  return (
    <div className="pb-20">
      <PageHeader back={{ to: '/products', label: 'Products' }} title="New product" description="Start with the basics. You add photos and stock on the next screen." />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <DetailsCard v={v} set={form.set} errors={form.errors} />
          <Card title="Sizes and colours">
            <div className="flex flex-col gap-5">
              <SizeSetSelect
                value={v.sizeSetId}
                error={form.errors.sizeSetId}
                onChange={(id) => {
                  form.set('sizeSetId', id);
                  setSizeIds(sets.data?.find((s) => s.id === id)?.sizes.map((s) => s.id) ?? []);
                }}
              />
              {set && (
                <Field label="Sizes offered" error={form.errors.sizes}>
                  <div className="flex flex-wrap gap-x-5 gap-y-2">
                    {set.sizes.map((s) => (
                      <Checkbox key={s.id} label={s.label} checked={sizeIds.includes(s.id)} onChange={(on) => setSizeIds((ids) => (on ? [...ids, s.id] : ids.filter((x) => x !== s.id)))} />
                    ))}
                  </div>
                </Field>
              )}
              <Field label="Colours" error={form.errors.colours}>
                <div className="flex flex-wrap gap-2">
                  {colours.map((c) => (
                    <span key={c.name} className="inline-flex h-9 items-center gap-2 rounded-sm border border-line-strong pr-1 pl-2 text-sm">
                      <span className="size-4 rounded-full border border-black/10" style={{ background: c.hex }} />
                      {c.name}
                      <button type="button" aria-label={`Remove ${c.name}`} className="rounded-xs p-1 text-ink-3 hover:bg-muted hover:text-ink" onClick={() => setColours((cs) => cs.filter((x) => x !== c))}>
                        <X className="size-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="mt-2 flex gap-2">
                  <input type="color" aria-label="Colour swatch" value={colour.hex} onChange={(e) => setColour((c) => ({ ...c, hex: e.target.value }))} className="h-10 w-12 shrink-0 cursor-pointer rounded-sm border border-line-strong bg-card p-1" />
                  <TextInput
                    placeholder="Colour name, e.g. Sand"
                    value={colour.name}
                    maxLength={60}
                    onChange={(e) => setColour((c) => ({ ...c, name: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addColour();
                      }
                    }}
                  />
                  <Button variant="outline" icon={<Plus className="size-4" />} onClick={addColour} disabled={!colour.name.trim()}>
                    Add
                  </Button>
                </div>
              </Field>
            </div>
          </Card>
        </div>
        <div className="flex flex-col gap-4">
          <PriceCard v={v} set={form.set} errors={form.errors} />
          <VisibilityCard v={v} set={form.set} />
          <SizeGuideCard v={v} set={form.set} errors={form.errors} />
        </div>
      </div>
      <div className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card/95 backdrop-blur md:left-16 xl:left-60">
        <div className="mx-auto flex max-w-[1400px] items-center justify-end gap-2 px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-6 lg:px-8">
          {Object.keys(form.errors).length > 0 && <span className="mr-auto hidden text-[13px] text-danger sm:block">Some fields need attention.</span>}
          <Button variant="outline" onClick={() => navigate('/products')}>
            Cancel
          </Button>
          <Button loading={create.pending} onClick={save}>
            Create product
          </Button>
        </div>
      </div>
      {v.status === 'published' && <div className="mt-4"><InlineAlert tone="warn">Published products appear in the store as soon as they are created, before you add photos and stock. Draft is safer.</InlineAlert></div>}
    </div>
  );
}
