import { closestCenter, DndContext, KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useQueryClient } from '@tanstack/react-query';
import { GripVertical, ImagePlus, Loader2, Shirt, Star } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useAction } from '../../data/actions.ts';
import type { WithEtag } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { cx } from '../../lib/format.ts';
import { Switch } from '../../ui/fields.tsx';
import { Card, EmptyState } from '../../ui/layout.tsx';
import { ConfirmDialog, Menu } from '../../ui/overlay.tsx';
import { deletePhoto, reorderPhotos, storeProduct, updatePhoto, uploadPhotos } from './actions.ts';
import type { ProductDetail } from './types.ts';

type Photo = ProductDetail['photos'][number];
const MAX_MB = 15;
const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif,image/tiff';

function SortablePhoto({ p, position, product, canEdit, onDelete }: { p: Photo; position: number; product: ProductDetail; canEdit: boolean; onDelete: (p: Photo) => void }) {
  const qc = useQueryClient();
  const update = useAction(updatePhoto);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: p.id, disabled: !canEdit });
  const colour = product.colours.find((c) => c.id === p.colour_id);
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cx('group relative overflow-hidden rounded-sm border border-line bg-muted', isDragging && 'z-10 opacity-80 shadow-lg')}>
      <img src={p.urls.small} alt={`Photo ${position}${colour ? `, ${colour.name}` : ''}${p.kind === 'lifestyle' ? ', worn by a model' : ''}`} loading="lazy" decoding="async" className="aspect-[4/5] w-full object-cover" draggable={false} />
      {p.is_cover && (
        <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 rounded-xs bg-primary px-1.5 py-0.5 text-[11px] font-medium text-white">
          <Star className="size-3 fill-current" /> Cover
        </span>
      )}
      {p.kind === 'lifestyle' && (
        <span className={cx('absolute left-1.5 inline-flex items-center gap-1 rounded-xs bg-white/90 px-1.5 py-0.5 text-[11px] font-medium', p.is_cover ? 'top-8' : 'top-1.5')} title="Worn by a model: shown on hover, in “On the body” and in the home page lookbook">
          <Shirt className="size-3" /> Worn
        </span>
      )}
      {colour && (
        <span className="absolute bottom-1.5 left-1.5 inline-flex max-w-[75%] items-center gap-1 truncate rounded-xs bg-white/90 px-1.5 py-0.5 text-[11px]">
          <span className="size-2.5 shrink-0 rounded-full border border-black/10" style={{ background: colour.hex }} />
          {colour.name}
        </span>
      )}
      {canEdit && (
        <>
          <button type="button" className="absolute top-1.5 right-9 flex size-7 cursor-grab touch-none items-center justify-center rounded-xs bg-white/90 text-ink-2 active:cursor-grabbing" aria-label="Drag to reorder" {...attributes} {...listeners}>
            <GripVertical className="size-4" />
          </button>
          <span className="absolute top-1.5 right-1.5 rounded-xs bg-white/90">
            <Menu
              label="Photo actions"
              items={[
                // the cover is always a product shot (the API refuses a worn photo)
                { label: 'Make cover', hidden: p.is_cover || p.kind === 'lifestyle', onSelect: () => update.run({ id: product.id, photoId: p.id, isCover: true }, { onSuccess: (d) => storeProduct(qc, d), silent: true }) },
                ...product.colours.map((c) => ({
                  label: `Show for ${c.name}`,
                  hidden: c.id === p.colour_id,
                  onSelect: () => update.run({ id: product.id, photoId: p.id, colourId: c.id }, { onSuccess: (d) => storeProduct(qc, d), silent: true }),
                })),
                {
                  label: 'Mark as worn by a model',
                  hidden: p.kind === 'lifestyle',
                  onSelect: () => update.run({ id: product.id, photoId: p.id, kind: 'lifestyle' }, { onSuccess: (d) => storeProduct(qc, d), silent: true }),
                },
                {
                  label: 'Mark as product shot',
                  hidden: p.kind !== 'lifestyle',
                  onSelect: () => update.run({ id: product.id, photoId: p.id, kind: 'product' }, { onSuccess: (d) => storeProduct(qc, d), silent: true }),
                },
                { label: 'Show for every colour', hidden: p.colour_id === null, onSelect: () => update.run({ id: product.id, photoId: p.id, colourId: null }, { onSuccess: (d) => storeProduct(qc, d), silent: true }) },
                { label: 'Delete photo', danger: true, onSelect: () => onDelete(p) },
              ]}
            />
          </span>
        </>
      )}
    </li>
  );
}

