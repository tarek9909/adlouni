import { Link } from 'react-router';
import { categoryOptions, useCategories, useSizeCharts, useSizeSets } from '../../domain/catalog.ts';
import { money } from '../../lib/format.ts';
import { Field, MoneyInput, Segmented, Select, Switch, TextArea, TextField } from '../../ui/fields.tsx';
import { Card } from '../../ui/layout.tsx';

export interface ProductFormValues extends Record<string, unknown> {
  title: string;
  slug: string;
  description: string;
  fabricCare: string;
  categoryId: number | null;
  sizeSetId: number | null;
  priceCents: number | null;
  costCents: number | null;
  status: 'draft' | 'published' | 'hidden';
  isFeatured: boolean;
  sizeGuideOn: boolean;
  sizeChartId: number | null;
}

type SetFn = <K extends keyof ProductFormValues>(k: K, v: ProductFormValues[K]) => void;

export function validateProduct(v: ProductFormValues): Record<string, string> {
  const e: Record<string, string> = {};
  if (!v.title.trim()) e.title = 'Give the product a title.';
  if (!v.categoryId) e.categoryId = 'Choose a category.';
  if (!v.sizeSetId) e.sizeSetId = 'Choose a size set.';
  if (!v.priceCents || v.priceCents < 1) e.priceCents = 'Enter a price.';
  if (v.sizeGuideOn && !v.sizeChartId) e.sizeChartId = 'Choose a size chart, or turn the size guide off.';
  return e;
}

export function DetailsCard({ v, set, errors, disabled, renameHint }: { v: ProductFormValues; set: SetFn; errors: Record<string, string>; disabled?: boolean; renameHint?: boolean }) {
  const cats = useCategories();
  return (
    <Card title="Details">
      <fieldset disabled={disabled} className="flex flex-col gap-4">
        <TextField
          label="Title"
          value={v.title}
          maxLength={200}
          onChange={(e) => set('title', e.target.value)}
          error={errors.title}
          placeholder="Relaxed cotton hoodie"
          hint={renameHint ? 'Changing the name changes the page address. Links already shared still work: they go to the new address.' : undefined}
        />
        <Field label="Description" optional error={errors.description}>
          <TextArea rows={5} maxLength={10000} value={v.description} onChange={(e) => set('description', e.target.value)} />
        </Field>
        <Field label="Fabric and care" optional>
          <TextArea rows={3} maxLength={5000} value={v.fabricCare} onChange={(e) => set('fabricCare', e.target.value)} placeholder="100% cotton. Machine wash cold." />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Category" error={errors.categoryId}>
            <Select value={v.categoryId ?? ''} onChange={(e) => set('categoryId', e.target.value ? Number(e.target.value) : null)} invalid={!!errors.categoryId}>
              <option value="">Choose…</option>
              {categoryOptions(cats.data).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                  {!c.visible ? ' (hidden)' : ''}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </fieldset>
    </Card>
  );
}

export function PriceCard({ v, set, errors, disabled, saleNote }: { v: ProductFormValues; set: SetFn; errors: Record<string, string>; disabled?: boolean; saleNote?: React.ReactNode }) {
  const margin = v.priceCents && v.costCents != null ? v.priceCents - v.costCents : null;
  return (
    <Card title="Price">
      <fieldset disabled={disabled} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
        <Field label="Price" error={errors.priceCents}>
          <MoneyInput value={v.priceCents} onChange={(c) => set('priceCents', c)} invalid={!!errors.priceCents} />
        </Field>
        <Field label="Cost" optional hint={margin != null ? `Margin ${money(margin)}` : 'Only you see this'}>
          <MoneyInput value={v.costCents} onChange={(c) => set('costCents', c)} />
        </Field>
      </fieldset>
      {saleNote && <div className="mt-3">{saleNote}</div>}
    </Card>
  );
}

export function VisibilityCard({ v, set, disabled }: { v: ProductFormValues; set: SetFn; disabled?: boolean }) {
  return (
    <Card title="Visibility">
      <div className="flex flex-col gap-4">
        <Segmented
          ariaLabel="Visibility"
          value={v.status}
          onChange={(s) => !disabled && set('status', s)}
          options={[
            { value: 'published', label: 'Published' },
            { value: 'draft', label: 'Draft' },
            { value: 'hidden', label: 'Hidden' },
          ]}
        />
        <p className="-mt-2 text-[12px] text-ink-3">
          {v.status === 'published' ? 'Shown in the store.' : v.status === 'draft' ? 'Not shown yet; finish it first.' : 'Taken off the store; links show “not available”.'}
        </p>
        <Switch checked={v.isFeatured} onChange={(b) => set('isFeatured', b)} disabled={disabled} label="Featured" description="Shown in Featured on the home page" />
      </div>
    </Card>
  );
}

export function SizeGuideCard({ v, set, errors, disabled }: { v: ProductFormValues; set: SetFn; errors: Record<string, string>; disabled?: boolean }) {
  const charts = useSizeCharts();
  return (
    <Card title="Size guide">
      <div className="flex flex-col gap-3">
        <Switch checked={v.sizeGuideOn} onChange={(b) => set('sizeGuideOn', b)} disabled={disabled} label="Show a size guide" description="Optional. Shoppers see a measurement table." />
        {v.sizeGuideOn && (
          <Field label="Size chart" error={errors.sizeChartId} hint={<Link to="/sizes#charts" className="underline">Create or edit charts</Link>}>
            <Select value={v.sizeChartId ?? ''} disabled={disabled} onChange={(e) => set('sizeChartId', e.target.value ? Number(e.target.value) : null)} invalid={!!errors.sizeChartId}>
              <option value="">Choose…</option>
              {charts.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>
    </Card>
  );
}

export const SIZE_SET_LOCK_TEXT = {
  stock: 'The size set can change only while nothing is in stock. Set the stock to 0 in every size first.',
  orders: 'This product has been ordered, so its size set cannot change. Duplicate it and choose the other size set for the copy.',
} as const;

/**
 * `lock` says why the size set cannot change any more (the API tells: stock above 0, or the product has
 * been ordered); the select is then disabled and the reason is written under it (audit P3.4).
 */
export function SizeSetSelect({ value, onChange, error, disabled, lock, hint }: { value: number | null; onChange: (id: number | null) => void; error?: string; disabled?: boolean; lock?: 'stock' | 'orders' | null; hint?: React.ReactNode }) {
  const sets = useSizeSets();
  return (
    <Field
      label="Size set"
      error={error}
      hint={
        lock ? (
          SIZE_SET_LOCK_TEXT[lock]
        ) : (
          <>
            {hint}
            {hint ? ' ' : null}
            <Link to="/sizes" className="underline">
              Manage size sets
            </Link>
          </>
        )
      }
    >
      <Select value={value ?? ''} disabled={disabled || !!lock} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} invalid={!!error}>
        <option value="">Choose…</option>
        {sets.data?.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name} ({s.sizes.map((z) => z.label).join(', ')})
          </option>
        ))}
      </Select>
    </Field>
  );
}
