import { useQueryClient } from '@tanstack/react-query';
import { Copy, LayoutGrid, List, Plus, Star } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { can, useStaff } from '../../auth/session.ts';
import { useAction } from '../../data/actions.ts';
import { qk } from '../../data/keys.ts';
import { useCursorList } from '../../data/lists.ts';
import { categoryOptions, useCategories } from '../../domain/catalog.ts';
import { Thumb } from '../../domain/ProductPicker.tsx';
import { useSelection, useStoredState, useUrlState } from '../../lib/hooks.ts';
import { money } from '../../lib/format.ts';
import { Button, ButtonLink } from '../../ui/button.tsx';
import { Field, SearchInput, Segmented, Select } from '../../ui/fields.tsx';
import { Card, EmptyState, PageHeader } from '../../ui/layout.tsx';
import { Dialog, Menu } from '../../ui/overlay.tsx';
import { BulkBar, DataTable, type Column } from '../../ui/table.tsx';
import { bulkProducts, duplicateProduct, storeProduct, type BulkProductAction } from './actions.ts';
import { ProductGrid } from './ProductGrid.tsx';
import { ActiveSwitch, FeaturedSwitch } from './ProductToggles.tsx';
import { type ProductRow } from './types.ts';

export default function ProductsPage() {
  const me = useStaff();
  const canEdit = can(me, 'products', 'edit');
  const navigate = useNavigate();
  const qc = useQueryClient();
  const cats = useCategories();
  const [f, setF] = useUrlState({ q: '', category: '', status: '', featured: '', lowStock: '' });
  const query = useMemo(
    () => ({ q: f.q || undefined, category: f.category || undefined, status: f.status || undefined, featured: f.featured || undefined, lowStock: f.lowStock || undefined, limit: 50 }),
    [f.q, f.category, f.status, f.featured, f.lowStock],
  );
  const list = useCursorList<ProductRow>(qk.products.list(query), '/products', query, { staleTime: 5 * 60_000 });
  const [selected, setSelected] = useSelection(JSON.stringify(query));
  const bulk = useAction(bulkProducts);
  const dup = useAction(duplicateProduct);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveTo, setMoveTo] = useState('');
  const ids = [...selected] as number[];
  const filtered = !!(f.q || f.category || f.status || f.featured || f.lowStock);

  const runBulk = (action: BulkProductAction, categoryId?: number) => bulk.run({ ids, action, categoryId }, { onSuccess: () => setSelected(new Set()) });

  const rowMenu = (p: ProductRow) => (
    <Menu
      label={`Actions for ${p.title}`}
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
  );
  const [view, setView] = useStoredState('adl:products-view', 'list', ['list', 'grid'] as const);

  const columns: Column<ProductRow>[] = [
    {
      key: 'title',
      header: 'Product',
      cell: (p) => (
        <span className="flex min-w-0 items-center gap-3">
          <Thumb src={p.cover} alt="" />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 font-medium">
              <span className="truncate">{p.title}</span>
              {p.is_featured && <Star className="size-3.5 shrink-0 fill-current" aria-label="Featured" />}
            </span>
            <span className="block truncate text-[12px] text-ink-3 md:hidden">
              {p.category} · {money(p.price_cents)}
            </span>
          </span>
        </span>
      ),
      mobile: 'title',
    },
    { key: 'category', header: 'Category', cell: (p) => p.category, mobile: 'hide' },
    { key: 'price', header: 'Price', cell: (p) => money(p.price_cents), align: 'right', mobile: 'hide' },
    {
      key: 'stock',
      header: 'In stock',
      cell: (p) => (p.stock_available <= 0 ? <span className="text-danger">Sold out</span> : p.stock_available),
      align: 'right',
      mobile: 'side',
    },
    { key: 'active', header: 'Active', cell: (p) => <ActiveSwitch product={p} canEdit={canEdit} />, mobile: 'extra' },
    { key: 'featured', header: 'Featured', cell: (p) => <FeaturedSwitch product={p} canEdit={canEdit} />, mobile: 'extra' },
    ...(canEdit
      ? [
          {
            key: 'menu',
            header: <span className="sr-only">Actions</span>,
            cell: (p: ProductRow) => (
              <span onClick={(e) => e.stopPropagation()}>
                {rowMenu(p)}
              </span>
            ),
            mobile: 'hide' as const,
            className: 'w-10',
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title="Products"
        actions={
          <>
            <Segmented
              ariaLabel="View"
              value={view}
              onChange={setView}
              options={[
                { value: 'list', label: <span className="flex items-center gap-1.5"><List className="size-4" aria-hidden />List</span> },
                { value: 'grid', label: <span className="flex items-center gap-1.5"><LayoutGrid className="size-4" aria-hidden />Grid</span> },
              ]}
            />
            {canEdit && (
              <ButtonLink to="/products/new" icon={<Plus className="size-4" />}>
                New product
              </ButtonLink>
            )}
          </>
        }
      />
      <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:flex lg:flex-wrap">
        <SearchInput className="sm:col-span-2 lg:w-72" value={f.q} onChange={(q) => setF({ q })} placeholder="Search title" />
        <Select aria-label="Category" className="lg:w-48" value={f.category} onChange={(e) => setF({ category: e.target.value })}>
          <option value="">All categories</option>
          {categoryOptions(cats.data).map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </Select>
        <Select aria-label="Visibility" className="lg:w-40" value={f.status} onChange={(e) => setF({ status: e.target.value })}>
          <option value="">Any visibility</option>
          <option value="published">Published</option>
          <option value="draft">Draft</option>
          <option value="hidden">Hidden</option>
        </Select>
        <Select aria-label="Featured" className="lg:w-40" value={f.featured} onChange={(e) => setF({ featured: e.target.value })}>
          <option value="">Featured or not</option>
          <option value="true">Featured</option>
          <option value="false">Not featured</option>
        </Select>
        <Select aria-label="Stock" className="lg:w-36" value={f.lowStock} onChange={(e) => setF({ lowStock: e.target.value })}>
          <option value="">Any stock</option>
          <option value="true">Low stock</option>
        </Select>
        {filtered && (
          <Button variant="ghost" onClick={() => setF({ q: '', category: '', status: '', featured: '', lowStock: '' })}>
            Clear filters
          </Button>
        )}
      </div>

      {canEdit && (
        <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
          <Button size="sm" variant="outline" onClick={() => runBulk('publish')} disabled={bulk.pending}>
            Publish
          </Button>
          <Button size="sm" variant="outline" onClick={() => runBulk('hide')} disabled={bulk.pending}>
            Hide
          </Button>
          <Button size="sm" variant="outline" onClick={() => runBulk('draft')} disabled={bulk.pending}>
            Move to draft
          </Button>
          <Button size="sm" variant="outline" onClick={() => runBulk('feature')} disabled={bulk.pending}>
            Feature
          </Button>
          <Button size="sm" variant="outline" onClick={() => runBulk('unfeature')} disabled={bulk.pending}>
            Unfeature
          </Button>
          <Button size="sm" variant="outline" onClick={() => setMoveOpen(true)} disabled={bulk.pending}>
            Change category
          </Button>
        </BulkBar>
      )}

      {view === 'grid' ? (
        <div className={list.placeholder ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
          <ProductGrid
            rows={list.rows}
            loading={list.loading}
            error={list.error}
            onRetry={() => list.refetch()}
            canEdit={canEdit}
            selected={selected}
            onSelectedChange={setSelected}
            hasMore={list.hasMore}
            onLoadMore={list.loadMore}
            loadingMore={list.loadingMore}
            menu={rowMenu}
            empty={
                <EmptyState
                  title={filtered ? 'No products match these filters' : 'No products yet'}
                  action={!filtered && canEdit ? <ButtonLink to="/products/new">Add your first product</ButtonLink> : undefined}
                />
            }
          />
        </div>
      ) : (
        <Card padded={false} className={list.placeholder ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
          <DataTable
            rows={list.rows}
            columns={columns}
            rowKey={(p) => p.id}
            rowHref={(p) => `/products/${p.id}`}
            loading={list.loading}
            error={list.error}
            onRetry={() => list.refetch()}
            selected={canEdit ? selected : undefined}
            onSelectedChange={canEdit ? setSelected : undefined}
            hasMore={list.hasMore}
            onLoadMore={list.loadMore}
            loadingMore={list.loadingMore}
            empty={
              <EmptyState
                title={filtered ? 'No products match these filters' : 'No products yet'}
                action={!filtered && canEdit ? <ButtonLink to="/products/new">Add your first product</ButtonLink> : undefined}
              />
            }
          />
        </Card>
      )}

      <Dialog
        open={moveOpen}
        onOpenChange={setMoveOpen}
        title={`Move ${ids.length} products`}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setMoveOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!moveTo}
              loading={bulk.pending}
              onClick={async () => {
                const r = await runBulk('setCategory', Number(moveTo));
                if (r) {
                  setMoveOpen(false);
                  setMoveTo('');
                }
              }}
            >
              Move
            </Button>
          </>
        }
      >
        <Field label="New category">
          <Select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
            <option value="">Choose…</option>
            {categoryOptions(cats.data).map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
      </Dialog>
    </>
  );
}
