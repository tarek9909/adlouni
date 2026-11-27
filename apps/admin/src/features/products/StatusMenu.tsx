import { Check, ChevronDown } from 'lucide-react';
import { useAction } from '../../data/actions.ts';
import { cx } from '../../lib/format.ts';
import { Badge } from '../../ui/layout.tsx';
import { Menu } from '../../ui/overlay.tsx';
import { bulkProducts, type BulkProductAction } from './actions.ts';
import { STATUS_LABEL, STATUS_TONE, type ProductRow } from './types.ts';

const ACTION: Record<ProductRow['status'], BulkProductAction> = { published: 'publish', draft: 'draft', hidden: 'hide' };
const HELP: Record<ProductRow['status'], string> = {
  published: 'Shown in the store',
  draft: 'Not in the store yet',
  hidden: 'Taken out of the store',
};

/**
 * The product's status as a badge that opens a menu, so it can be changed from the list
 * or the grid without opening the product. Read-only staff see the plain badge.
 */
export function StatusMenu({ product, canEdit }: { product: Pick<ProductRow, 'id' | 'title' | 'status'>; canEdit: boolean }) {
  const bulk = useAction(bulkProducts);
  const badge = <Badge tone={STATUS_TONE[product.status]}>{STATUS_LABEL[product.status]}</Badge>;
  if (!canEdit) return badge;
  return (
    // the menu is a portal, but React still bubbles its clicks to the row: stop them here
    <span onClick={(e) => e.stopPropagation()} className="inline-flex">
      <Menu
        align="start"
        label={`Status of ${product.title}`}
        trigger={
          <button
            type="button"
            aria-label={`Status of ${product.title}: ${STATUS_LABEL[product.status]}. Change`}
            disabled={bulk.pending}
            className={cx('group inline-flex items-center rounded-xs focus-visible:ring-2 focus-visible:ring-ink focus-visible:outline-none', bulk.pending && 'opacity-60')}
          >
            <Badge tone={STATUS_TONE[product.status]} className="gap-1 pr-1.5 group-hover:brightness-95">
              {STATUS_LABEL[product.status]}
              <ChevronDown className="size-3" aria-hidden />
            </Badge>
          </button>
        }
        items={(['published', 'draft', 'hidden'] as const).map((s) => ({
          label: (
            <span className="flex flex-1 items-center justify-between gap-3">
              <span>
                <span className="block">{STATUS_LABEL[s]}</span>
                <span className="block text-[12px] text-ink-3">{HELP[s]}</span>
              </span>
              {s === product.status && <Check className="size-4" aria-label="Current" />}
            </span>
          ),
          onSelect: () => {
            if (s !== product.status) void bulk.run({ ids: [product.id], action: ACTION[s] });
          },
        }))}
      />
    </span>
  );
}
