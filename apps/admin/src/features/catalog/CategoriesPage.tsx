import { useQueryClient } from '@tanstack/react-query';
import { ImageOff, ImagePlus, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { can, useStaff } from '../../auth/session.ts';
import { defineAction, useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { useCategories, type Category } from '../../domain/catalog.ts';
import { SortableList } from '../../domain/Sortable.tsx';
import { Button, IconButton } from '../../ui/button.tsx';
import { Field, Select, Switch, TextArea, TextField } from '../../ui/fields.tsx';
import { Badge, Card, EmptyState, ErrorState, InlineAlert, PageHeader, Skeleton } from '../../ui/layout.tsx';
import { Dialog } from '../../ui/overlay.tsx';

interface CatBody {
  name: string;
  slug?: string;
  parentId: number | null;
  isVisible: boolean;
  blurb: string | null;
}
const keys = () => [qk.categories, ['products', 'list'], ['store-config']];

const saveCategory = defineAction({
  id: 'catalog.saveCategory',
  area: 'catalog',
  level: 'edit',
  describe: (i: { id?: number; body: CatBody }) => `${i.id ? 'Update' : 'Create'} category ${i.body.name}`,
  run: (i: { id?: number; body: CatBody; etag?: string }) => (i.id ? api.patch<Category>(`/categories/${i.id}`, i.body, { ifMatch: i.etag }) : api.post<Category>('/categories', i.body)),
  invalidates: () => keys(),
  success: (_o, i) => (i.id ? 'Category saved' : `${i.body.name} created`),
});
const setCategoryImage = defineAction({
  id: 'catalog.categoryImage',
  area: 'catalog',
  level: 'edit',
  describe: (i: { id: number; file: File | null }) => (i.file ? `Change the picture of category #${i.id}` : `Remove the picture of category #${i.id}`),
  run: (i: { id: number; file: File | null }) => {
    if (!i.file) return api.del(`/categories/${i.id}/image`).then(() => true);
    const f = new FormData();
    f.append('image', i.file);
    return api.upload('PUT', `/categories/${i.id}/image`, f).then(() => true);
  },
  invalidates: () => keys(),
  success: false,
});
const reorderCategories = defineAction({
  id: 'catalog.reorderCategories',
  area: 'catalog',
  level: 'edit',
  describe: () => 'Reorder categories',
  // 204 has no body: return true so callers can tell success from failure
  run: (i: { ids: number[] }) => api.put('/categories/order', i).then(() => true),
  invalidates: () => keys(),
  success: false,
});

export default function CategoriesPage() {
  const me = useStaff();
  const canEdit = can(me, 'catalog', 'edit');
  const qc = useQueryClient();
  const cats = useCategories();
  const reorder = useAction(reorderCategories);
  const [editing, setEditing] = useState<Category | 'new' | null>(null);

  // top-level categories with their children underneath
  const groups = useMemo(() => {
    const all = cats.data ?? [];
    const top = all.filter((c) => !c.parent_id || !all.some((p) => p.id === c.parent_id)).sort((a, b) => a.sort_order - b.sort_order);
    return top.map((t) => ({ ...t, children: all.filter((c) => c.parent_id === t.id).sort((a, b) => a.sort_order - b.sort_order) }));
  }, [cats.data]);

  function onReorder(next: typeof groups) {
    const ids = next.flatMap((g) => [g.id, ...g.children.map((c) => c.id)]);
    const order = new Map(ids.map((id, i) => [id, i + 1]));
    qc.setQueryData<Category[]>(qk.categories, (old) => old?.map((c) => ({ ...c, sort_order: order.get(c.id) ?? c.sort_order })));
    reorder.run({ ids }).then((r) => {
      if (!r) void qc.invalidateQueries({ queryKey: qk.categories });
    });
  }

  return (
    <>
      <PageHeader
        title="Categories"
        description="Drag to set the order shown in the store menu. A category with products cannot be deleted; hide it instead."
        actions={
          canEdit && (
            <Button icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
              New category
            </Button>
          )
        }
      />
      <Card padded={false}>
        {cats.error ? (
          <ErrorState error={cats.error} onRetry={() => cats.refetch()} />
        ) : !cats.data ? (
          <div className="space-y-2 p-5">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : !groups.length ? (
          <EmptyState title="No categories yet" action={canEdit ? <Button onClick={() => setEditing('new')}>Create the first one</Button> : undefined} />
        ) : (
          <SortableList
            items={groups}
            disabled={!canEdit}
            onReorder={onReorder}
            className="divide-y divide-line"
            render={(g, handle) => (
              <div>
                <CatRow c={g} handle={handle} canEdit={canEdit} onEdit={() => setEditing(g)} />
                {g.children.map((c) => (
                  <div key={c.id} className="border-t border-line pl-8">
                    <CatRow c={c} canEdit={canEdit} onEdit={() => setEditing(c)} />
                  </div>
                ))}
              </div>
            )}
          />
        )}
      </Card>
      {editing && <CategoryDialog cat={editing === 'new' ? null : editing} all={cats.data ?? []} onClose={() => setEditing(null)} />}
    </>
  );
}

function CatRow({ c, handle, canEdit, onEdit }: { c: Category; handle?: React.ReactNode; canEdit: boolean; onEdit: () => void }) {
  return (
    <div className="flex items-center gap-2 px-3 py-2.5 sm:px-4">
      {handle ?? <span className="w-8" />}
      {c.image ? (
        <img src={c.image} alt="" loading="lazy" className="size-11 shrink-0 rounded-xs border border-line object-cover" />
      ) : (
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xs border border-dashed border-line-strong text-ink-3" title="No picture">
          <ImageOff className="size-4" aria-label="No picture" />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 font-medium">
          <span className="truncate">{c.name}</span>
          {!c.is_visible && <Badge>Hidden</Badge>}
        </p>
      </div>
      <Link to={`/products?category=${c.id}`} className="text-[13px] text-ink-2 hover:underline">
        {c.product_count} products
      </Link>
      {canEdit && (
        <IconButton size="sm" label={`Edit ${c.name}`} onClick={onEdit}>
          <Pencil className="size-4" />
        </IconButton>
      )}
    </div>
  );
}

function CategoryDialog({ cat, all, onClose }: { cat: Category | null; all: Category[]; onClose: () => void }) {
  const save = useAction(saveCategory);
  const image = useAction(setCategoryImage);
  // the picture: undefined = unchanged, File = new one, null = remove it
  const [file, setFile] = useState<File | null | undefined>(undefined);
  const [preview, setPreview] = useState<string | null>(cat?.image ?? null);
  useEffect(() => () => void (preview?.startsWith('blob:') && URL.revokeObjectURL(preview)), [preview]);
  const [name, setName] = useState(cat?.name ?? '');
  const [parentId, setParentId] = useState<number | null>(cat?.parent_id ?? null);
  const [visible, setVisible] = useState(cat?.is_visible ?? true);
  const [blurb, setBlurb] = useState(cat?.blurb ?? '');
  const [error, setError] = useState<string | null>(null);
  const hasChildren = !!cat && all.some((c) => c.parent_id === cat.id);
  const parents = all.filter((c) => c.id !== cat?.id && !c.parent_id);

  async function submit() {
    setError(null);
    if (!name.trim()) return setError('Enter a name.');
    const body: CatBody = { name: name.trim(), parentId, isVisible: visible, blurb: blurb.trim() || null };
    const r = await save.run({ id: cat?.id, body, etag: cat ? `W/"${Date.parse(cat.updated_at)}"` : undefined }, { onFieldErrors: (i) => setError(i.map((x) => x.message).join(' ')) });
    if (!r) return;
    // the picture goes up once the category exists (a new one has no id before this)
    if (file !== undefined && (file || cat?.image) && !(await image.run({ id: r.id, file }))) return;
    onClose();
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={cat ? `Edit ${cat.name}` : 'New category'}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.pending || image.pending} onClick={submit}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        <TextField label="Name" hint={cat && name.trim() !== cat.name ? 'The web address changes with the name, so links already shared stop working.' : undefined} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoFocus />
        <Field label="Short line" optional hint="One sentence about the category, for example “Down, leather and wool, from Moncler and more.” Shown in the store's Shop menu and at the top of the category page.">
          <TextArea value={blurb} maxLength={200} rows={2} onChange={(e) => setBlurb(e.target.value)} />
        </Field>
        <Field label="Picture" optional hint="A lifestyle photo (someone wearing the pieces). Shown on the home page, in the Shop menu and at the top of the category page. A portrait photo works best.">
          <div className="flex items-center gap-3">
            <label className="relative flex size-24 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-sm border-2 border-dashed border-line-strong bg-muted text-[12px] text-ink-2 hover:border-ink">
              {preview ? (
                <img src={preview} alt="" className="absolute inset-0 size-full object-cover" />
              ) : (
                <span className="flex flex-col items-center gap-1">
                  <ImagePlus className="size-5" />
                  Choose
                </span>
              )}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic,image/avif"
                className="sr-only"
                aria-label="Choose a picture"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  if (f.size > 15 * 1024 * 1024) return setError('The picture is larger than 15 MB.');
                  setFile(f);
                  setPreview(URL.createObjectURL(f));
                }}
              />
            </label>
            {preview && (
              <Button
                variant="outline"
                size="sm"
                icon={<Trash2 className="size-4" />}
                onClick={() => {
                  setFile(null);
                  setPreview(null);
                }}
              >
                Remove
              </Button>
            )}
          </div>
        </Field>
        <Field label="Inside" hint={hasChildren ? 'This category has sub-categories, so it stays at the top level.' : undefined}>
          <Select value={parentId ?? ''} disabled={hasChildren} onChange={(e) => setParentId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Top level</option>
            {parents.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Switch checked={visible} onChange={setVisible} label="Shown in the store" description="Hidden categories keep their products but disappear from the menu" />
      </div>
    </Dialog>
  );
}