/** Upload several at once, drag to reorder, set the cover, link a photo to a colour, delete. */
export function PhotoManager({ product, canEdit }: { product: ProductDetail; canEdit: boolean }) {
  const qc = useQueryClient();
  const upload = useAction(uploadPhotos);
  const reorder = useAction(reorderPhotos);
  const del = useAction(deletePhoto);
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [drag, setDrag] = useState(false);
  // "Worn by a model": the next upload is of someone wearing the piece, not a product shot (audit P3.13)
  const [worn, setWorn] = useState(false);
  const [toDelete, setToDelete] = useState<Photo | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const photos = product.photos;

  async function send(files: File[]) {
    const ok = files.filter((f) => {
      if (f.size > MAX_MB * 1024 * 1024) {
        toast.error(`${f.name} is larger than ${MAX_MB} MB.`);
        return false;
      }
      if (f.type && !f.type.startsWith('image/')) {
        toast.error(`${f.name} is not a photo.`);
        return false;
      }
      return true;
    });
    if (!ok.length) return;
    setUploading({ done: 0, total: ok.length });
    // batches of 4 keep each request small on mobile data and show progress
    for (let i = 0; i < ok.length; i += 4) {
      const batch = ok.slice(i, i + 4);
      const r = await upload.run({ id: product.id, files: batch, kind: worn ? 'lifestyle' : 'product' }, { silent: i + 4 < ok.length, onSuccess: (d) => storeProduct(qc, d) });
      if (!r) break;
      setUploading({ done: Math.min(i + 4, ok.length), total: ok.length });
    }
    setUploading(null);
  }

  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const from = photos.findIndex((p) => p.id === active.id);
    const to = photos.findIndex((p) => p.id === over.id);
    const next = arrayMove(photos, from, to).map((p, i) => ({ ...p, sort_order: i + 1 }));
    // optimistic: a wrong photo order is harmless and instant feedback matters (plan section 8)
    const key = qk.products.detail(product.id);
    const prev = qc.getQueryData<WithEtag<ProductDetail>>(key);
    if (prev) qc.setQueryData<WithEtag<ProductDetail>>(key, { ...prev, data: { ...prev.data, photos: next } });
    reorder.run({ id: product.id, ids: next.map((p) => p.id) }, { onSuccess: (d) => storeProduct(qc, d) }).then((r) => {
      if (!r && prev) qc.setQueryData(key, prev);
    });
  }

  return (
    <Card title={`Photos (${photos.length})`} actions={canEdit && photos.length > 1 ? <span className="hidden text-[12px] text-ink-3 sm:inline">Drag to reorder. The first photo is not always the cover.</span> : undefined}>
      <div id="photos" className="scroll-mt-20" />
      {canEdit && (
        <div className="mb-3 flex flex-col gap-2">
          <Switch
            checked={worn}
            onChange={setWorn}
            label="Worn by a model"
            description="Turn on before adding photos of someone wearing the piece. The store shows them when a shopper points at the product, in “On the body” and in the home page lookbook. The cover is always a product shot."
          />
        </div>
      )}
      {photos.length === 0 && !canEdit && <EmptyState title="No photos yet" />}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={photos.map((p) => p.id)} strategy={rectSortingStrategy}>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {photos.map((p, i) => (
              <SortablePhoto key={p.id} p={p} position={i + 1} product={product} canEdit={canEdit} onDelete={setToDelete} />
            ))}
            {canEdit && (
              <li>
                <button
                  type="button"
                  onClick={() => input.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDrag(true);
                  }}
                  onDragLeave={() => setDrag(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDrag(false);
                    send([...e.dataTransfer.files]);
                  }}
                  disabled={!!uploading}
                  className={cx('flex aspect-[4/5] w-full flex-col items-center justify-center gap-2 rounded-sm border-2 border-dashed p-3 text-center text-[13px] text-ink-2 transition-colors', drag ? 'border-ink bg-muted' : 'border-line-strong hover:border-ink')}
                >
                  {uploading ? (
                    <>
                      <Loader2 className="size-6 animate-spin" />
                      Uploading {uploading.done}/{uploading.total}…
                    </>
                  ) : (
                    <>
                      <ImagePlus className="size-6" strokeWidth={1.5} />
                      <span>
                        <span className="font-medium text-ink">Add photos</span>
                        <span className="block text-[12px] text-ink-3">{worn ? 'Worn by a model' : 'Product shot'} · up to {MAX_MB} MB each</span>
                      </span>
                    </>
                  )}
                </button>
                <input
                  ref={input}
                  type="file"
                  accept={ACCEPT}
                  multiple
                  hidden
                  onChange={(e) => {
                    const files = [...(e.target.files ?? [])];
                    e.target.value = '';
                    send(files);
                  }}
                />
              </li>
            )}
          </ul>
        </SortableContext>
      </DndContext>
      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(v) => !v && setToDelete(null)}
        title="Delete this photo?"
        description="It is removed from the store straight away. This cannot be undone."
        confirmLabel="Delete"
        danger
        onConfirm={() => del.run({ id: product.id, photoId: toDelete!.id }, { onSuccess: (d) => storeProduct(qc, d) }).then(Boolean)}
      />
    </Card>
  );
}
