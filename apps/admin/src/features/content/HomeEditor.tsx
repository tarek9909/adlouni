import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Eye, EyeOff, Film, ImagePlus, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { defineAction, useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { Thumb, type PickerRow } from '../../domain/ProductPicker.tsx';
import { SortableList } from '../../domain/Sortable.tsx';
import { money } from '../../lib/format.ts';
import { Button, IconButton } from '../../ui/button.tsx';
import { Field, NumberInput, SearchInput, Segmented, Select, Switch, TextArea, TextField } from '../../ui/fields.tsx';
import { Badge, Card, EmptyState, ErrorState, InlineAlert, Skeleton } from '../../ui/layout.tsx';
import { describeLink, normalizeLink } from './links.ts';
import { ConfirmDialog, Dialog } from '../../ui/overlay.tsx';

/**
 * The home page editor (docs/home-dynamic-plan.md): every section of the store's home page, its
 * order, whether it shows, its texts, photos and the banner video. Photos and the video upload
 * straight away; the texts and choices are saved with each section's Save button.
 */

type SectionId = 'sale' | 'categories' | 'featured' | 'banners' | 'week' | 'spotlight' | 'story' | 'lookbook' | 'services' | 'statement';
type EditorId = SectionId | 'band' | 'hero' | 'seo';
type MediaSlot = 'heroVideo' | 'heroPoster' | 'weekPhoto' | 'spotPhoto' | 'story1' | 'story2' | 'pill1' | 'pill2';
interface ImageView {
  key: string;
  alt: string;
  url: string;
}
interface VideoView {
  key: string;
  type: string;
  bytes: number;
  url: string;
}
interface ProductView {
  id: number;
  title: string;
  status: string;
  inStock: boolean;
  cover: string | null;
}
type LinkV = { label: string; url: string };
interface HomeData {
  heroVideo: boolean;
  hero: { video: VideoView | null; poster: ImageView | null; eyebrow: string; showSeal: boolean };
  band: { lead: string; messages: string[]; saleNote: boolean };
  sections: { id: SectionId; visible: boolean }[];
  sale: { button: string };
  categories: { eyebrow: string; title: string; linkLabel: string };
  featured: { eyebrow: string; title: string; limit: number };
  pieceOfWeek: {
    mode: 'auto' | 'chosen';
    productId: number | null;
    colourId: number | null;
    photo: ImageView | null;
    eyebrow: string;
    title: string;
    text: string;
    product: ProductView | null;
    colours: { id: number; name: string; hex: string }[];
    current: { productId: number; title: string; colour: string | null; source: 'chosen' | 'auto' | 'fallback' } | null;
  };
  spotlight: {
    categoryId: number | null;
    productIds: number[];
    photo: ImageView | null;
    eyebrow: string;
    button: string;
    products: ProductView[];
    /** what the store shows now (null: the section is hidden) */
    current: { categoryId: number; name: string; count: number; source: 'chosen' | 'auto' | 'fallback' } | null;
  };
  story: { photo1: ImageView | null; photo2: ImageView | null; eyebrow: string; title: string; text: string; figures: { label: string; value: string }[]; button: (LinkV & { icon: 'play' | 'arrow' }) | null };
  lookbook: { mode: 'auto' | 'chosen'; photoIds: number[]; eyebrow: string; title: string; hint: string; photos: LookPhoto[] };
  services: { icon: string; title: string; text: string }[];
  statement: { eyebrow: string; sentence: string; pill1: ImageView | null; pill2: ImageView | null; link: LinkV | null; signature: string };
  seo: { title: string; description: string };
  branches: number;
  storeName: string;
  defaults: Omit<HomeData, 'defaults' | 'branches' | 'storeName'>;
}
interface LookPhoto {
  id: number;
  url: string;
  title: string;
  status: string;
}

export const KEY = ['home-sections'];
export type HomeView = HomeData;
/** The home page's settings as the dashboard edits them (shared by the sections list and the slides screen). */
export const useHomeData = () => useQuery({ queryKey: KEY, queryFn: ({ signal }) => api.get<HomeData>('/home-sections', { signal }), staleTime: 30_000 });

/* Short lists for the pickers. They come from the home page's own endpoints, so an editor with content access
   only (no Categories, Products or Promotions screens) can use them (audit P6.3). */
export interface CategoryBrief {
  id: number;
  parentId: number | null;
  name: string;
  isVisible: boolean;
  hasPhoto: boolean;
  /** published pieces, sub-categories included */
  published: number;
  /** ... of which in stock */
  inStock: number | null;
}
export const useCategoriesBrief = (enabled = true) =>
  useQuery({ queryKey: [...KEY, 'categories'], queryFn: ({ signal }) => api.get<{ items: CategoryBrief[] }>('/home-sections/categories-brief', { signal }).then((r) => r.items), staleTime: 60_000, enabled });
export interface PromotionBrief {
  id: number;
  name: string;
  status: 'running' | 'scheduled' | 'paused' | 'ended';
}
export const usePromotionsBrief = (enabled = true) =>
  useQuery({ queryKey: [...KEY, 'promotions'], queryFn: ({ signal }) => api.get<{ items: PromotionBrief[] }>('/home-sections/promotions-brief', { signal }).then((r) => r.items), staleTime: 60_000, enabled });
/** Published pieces matching the words typed, limited to a category and its sub-categories when one is given. */
export const useProductsBrief = (q: string, categoryId: number | null, enabled: boolean) =>
  useQuery({
    queryKey: [...KEY, 'products', q, categoryId],
    queryFn: ({ signal }) => api.get<{ items: PickerRow[] }>('/home-sections/products-search', { query: { q: q || undefined, categoryId: categoryId ?? undefined, limit: 20 }, signal }),
    staleTime: 30_000,
    enabled,
    placeholderData: (p) => p,
  });
const saveHome = defineAction({
  id: 'content.homeSave',
  area: 'content',
  level: 'edit',
  describe: () => 'Change the home page',
  run: (i: Record<string, unknown>) => api.patch<HomeData>('/home-sections', i),
  invalidates: () => [KEY],
  success: () => 'Home page saved',
});
const uploadMedia = defineAction({
  id: 'content.homeMedia',
  area: 'content',
  level: 'edit',
  describe: (i: { slot: MediaSlot }) => (i.slot === 'heroVideo' ? 'Upload the banner video' : 'Upload a home page photo'),
  run: (i: { slot: MediaSlot; file: File; alt?: string }) => {
    const f = new FormData();
    if (i.alt) f.append('alt', i.alt);
    f.append('file', i.file);
    return api.upload<HomeData>('PUT', `/home-sections/media/${i.slot}`, f);
  },
  invalidates: () => [KEY],
  success: (_o, i) => (i.slot === 'heroVideo' ? 'Video uploaded' : 'Photo uploaded'),
});
const removeMedia = defineAction({
  id: 'content.homeMediaRemove',
  area: 'content',
  level: 'edit',
  confirm: 'destructive',
  describe: (i: { slot: MediaSlot }) => (i.slot === 'heroVideo' ? 'Remove the banner video' : 'Remove a home page photo'),
  run: (i: { slot: MediaSlot }) => api.del<HomeData>(`/home-sections/media/${i.slot}`),
  invalidates: () => [KEY],
  success: (_o, i) => (i.slot === 'heroVideo' ? 'Video removed' : 'Photo removed'),
});

const NAMES: Record<SectionId, string> = {
  sale: 'Sale strip',
  categories: 'Shop by category',
  featured: 'Featured pieces',
  banners: 'Lifestyle banners',
  week: 'Piece of the week',
  spotlight: 'Spotlight',
  story: 'Our story',
  lookbook: 'Lookbook',
  services: 'Services strip',
  statement: 'Dressed by family',
};
const SERVICE_ICONS: Record<string, string> = {
  cash: 'Cash',
  user: 'Person',
  swap: 'Exchange',
  truck: 'Delivery truck',
  ruler: 'Ruler',
  clock: 'Clock',
  whatsapp: 'WhatsApp',
  phone: 'Phone',
  pin: 'Map pin',
  mail: 'Envelope',
  gift: 'Gift',
  shield: 'Shield',
  star: 'Star',
};
const VIDEO_MAX = 40 * 1024 * 1024;
const VIDEO_ADVISED = 8 * 1024 * 1024;
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
const plain = (t: string) => t.replace(/\*/g, '').replace(/\s*\n\s*/g, ' ').trim();

/** A title with *stars* around its italic words, drawn as the store shows it. */
export function TitlePreview({ title }: { title: string }) {
  const lines = title
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const starred = /\*[^*\n]+\*/.test(title);
  return (
    <span className="font-serif text-[15px] leading-snug">
      {lines.map((l, i) => (
        <span key={i} className="block">
          {starred
            ? l.split(/(\*[^*]+\*)/).map((p, j) => (/^\*[^*]+\*$/.test(p) ? <em key={j}>{p.slice(1, -1)}</em> : <Fragment key={j}>{p}</Fragment>))
            : i === lines.length - 1
              ? (() => {
                  const m = /^(.*?)(\S+)$/.exec(l);
                  return m && m[1] ? (
                    <>
                      {m[1]}
                      <em>{m[2]}</em>
                    </>
                  ) : (
                    <em>{l}</em>
                  );
                })()
              : l}
        </span>
      ))}
    </span>
  );
}

function TitleField({ label, value, onChange, max = 120, optional }: { label: string; value: string; onChange: (v: string) => void; max?: number; optional?: boolean }) {
  return (
    <Field label={label} optional={optional} hint="Put *stars* around the words shown in italics, for example Worn *well*. Without stars the last word is in italics. A new line starts a new line.">
      <TextArea rows={2} className="min-h-0" maxLength={max} value={value} onChange={(e) => onChange(e.target.value)} />
      {value.trim() && (
        <span className="mt-1.5 block rounded-xs bg-muted px-2.5 py-1.5" aria-label="Preview">
          <TitlePreview title={value} />
        </span>
      )}
    </Field>
  );
}

/** One photo or the video in its slot: upload (straight away), replace, remove, and the photo's description. */
function MediaSlotField({
  label,
  hint,
  slot,
  media,
  canEdit,
  alt,
  onAlt,
}: {
  label: string;
  hint?: ReactNode;
  slot: MediaSlot;
  media: ImageView | VideoView | null;
  canEdit: boolean;
  alt?: string;
  onAlt?: (v: string) => void;
}) {
  const upload = useAction(uploadMedia);
  const remove = useAction(removeMedia);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const video = slot === 'heroVideo';
  const pick = async (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (video ? f.size > VIDEO_MAX : f.size > 15 * 1024 * 1024) return setError(video ? `The video is ${mb(f.size)}; the most is 40 MB.` : 'The photo is larger than 15 MB.');
    await upload.run({ slot, file: f, alt }, { onFieldErrors: (i) => setError(i.map((x) => x.message).join(' ')) });
  };
  return (
    <Field label={label} optional>
      <div className="flex flex-col gap-2">
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        <div className="flex flex-wrap items-start gap-3">
          <div className="relative flex aspect-[16/10] w-48 shrink-0 items-center justify-center overflow-hidden rounded-sm border border-line bg-muted text-[12px] text-ink-3">
            {media ? (
              video ? (
                <video src={media.url} muted controls preload="metadata" className="absolute inset-0 size-full object-cover" aria-label="Banner video preview" />
              ) : (
                <img src={media.url} alt="" className="absolute inset-0 size-full object-cover" />
              )
            ) : (
              <span className="flex flex-col items-center gap-1">
                {video ? <Film className="size-5" /> : <ImagePlus className="size-5" />}
                {video ? 'No video' : 'No photo'}
              </span>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            {media && 'bytes' in media && (
              <p className="text-[12px] text-ink-2">
                {media.type === 'video/webm' ? 'WebM' : 'MP4'} · {mb(media.bytes)}
                {media.bytes > VIDEO_ADVISED && <span className="block text-warn">Over 8 MB: phones on slow connections wait longer. A shorter or smaller video plays sooner.</span>}
              </p>
            )}
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                <label className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-sm border border-line-strong px-3 text-[13px] font-medium hover:bg-muted ${upload.pending ? 'pointer-events-none opacity-60' : ''}`}>
                  {upload.pending ? 'Uploading…' : media ? 'Replace' : video ? 'Upload a video' : 'Upload a photo'}
                  <input
                    type="file"
                    className="sr-only"
                    accept={video ? 'video/mp4,video/webm' : 'image/jpeg,image/png,image/webp,image/heic,image/avif'}
                    aria-label={`${media ? 'Replace' : 'Upload'} ${label.toLowerCase()}`}
                    onChange={(e) => {
                      void pick(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
                {media && (
                  <Button size="sm" variant="ghost" className="text-danger" icon={<Trash2 className="size-4" />} onClick={() => setConfirm(true)}>
                    Remove
                  </Button>
                )}
              </div>
            )}
            {video && <p className="text-[12px] text-ink-3">MP4 (H.264) or WebM, up to 40 MB. It plays muted and on a loop.</p>}
          </div>
        </div>
        {hint && <p className="text-[12px] text-ink-3">{hint}</p>}
        {!video && onAlt && media && (
          <TextField label="Description" optional hint="Read out to blind shoppers. Leave empty for a decorative photo." value={alt ?? ''} maxLength={200} disabled={!canEdit} onChange={(e) => onAlt(e.target.value)} />
        )}
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={video ? 'Remove the banner video?' : 'Remove this photo?'}
        description={video ? 'The banner shows its still image, or the slides’ photos, instead.' : 'The section shows without it.'}
        confirmLabel="Remove"
        danger
        onConfirm={async () => !!(await remove.run({ slot }))}
      />
    </Field>
  );
}

/** Search published products and pick one; with a category, only that category's pieces (sub-categories included). */
export function ProductChooser({ open, onOpenChange, onPick, title, categoryId = null }: { open: boolean; onOpenChange: (v: boolean) => void; onPick: (p: PickerRow) => void; title: string; categoryId?: number | null }) {
  const [q, setQ] = useState('');
  const search = useProductsBrief(q, categoryId, open);
  useEffect(() => {
    if (!open) setQ('');
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} size="md">
      <div className="flex flex-col gap-3">
        <SearchInput value={q} onChange={setQ} placeholder={categoryId ? 'Search this category’s published products' : 'Search published products'} />
        {search.error && !search.data ? (
          <ErrorState error={search.error} onRetry={() => search.refetch()} />
        ) : search.data && !search.data.items.length ? (
          <EmptyState title="No published products match" description={categoryId ? 'Only products in this category and its sub-categories can be chosen.' : undefined} />
        ) : (
          <ul className="max-h-[50dvh] divide-y divide-line overflow-y-auto">
            {search.isLoading && Array.from({ length: 4 }, (_, i) => <li key={i} className="py-2"><Skeleton className="h-10" /></li>)}
            {search.data?.items.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-3 rounded-sm px-1 py-2 text-left hover:bg-muted"
                  onClick={() => {
                    onPick(p);
                    onOpenChange(false);
                  }}
                >
                  <Thumb src={p.cover} alt="" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{p.title}</span>
                    <span className="text-[12px] text-ink-3">
                      {p.category} · {p.stock_available > 0 ? `${p.stock_available} in stock` : 'Sold out'}
                    </span>
                  </span>
                  <span className="text-sm tabular">{money(p.price_cents)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

function Picked({ p, onRemove, label = 'Remove' }: { p: ProductView; onRemove?: () => void; label?: string }) {
  return (
    <div className="flex items-center gap-3 rounded-sm border border-line px-2 py-1.5">
      <Thumb src={p.cover} alt="" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{p.title}</span>
        {p.status === 'deleted' ? (
          <span className="text-[12px] text-danger">Deleted: choose another</span>
        ) : p.status !== 'published' ? (
          <span className="text-[12px] text-danger">Not published: the store leaves it out</span>
        ) : !p.inStock ? (
          <span className="text-[12px] text-warn">Sold out</span>
        ) : null}
      </span>
      {onRemove && (
        <IconButton size="sm" label={label} onClick={onRemove}>
          <X className="size-4" />
        </IconButton>
      )}
    </div>
  );
}

/** A short list editor: add, remove and move rows. */
function ListRows<T>({
  items,
  max,
  onChange,
  blank,
  render,
  addLabel,
  canEdit,
  name,
}: {
  items: T[];
  max: number;
  onChange: (v: T[]) => void;
  blank: () => T;
  render: (item: T, set: (v: T) => void, i: number) => ReactNode;
  addLabel: string;
  canEdit: boolean;
  /** how a row is called for screen readers, e.g. "Message 2" */
  name: (i: number) => string;
}) {
  const move = (i: number, d: -1 | 1) => {
    const next = [...items];
    [next[i], next[i + d]] = [next[i + d]!, next[i]!];
    onChange(next);
  };
  return (
    <div className="flex flex-col gap-2">
      {items.map((it, i) => (
        <div key={i} className="flex items-start gap-2 rounded-sm border border-line p-2">
          <div className="min-w-0 flex-1">{render(it, (v) => onChange(items.map((x, j) => (j === i ? v : x))), i)}</div>
          {canEdit && (
            <div className="flex shrink-0 flex-col">
              <IconButton size="sm" label={`Move ${name(i)} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp className="size-4" />
              </IconButton>
              <IconButton size="sm" label={`Move ${name(i)} down`} disabled={i === items.length - 1} onClick={() => move(i, 1)}>
                <ArrowDown className="size-4" />
              </IconButton>
              <IconButton size="sm" label={`Remove ${name(i)}`} onClick={() => onChange(items.filter((_, j) => j !== i))}>
                <X className="size-4" />
              </IconButton>
            </div>
          )}
        </div>
      ))}
      {canEdit && items.length < max && (
        <div>
          <Button size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => onChange([...items, blank()])}>
            {addLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

/** The worn photos the lookbook can show: tick up to 12. */
function LookPhotoPicker({ open, onOpenChange, chosen, onDone }: { open: boolean; onOpenChange: (v: boolean) => void; chosen: number[]; onDone: (ids: number[], photos: LookPhoto[]) => void }) {
  const q = useQuery({ queryKey: [...KEY, 'looks'], queryFn: ({ signal }) => api.get<{ items: LookPhoto[] }>('/home-sections/lookbook-photos', { signal }), enabled: open });
  const [ids, setIds] = useState<number[]>(chosen);
  useEffect(() => {
    if (open) setIds(chosen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const toggle = (id: number) => setIds((x) => (x.includes(id) ? x.filter((i) => i !== id) : x.length < 12 ? [...x, id] : x));
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Choose lookbook photos"
      description="Photos marked “worn by a model” on your products. Tick up to 12; they show in the order you tick them."
      size="xl"
      footer={
        <>
          <span className="text-[13px] text-ink-3 sm:mr-auto">{ids.length} of 12 chosen</span>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              onDone(ids, ids.map((id) => q.data?.items.find((p) => p.id === id)).filter((p): p is LookPhoto => !!p));
              onOpenChange(false);
            }}
          >
            Use these photos
          </Button>
        </>
      }
    >
      {q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Skeleton className="h-48" />
      ) : !q.data.items.length ? (
        <EmptyState title="No worn photos yet" description="On a product, upload a photo of someone wearing it and tick “Mark as worn by a model”." />
      ) : (
        <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5">
          {q.data.items.map((p) => {
            const n = ids.indexOf(p.id);
            return (
              <li key={p.id}>
                <button type="button" aria-pressed={n >= 0} onClick={() => toggle(p.id)} className={`relative block w-full overflow-hidden rounded-sm border-2 text-left ${n >= 0 ? 'border-primary' : 'border-transparent'}`}>
                  <img src={p.url} alt="" className="aspect-[3/4] w-full object-cover" loading="lazy" />
                  {n >= 0 && <span className="absolute top-1.5 left-1.5 grid size-6 place-items-center rounded-full bg-primary text-[12px] font-semibold text-white">{n + 1}</span>}
                  <span className="block truncate px-1 py-1 text-[12px]">{p.title}</span>
                  {p.status !== 'published' && <span className="block px-1 pb-1 text-[11px] text-danger">Not published: hidden</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}

const linkHint = 'A store path such as /c/jackets or /about, or a full https:// address.';

/** Under a link field: where the link goes (a store page, or outside the store), or why it cannot work. */
export function LinkNote({ value }: { value: string }) {
  const n = describeLink(value);
  if (!n) return <>{linkHint}</>;
  return <span className={n.tone === 'danger' ? 'text-danger' : undefined}>{n.text}</span>;
}

/** The editor dialog for one section. */
function SectionDialog({ id, data, canEdit, onClose }: { id: EditorId; data: HomeData; canEdit: boolean; onClose: () => void }) {
  const save = useAction(saveHome);
  const cats = useCategoriesBrief(id === 'spotlight');
  // the category the owner is switching to while chosen pieces would be cleared (asks first)
  const [pendingCat, setPendingCat] = useState<number | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [choose, setChoose] = useState<'week' | 'spot' | null>(null);
  const [looks, setLooks] = useState(false);
  // the form: a copy of the section's saved values (photos and the video come live from `data`)
  const init = (): Record<string, any> => {
    switch (id) {
      case 'band':
        return { ...data.band };
      case 'hero':
        return { heroVideo: data.heroVideo, eyebrow: data.hero.eyebrow, showSeal: data.hero.showSeal, posterAlt: data.hero.poster?.alt ?? '' };
      case 'week':
        return { ...data.pieceOfWeek, photoAlt: data.pieceOfWeek.photo?.alt ?? '' };
      case 'spotlight':
        return { ...data.spotlight, photoAlt: data.spotlight.photo?.alt ?? '' };
      case 'story':
        return { ...data.story, alt1: data.story.photo1?.alt ?? '', alt2: data.story.photo2?.alt ?? '', hasButton: !!data.story.button, button: data.story.button ?? { ...data.defaults.story.button! } };
      case 'lookbook':
        return { ...data.lookbook };
      case 'services':
        return { items: data.services.map((s) => ({ ...s })) };
      case 'statement':
        return { ...data.statement, hasLink: !!data.statement.link, link: data.statement.link ?? { ...data.defaults.statement.link! } };
      default:
        return { ...((data as unknown as Record<string, Record<string, unknown>>)[id] ?? {}) };
    }
  };
  const [v, setV] = useState<Record<string, any>>(init);
  const set = (p: Record<string, unknown>) => setV((x) => ({ ...x, ...p }));
  const weekProduct = useQuery({
    queryKey: ['products', 'detail-lite', v.productId],
    queryFn: ({ signal }) => api.get<{ id: number; title: string; colours: { id: number; name: string }[] }>(`/products/${v.productId}`, { signal }),
    enabled: id === 'week' && !!v.productId,
    staleTime: 60_000,
  });

  /** "Reset to the original wording": the texts go back, choices and photos stay. */
  function resetWording() {
    const d = data.defaults;
    switch (id) {
      case 'band':
        return set({ messages: [...d.band.messages], saleNote: d.band.saleNote });
      case 'hero':
        return set({ eyebrow: d.hero.eyebrow });
      case 'sale':
        return set({ ...d.sale });
      case 'categories':
        return set({ ...d.categories });
      case 'featured':
        return set({ eyebrow: d.featured.eyebrow, title: d.featured.title });
      case 'week':
        return set({ eyebrow: d.pieceOfWeek.eyebrow, title: '', text: '' });
      case 'spotlight':
        return set({ eyebrow: d.spotlight.eyebrow, button: d.spotlight.button });
      case 'story':
        return set({ eyebrow: d.story.eyebrow, title: d.story.title, text: d.story.text, figures: d.story.figures.map((f) => ({ ...f })), hasButton: true, button: { ...d.story.button! } });
      case 'lookbook':
        return set({ eyebrow: d.lookbook.eyebrow, title: d.lookbook.title, hint: d.lookbook.hint });
      case 'services':
        return set({ items: d.services.map((s) => ({ ...s })) });
      case 'statement':
        return set({ eyebrow: d.statement.eyebrow, sentence: d.statement.sentence, signature: d.statement.signature, hasLink: true, link: { ...d.statement.link! } });
      case 'seo':
        return set({ ...d.seo });
    }
  }

  function payload(): Record<string, unknown> {
    switch (id) {
      case 'band':
        return { band: { lead: v.lead, messages: (v.messages as string[]).map((m) => m.trim()).filter(Boolean), saleNote: v.saleNote } };
      case 'hero':
        return { heroVideo: v.heroVideo, hero: { eyebrow: v.eyebrow, showSeal: v.showSeal, poster: { alt: v.posterAlt } } };
      case 'sale':
        return { sale: v };
      case 'categories':
        return { categories: v };
      case 'featured':
        return { featured: { eyebrow: v.eyebrow, title: v.title, limit: v.limit } };
      case 'week':
        return { pieceOfWeek: { mode: v.mode, productId: v.productId, colourId: v.colourId, eyebrow: v.eyebrow, title: v.title, text: v.text, photo: { alt: v.photoAlt } } };
      case 'spotlight':
        return { spotlight: { categoryId: v.categoryId, productIds: v.categoryId === null ? [] : v.productIds, eyebrow: v.eyebrow, button: v.button, photo: { alt: v.photoAlt } } };
      case 'story':
        return {
          story: {
            eyebrow: v.eyebrow,
            title: v.title,
            text: v.text,
            figures: (v.figures as { label: string; value: string }[]).filter((f) => f.label.trim() || f.value.trim()),
            button: v.hasButton ? v.button : null,
            photo1: { alt: v.alt1 },
            photo2: { alt: v.alt2 },
          },
        };
      case 'lookbook':
        return { lookbook: { mode: v.mode, photoIds: v.mode === 'chosen' ? v.photoIds : [], eyebrow: v.eyebrow, title: v.title, hint: v.hint } };
      case 'services':
        return { services: v.items };
      case 'statement':
        return { statement: { eyebrow: v.eyebrow, sentence: v.sentence, signature: v.signature, link: v.hasLink ? v.link : null, pill1: { alt: '' }, pill2: { alt: '' } } };
      case 'seo':
        return { seo: v };
      default:
        return {};
    }
  }

  async function submit() {
    setError(null);
    if (id === 'week' && v.mode === 'chosen' && !v.productId) return setError('Choose the product for the Piece of the week, or switch to Automatic.');
    if (id === 'story' && v.hasButton && normalizeLink(v.button.url) === null) return setError('The button link cannot be opened. ' + linkHint);
    if (id === 'statement' && v.hasLink && normalizeLink(v.link.url) === null) return setError('The link cannot be opened. ' + linkHint);
    const ok = await save.run(payload(), { onFieldErrors: (i) => setError(i.map((x) => (x.path ? `${x.path}: ${x.message}` : x.message)).join(' ')) });
    if (ok) onClose();
  }

  const title = id === 'band' ? 'Top band' : id === 'hero' ? 'Banner: video and still image' : id === 'seo' ? 'Search and browser tab' : NAMES[id];
  // the Spotlight offers top-level categories that have published pieces, and keeps the one already chosen listed even if it has become hidden or empty
  const offered = (cats.data ?? []).filter((c) => !c.parentId && (c.published > 0 || c.id === v.categoryId));
  const chosenCat = v.categoryId === null ? undefined : (cats.data ?? []).find((c) => c.id === v.categoryId);
  const catProblem = chosenCat ? (!chosenCat.isVisible ? 'is hidden' : (chosenCat.inStock ?? 0) < 4 ? `has only ${chosenCat.inStock ?? 0} ${chosenCat.inStock === 1 ? 'piece' : 'pieces'} in stock (the section needs 4)` : null) : null;
  const changeCategory = (next: number | null) => {
    if (next === v.categoryId) return;
    if ((v.productIds as number[]).length) setPendingCat(next);
    else set({ categoryId: next, productIds: [], products: [] });
  };
  const textOf = (k: string, label: string, max: number, opts: { optional?: boolean; hint?: ReactNode; placeholder?: string } = {}) => (
    <TextField label={label} optional={opts.optional} hint={opts.hint} placeholder={opts.placeholder} value={v[k] ?? ''} maxLength={max} disabled={!canEdit} onChange={(e) => set({ [k]: e.target.value })} />
  );
  const titleOf = (k: string, label: string, max = 120) => <TitleField label={label} value={v[k] ?? ''} max={max} onChange={(t) => set({ [k]: t })} />;

  let body: ReactNode = null;
  switch (id) {
    case 'band':
      body = (
        <>
          {textOf('lead', 'First message', 160, { optional: true, hint: 'Shown first. The same as Settings → Top bar text.' })}
          <Field label="More messages" hint="Up to 8. They scroll one after another.">
            <ListRows
              items={v.messages as string[]}
              max={8}
              canEdit={canEdit}
              addLabel="Add a message"
              name={(i) => `Message ${i + 2}`}
              blank={() => ''}
              onChange={(messages) => set({ messages })}
              render={(m, put, i) => <TextField label={`Message ${i + 2}`} value={m} maxLength={80} disabled={!canEdit} onChange={(e) => put(e.target.value)} />}
            />
          </Field>
          <Switch checked={v.saleNote} disabled={!canEdit} onChange={(saleNote) => set({ saleNote })} label="Add “Sale & deals on now” while a sale runs" />
        </>
      );
      break;
    case 'hero':
      body = (
        <>
          <MediaSlotField label="Banner video" slot="heroVideo" media={data.hero.video} canEdit={canEdit} />
          <MediaSlotField
            label="Still image"
            slot="heroPoster"
            media={data.hero.poster}
            canEdit={canEdit}
            alt={v.posterAlt}
            onAlt={(posterAlt) => set({ posterAlt })}
            hint="Shown while the video loads, and instead of it on slow connections. Use a frame from the video, at least 1600 px wide."
          />
          {data.hero.video && !data.hero.poster && <InlineAlert tone="warn">Add a still image: without it, phones show the first slide’s photo until the video plays.</InlineAlert>}
          <Switch
            checked={v.heroVideo}
            disabled={!canEdit}
            onChange={(heroVideo) => set({ heroVideo })}
            label="Play the video behind the slides"
            description={data.hero.video ? 'Off: each slide shows its own photo instead.' : 'Upload a video first. Until then each slide shows its own photo.'}
          />
          {textOf('eyebrow', 'Small line above the headline', 80, { optional: true })}
          <Switch checked={v.showSeal} disabled={!canEdit} onChange={(showSeal) => set({ showSeal })} label="Show the round “Dressed by Adlouni” seal" />
          <p className="text-[12px] text-ink-3">The headlines, buttons and slide photos are the carousel slides on this page.</p>
        </>
      );
      break;
    case 'sale':
      body = (
        <>
          <p className="text-[13px] text-ink-2">The strip shows by itself while a sale or an order offer runs, with its biggest discount. It links to Sale & deals.</p>
          {textOf('button', 'Link text', 40, { optional: true })}
        </>
      );
      break;
    case 'categories':
      body = (
        <>
          {textOf('eyebrow', 'Small label', 60, { optional: true })}
          {titleOf('title', 'Title')}
          {textOf('linkLabel', 'Text under each category', 30, { optional: true })}
          <p className="text-[12px] text-ink-3">
            The categories, their photos and their order are in <Link className="underline" to="/categories">Categories</Link>.
          </p>
        </>
      );
      break;
    case 'featured':
      body = (
        <>
          {textOf('eyebrow', 'Small label', 60, { optional: true })}
          {titleOf('title', 'Title')}
          <Field label="How many pieces" hint="4 to 12, newest first.">
            <NumberInput value={v.limit} min={4} max={12} disabled={!canEdit} onChange={(limit) => set({ limit: Math.min(12, Math.max(4, limit ?? 8)) })} />
          </Field>
          <p className="text-[12px] text-ink-3">
            The pieces are the products with the Featured switch on. <Link className="underline" to="/products?featured=true">Featured products</Link>
          </p>
        </>
      );
      break;
    case 'week': {
      const cur = data.pieceOfWeek.current;
      // the chosen product: as saved, or as just picked (from the search row)
      const weekPicked: ProductView | null = !v.productId
        ? null
        : data.pieceOfWeek.product && data.pieceOfWeek.product.id === v.productId
          ? data.pieceOfWeek.product
          : { id: v.productId, title: weekProduct.data?.title ?? (v.productTitle as string) ?? '…', status: 'published', inStock: (v.productInStock as boolean) ?? true, cover: (v.productCover as string) ?? null };
      const colours = weekProduct.data && weekProduct.data.id === v.productId ? weekProduct.data.colours : v.productId === data.pieceOfWeek.productId ? data.pieceOfWeek.colours : [];
      body = (
        <>
          <Segmented
            ariaLabel="How the piece is picked"
            value={v.mode}
            onChange={(mode) => set({ mode })}
            options={[
              { value: 'auto', label: 'Automatic' },
              { value: 'chosen', label: 'I choose' },
            ]}
          />
          {cur && (
            <InlineAlert tone={cur.source === 'fallback' ? 'warn' : 'info'}>
              {cur.source === 'fallback' ? 'Your piece is not available, the automatic pick is showing instead: ' : 'Showing this week: '}
              <strong>
                {cur.title}
                {cur.colour ? `, ${cur.colour}` : ''}
              </strong>
            </InlineAlert>
          )}
          {v.mode === 'auto' ? (
            <p className="flex gap-1.5 text-[13px] text-ink-2">
              <Sparkles className="mt-0.5 size-4 shrink-0" />
              Every Monday the store picks the best seller of the last 28 days among the published pieces that have a “worn by a model” photo and are in stock in at least two sizes (a tie goes to a featured piece, then the newest). It keeps it all week and never picks last week’s piece again. If no piece qualifies it uses a featured piece in stock, then the newest piece in stock.
            </p>
          ) : (
            <>
              <Field label="Product">
                <div className="flex flex-col gap-2">
                  {v.productId ? (
                    <Picked p={weekPicked!} />
                  ) : (
                    <p className="text-[13px] text-ink-3">No product chosen yet.</p>
                  )}
                  {weekPicked && (weekPicked.status !== 'published' || !weekPicked.inStock) && (
                    <InlineAlert tone="danger">Your piece is not available ({weekPicked.status !== 'published' ? 'not published' : 'sold out'}), the automatic pick is showing instead.</InlineAlert>
                  )}
                  {canEdit && (
                    <div>
                      <Button size="sm" variant="outline" onClick={() => setChoose('week')}>
                        {v.productId ? 'Change' : 'Choose a product'}
                      </Button>
                    </div>
                  )}
                </div>
              </Field>
              {colours.length > 1 && (
                <Field label="Colour shown first">
                  <Select value={v.colourId ?? ''} disabled={!canEdit} onChange={(e) => set({ colourId: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">First colour in stock</option>
                    {colours.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <MediaSlotField
                label="Own photo"
                slot="weekPhoto"
                media={data.pieceOfWeek.photo}
                canEdit={canEdit}
                alt={v.photoAlt}
                onAlt={(photoAlt) => set({ photoAlt })}
                hint="Optional. Without it the product’s own photos show, following the colour picked."
              />
              <TitleField label="Title" optional value={v.title} onChange={(title) => set({ title })} />
              <Field label="Text" optional hint="Leave empty to use the first line of the product’s description.">
                <TextArea rows={2} maxLength={400} value={v.text} disabled={!canEdit} onChange={(e) => set({ text: e.target.value })} />
              </Field>
            </>
          )}
          {textOf('eyebrow', 'Small label', 60, { optional: true })}
        </>
      );
      break;
    }
    case 'spotlight':
      body = (
        <>
          {data.spotlight.current ? (
            <InlineAlert tone={data.spotlight.current.source === 'fallback' ? 'warn' : 'info'}>
              {data.spotlight.current.source === 'fallback' ? 'Your category cannot show right now, so the store shows another: ' : 'Showing now: '}
              <strong>{data.spotlight.current.name}</strong> ({data.spotlight.current.count} in stock)
            </InlineAlert>
          ) : (
            <InlineAlert tone="warn">The Spotlight is hidden: no category has 4 pieces in stock yet.</InlineAlert>
          )}
          <Field label="Category" hint="Automatic: the first category with a photo that has at least 4 pieces in stock. Pieces in its sub-categories count.">
            {cats.error && !cats.data ? (
              <div className="flex items-center gap-2">
                <p className="text-[13px] text-danger">The categories could not be loaded.</p>
                <Button size="sm" variant="outline" onClick={() => cats.refetch()}>
                  Try again
                </Button>
              </div>
            ) : (
              <Select value={v.categoryId ?? ''} disabled={!canEdit || !cats.data} onChange={(e) => changeCategory(e.target.value ? Number(e.target.value) : null)}>
                <option value="">Automatic</option>
                {offered.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.inStock ?? 0} in stock{!c.isVisible ? ' · hidden' : ''}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {catProblem && <InlineAlert tone="warn">“{chosenCat!.name}” {catProblem}, so the store shows another category instead.</InlineAlert>}
          {v.categoryId !== null && (
            <Field label="Pieces" hint="Up to 4, from this category or its sub-categories. The rest are filled with pieces in stock, featured first, then newest. With fewer than 4 pieces in stock the section is hidden.">
              <div className="flex flex-col gap-2">
                {(v.productIds as number[]).map((pid) => {
                  const p = (v.products as ProductView[]).find((x) => x.id === pid) ?? { id: pid, title: '…', status: 'published', inStock: true, cover: null };
                  return <Picked key={pid} p={p} label={`Remove ${p.title}`} onRemove={canEdit ? () => set({ productIds: (v.productIds as number[]).filter((x) => x !== pid) }) : undefined} />;
                })}
                {canEdit && (v.productIds as number[]).length < 4 && (
                  <div>
                    <Button size="sm" variant="outline" onClick={() => setChoose('spot')}>
                      Add a piece
                    </Button>
                  </div>
                )}
              </div>
            </Field>
          )}
          <MediaSlotField label="Own photo" slot="spotPhoto" media={data.spotlight.photo} canEdit={canEdit} alt={v.photoAlt} onAlt={(photoAlt) => set({ photoAlt })} hint="Optional. Without it the category’s photo shows." />
          {textOf('eyebrow', 'Small label', 60, { optional: true, hint: '{count} is the number of pieces in stock, {category} the category’s name.' })}
          {textOf('button', 'Button text', 60, { optional: true, hint: '{category} is the category’s name.' })}
        </>
      );
      break;
    case 'story':
      body = (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <MediaSlotField label="Large photo" slot="story1" media={data.story.photo1} canEdit={canEdit} alt={v.alt1} onAlt={(alt1) => set({ alt1 })} />
            <MediaSlotField label="Small photo" slot="story2" media={data.story.photo2} canEdit={canEdit} alt={v.alt2} onAlt={(alt2) => set({ alt2 })} hint="Sits over the corner of the large photo." />
          </div>
          {textOf('eyebrow', 'Small label', 60, { optional: true })}
          {titleOf('title', 'Title', 160)}
          <Field label="Text" optional>
            <TextArea rows={4} maxLength={600} value={v.text} disabled={!canEdit} onChange={(e) => set({ text: e.target.value })} />
          </Field>
          <Field label="Figures" hint={`Up to 4. A whole number counts up as it appears. {branches} is the number of branches (now ${data.branches}); that figure hides while it is 0.`}>
            <ListRows
              items={v.figures as { label: string; value: string }[]}
              max={4}
              canEdit={canEdit}
              addLabel="Add a figure"
              name={(i) => `figure ${i + 1}`}
              blank={() => ({ label: '', value: '' })}
              onChange={(figures) => set({ figures })}
              render={(f, put) => (
                <div className="grid gap-2 sm:grid-cols-2">
                  <TextField label="Label" value={f.label} maxLength={30} disabled={!canEdit} onChange={(e) => put({ ...f, label: e.target.value })} placeholder="Since" />
                  <TextField label="Figure" value={f.value} maxLength={12} disabled={!canEdit} onChange={(e) => put({ ...f, value: e.target.value })} placeholder="1977" />
                </div>
              )}
            />
          </Field>
          <Switch checked={v.hasButton} disabled={!canEdit} onChange={(hasButton) => set({ hasButton })} label="Show a button" />
          {v.hasButton && (
            <div className="grid gap-3 sm:grid-cols-3">
              <TextField label="Button text" value={v.button.label} maxLength={60} disabled={!canEdit} onChange={(e) => set({ button: { ...v.button, label: e.target.value } })} />
              <TextField label="Link" hint={<LinkNote value={v.button.url} />} value={v.button.url} maxLength={400} disabled={!canEdit} onChange={(e) => set({ button: { ...v.button, url: e.target.value } })} />
              <Field label="Icon">
                <Select value={v.button.icon} disabled={!canEdit} onChange={(e) => set({ button: { ...v.button, icon: e.target.value } })}>
                  <option value="play">Play (for a film)</option>
                  <option value="arrow">Arrow</option>
                </Select>
              </Field>
            </div>
          )}
        </>
      );
      break;
    case 'lookbook':
      body = (
        <>
          <Segmented
            ariaLabel="Which photos show"
            value={v.mode}
            onChange={(mode) => set({ mode })}
            options={[
              { value: 'auto', label: 'Automatic' },
              { value: 'chosen', label: 'I choose' },
            ]}
          />
          {v.mode === 'auto' ? (
            <p className="flex gap-1.5 text-[13px] text-ink-2">
              <Sparkles className="mt-0.5 size-4 shrink-0" />
              Every photo marked “worn by a model” on a published product, featured products first, newest first, up to 10.
            </p>
          ) : (
            <Field label="Photos" hint="Drag to change the order. If fewer than 4 can show, the store adds automatic ones to reach 4.">
              <div className="flex flex-col gap-2">
                {(v.photos as LookPhoto[]).length ? (
                  <SortableList
                    items={v.photos as LookPhoto[]}
                    disabled={!canEdit}
                    className="divide-y divide-line rounded-sm border border-line"
                    onReorder={(photos) => set({ photos, photoIds: photos.map((p) => p.id) })}
                    render={(p, handle) => (
                      <div className="flex items-center gap-3 px-2 py-1.5">
                        {handle}
                        <img src={p.url} alt="" className="h-12 w-9 shrink-0 rounded-xs object-cover" />
                        <span className="min-w-0 flex-1 truncate text-sm">{p.title}</span>
                        {p.status !== 'published' && <Badge tone="warn">Hidden</Badge>}
                        {canEdit && (
                          <IconButton size="sm" label={`Remove ${p.title}`} onClick={() => set({ photos: (v.photos as LookPhoto[]).filter((x) => x.id !== p.id), photoIds: (v.photoIds as number[]).filter((x) => x !== p.id) })}>
                            <X className="size-4" />
                          </IconButton>
                        )}
                      </div>
                    )}
                  />
                ) : (
                  <p className="text-[13px] text-ink-3">No photos chosen yet.</p>
                )}
                {canEdit && (
                  <div>
                    <Button size="sm" variant="outline" onClick={() => setLooks(true)}>
                      Choose photos
                    </Button>
                  </div>
                )}
              </div>
            </Field>
          )}
          {textOf('eyebrow', 'Small label', 60, { optional: true })}
          {titleOf('title', 'Title')}
          {textOf('hint', 'Line on the right', 80, { optional: true })}
        </>
      );
      break;
    case 'services':
      body = (
        <ListRows
          items={v.items as { icon: string; title: string; text: string }[]}
          max={4}
          canEdit={canEdit}
          addLabel="Add a service"
          name={(i) => `service ${i + 1}`}
          blank={() => ({ icon: 'star', title: '', text: '' })}
          onChange={(items) => set({ items })}
          render={(s, put) => (
            <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
              <Field label="Icon">
                <Select value={s.icon} disabled={!canEdit} onChange={(e) => put({ ...s, icon: e.target.value })}>
                  {Object.entries(SERVICE_ICONS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="grid gap-2">
                <TextField label="Title" value={s.title} maxLength={40} disabled={!canEdit} onChange={(e) => put({ ...s, title: e.target.value })} />
                <TextField label="Line" optional value={s.text} maxLength={100} disabled={!canEdit} onChange={(e) => put({ ...s, text: e.target.value })} />
              </div>
            </div>
          )}
        />
      );
      break;
    case 'statement':
      body = (
        <>
          {textOf('eyebrow', 'Small label', 60, { optional: true })}
          <Field label="Sentence" hint="Write [1] and [2] where the two small photos sit.">
            <TextArea rows={3} maxLength={300} value={v.sentence} disabled={!canEdit} onChange={(e) => set({ sentence: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <MediaSlotField label="Small photo [1]" slot="pill1" media={data.statement.pill1} canEdit={canEdit} />
            <MediaSlotField label="Small photo [2]" slot="pill2" media={data.statement.pill2} canEdit={canEdit} />
          </div>
          <Switch checked={v.hasLink} disabled={!canEdit} onChange={(hasLink) => set({ hasLink })} label="Show a link" />
          {v.hasLink && (
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label="Link text" value={v.link.label} maxLength={60} disabled={!canEdit} onChange={(e) => set({ link: { ...v.link, label: e.target.value } })} />
              <TextField label="Link" hint={<LinkNote value={v.link.url} />} value={v.link.url} maxLength={400} disabled={!canEdit} onChange={(e) => set({ link: { ...v.link, url: e.target.value } })} />
            </div>
          )}
          {textOf('signature', 'Signature', 80, { optional: true })}
        </>
      );
      break;
    case 'seo': {
      const fillStore = (t: string) => t.replace(/\{store\}/g, data.storeName);
      body = (
        <>
          {textOf('title', 'Browser tab title', 90, { hint: '{store} is the store’s name.' })}
          <Field label="Search description" hint="Shown under the title in Google. About 150 characters.">
            <TextArea rows={3} maxLength={200} value={v.description} disabled={!canEdit} onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <div className="rounded-sm border border-line p-3" aria-label="Search result preview">
            <p className="truncate text-[16px] text-[#1a0dab]">{fillStore(v.title)}</p>
            <p className="line-clamp-2 text-[13px] text-ink-2">{fillStore(v.description).slice(0, 160)}</p>
          </div>
        </>
      );
      break;
    }
  }

  return (
    <>
      <Dialog
        open
        onOpenChange={(o) => !o && onClose()}
        title={title}
        size="lg"
        footer={
          canEdit ? (
            <>
              {id !== 'banners' && (
                <Button variant="ghost" className="sm:mr-auto" onClick={resetWording}>
                  Reset to the original wording
                </Button>
              )}
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button loading={save.pending} onClick={submit}>
                Save
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
          )
        }
      >
        <div className="flex flex-col gap-4">
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          {body}
        </div>
      </Dialog>
      <ConfirmDialog
        open={pendingCat !== undefined}
        onOpenChange={(o) => !o && setPendingCat(undefined)}
        title="Change category?"
        description={`The ${((v.productIds ?? []) as number[]).length} chosen ${((v.productIds ?? []) as number[]).length === 1 ? 'piece' : 'pieces'} will be cleared.`}
        confirmLabel="Change category"
        danger
        onConfirm={async () => {
          set({ categoryId: pendingCat ?? null, productIds: [], products: [] });
          setPendingCat(undefined);
          return true;
        }}
      />
      <ProductChooser
        open={choose !== null}
        onOpenChange={(o) => !o && setChoose(null)}
        title={choose === 'week' ? 'Piece of the week' : 'Add a piece to the spotlight'}
        categoryId={choose === 'spot' ? (v.categoryId as number | null) : null}
        onPick={(p) => {
          if (choose === 'week') set({ productId: p.id, colourId: null, productTitle: p.title, productCover: p.cover, productInStock: p.stock_available > 0 });
          else if (!(v.productIds as number[]).includes(p.id))
            set({ productIds: [...(v.productIds as number[]), p.id], products: [...(v.products as ProductView[]), { id: p.id, title: p.title, status: p.status, inStock: p.stock_available > 0, cover: p.cover }] });
        }}
      />
      {id === 'lookbook' && <LookPhotoPicker open={looks} onOpenChange={setLooks} chosen={v.photoIds as number[]} onDone={(photoIds, photos) => set({ photoIds, photos })} />}
    </>
  );
}

/** One line under a section's name: what it shows now. */
function summary(id: EditorId, d: HomeData): string {
  switch (id) {
    case 'band':
      return [d.band.lead, ...d.band.messages].filter(Boolean).join(' · ') || 'No messages: the band is hidden';
    case 'hero':
      return `${d.hero.video && d.heroVideo ? 'Video on' : d.hero.video ? 'Video off: slide photos' : 'No video: slide photos'}${d.hero.eyebrow ? ` · ${d.hero.eyebrow}` : ''}`;
    case 'sale':
      return 'Shows while a sale runs';
    case 'categories':
      return plain(d.categories.title);
    case 'featured':
      return `${plain(d.featured.title)} · up to ${d.featured.limit}`;
    case 'banners':
      return 'The lifestyle banners above';
    case 'week': {
      const c = d.pieceOfWeek.current;
      return `${d.pieceOfWeek.mode === 'auto' ? 'Automatic' : 'Chosen'}${c ? ` · ${c.title}${c.source === 'fallback' ? ' (your piece is unavailable)' : ''}` : ' · nothing in stock'}`;
    }
    case 'spotlight':
      return d.spotlight.categoryId === null ? 'Automatic category' : `${d.spotlight.products.length || 'No'} chosen ${d.spotlight.products.length === 1 ? 'piece' : 'pieces'}, the rest automatic`;
    case 'story':
      return plain(d.story.title);
    case 'lookbook':
      return d.lookbook.mode === 'auto' ? 'Automatic photos' : `${d.lookbook.photos.length} chosen ${d.lookbook.photos.length === 1 ? 'photo' : 'photos'}`;
    case 'services':
      return d.services.map((s) => s.title).join(' · ') || 'No services: hidden';
    case 'statement':
      return d.statement.sentence.replace(/\[[12]\]/g, '').slice(0, 80);
    case 'seo':
      return d.seo.title.replace(/\{store\}/g, d.storeName);
  }
}

export function HomeEditor({ canEdit }: { canEdit: boolean }) {
  const q = useHomeData();
  const save = useAction(saveHome);
  const [open, setOpen] = useState<EditorId | null>(null);
  const d = q.data;
  const rows = (d?.sections ?? []).map((s, i) => ({ ...s, id: i + 1, key: s.id }));
  const saveSections = (list: { key: SectionId; visible: boolean }[]) => save.run({ sections: list.map((s) => ({ id: s.key, visible: s.visible })) }, { silent: false });

  const row = (id: EditorId, extra?: ReactNode, handle?: ReactNode, visible = true) => (
    <div className="flex items-center gap-3 px-3 py-2.5">
      {handle ?? <span className="w-5 shrink-0" aria-hidden />}
      <div className={`min-w-0 flex-1 ${visible ? '' : 'opacity-50'}`}>
        <p className="flex items-center gap-2 truncate font-medium">
          {id === 'band' ? 'Top band' : id === 'hero' ? 'Banner' : id === 'seo' ? 'Search and browser tab' : NAMES[id]}
          {!visible && <Badge>Hidden</Badge>}
        </p>
        <p className="truncate text-[12px] text-ink-3">{d ? summary(id, d) : ''}</p>
      </div>
      {extra}
      {id !== 'banners' && (
        <IconButton size="sm" label={`Edit ${id === 'band' ? 'top band' : id === 'hero' ? 'banner' : id === 'seo' ? 'search and browser tab' : NAMES[id]}`} onClick={() => setOpen(id)}>
          <Pencil className="size-4" />
        </IconButton>
      )}
    </div>
  );

  return (
    <Card title="Page sections" padded={false}>
      <p className="border-b border-line px-4 py-2.5 text-[13px] text-ink-3">Everything on the store’s home page, top to bottom. Drag to change the order, use the eye to hide a section, and the pencil to change its words and photos.</p>
      {q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !d ? (
        <div className="space-y-2 p-4">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-12" />)}</div>
      ) : (
        <div className="divide-y divide-line">
          {row('band')}
          {row('hero')}
          <SortableList
            items={rows}
            disabled={!canEdit || save.pending}
            className="divide-y divide-line"
            onReorder={(next) => void saveSections(next)}
            render={(s, handle) =>
              row(
                s.key,
                canEdit && (
                  <IconButton
                    size="sm"
                    label={`${s.visible ? 'Hide' : 'Show'} ${NAMES[s.key]}`}
                    aria-pressed={!s.visible}
                    onClick={() => void saveSections(rows.map((r) => (r.key === s.key ? { ...r, visible: !r.visible } : r)))}
                  >
                    {s.visible ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
                  </IconButton>
                ),
                handle,
                s.visible,
              )
            }
          />
          {row('seo')}
        </div>
      )}
      {open && d && <SectionDialog key={open} id={open} data={d} canEdit={canEdit} onClose={() => setOpen(null)} />}
    </Card>
  );
}

