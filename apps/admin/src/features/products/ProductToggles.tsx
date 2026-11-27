import { useState } from 'react';
import { useAction } from '../../data/actions.ts';
import { Switch } from '../../ui/fields.tsx';
import { Badge } from '../../ui/layout.tsx';
import { bulkProducts, type BulkProductAction } from './actions.ts';
import type { ProductRow } from './types.ts';

/**
 * A switch that saves one product flag straight from the list or the grid.
 * It shows the new position at once and falls back if the save fails.
 */
function QuickSwitch({ on, label, onAction, offAction, id, canEdit }: { on: boolean; label: string; onAction: BulkProductAction; offAction: BulkProductAction; id: number; canEdit: boolean }) {
  const bulk = useAction(bulkProducts);
  const [shown, setShown] = useState<boolean | null>(null);
  const value = shown ?? on;
  return (
    // React bubbles the click to the row link: stop it here
    <span onClick={(e) => e.stopPropagation()} className="inline-flex">
      <Switch
        checked={value}
        ariaLabel={label}
        disabled={!canEdit || bulk.pending}
        onChange={async (next) => {
          setShown(next);
          await bulk.run({ ids: [id], action: next ? onAction : offAction }, { silent: true });
          setShown(null);
        }}
      />
    </span>
  );
}

/** Active = published in the store; off = hidden. A draft shows as off, with a "Draft" tag. */
export function ActiveSwitch({ product, canEdit }: { product: Pick<ProductRow, 'id' | 'title' | 'status'>; canEdit: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <QuickSwitch id={product.id} canEdit={canEdit} on={product.status === 'published'} onAction="publish" offAction="hide" label={`${product.title} active in the store`} />
      {product.status === 'draft' && <Badge tone="neutral">Draft</Badge>}
    </span>
  );
}

export function FeaturedSwitch({ product, canEdit }: { product: Pick<ProductRow, 'id' | 'title' | 'is_featured'>; canEdit: boolean }) {
  return <QuickSwitch id={product.id} canEdit={canEdit} on={product.is_featured} onAction="feature" offAction="unfeature" label={`${product.title} featured on the home page`} />;
}
