import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ImagePlus, Monitor, Pencil, Plus, Smartphone, Star } from 'lucide-react';
import { useState } from 'react';
import { can, useStaff } from '../../auth/session.ts';
import { defineAction, useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { SortableList } from '../../domain/Sortable.tsx';
import { dateTime, isoToLocalInput, localInputToIso } from '../../lib/format.ts';
import { Button, ButtonLink, IconButton } from '../../ui/button.tsx';
import { Field, Segmented, Select, Switch, TextArea, TextField , TextInput } from '../../ui/fields.tsx';
import { Badge, Card, EmptyState, ErrorState, InlineAlert, PageHeader, Skeleton } from '../../ui/layout.tsx';
import { ConfirmDialog, Dialog } from '../../ui/overlay.tsx';
import { HomeEditor, LinkNote, useHomeData, usePromotionsBrief } from './HomeEditor.tsx';
import { normalizeLink } from './links.ts';

type Placement = 'carousel' | 'banner';
interface Slide {
  id: number;
  /** carousel: the slides at the top of the store; banner: a full-width lifestyle photo between the sections */
  placement: Placement;
  title: string;
  text: string | null;
  button_text: string | null;
  link_url: string | null;
  second_button_text: string | null;
  second_button_url: string | null;
  promotion_id: number | null;
  starts_at: string | null;
  ends_at: string | null;
  is_active: boolean;
  /** keep showing the slide after its linked promotion has ended */
  keep_after_sale: boolean;
  /** what the store does with the slide right now (the API works it out with the store's own rule) */
  state: 'shown' | 'off' | 'scheduled' | 'expired' | 'sale_ended';
  sale_state: 'none' | 'running' | 'scheduled' | 'paused' | 'ended';
  sort_order: number;
  image: { small: string; medium: string; large: string };
}

const keys = () => [qk.slides];
const saveSlide = defineAction({
  id: 'content.saveSlide',
  area: 'content',
  level: 'edit',
  describe: (i: { id?: number; fields: Record<string, unknown> }) => `${i.id ? 'Update' : 'Add'} home slide “${String(i.fields.title ?? '')}”`,
  run: (i: { id?: number; fields: Record<string, string | number | boolean | null>; image?: File | null }) => {
    if (!i.image && i.id) return api.patch(`/home-slides/${i.id}`, i.fields).then(() => true);
    const f = new FormData();
    if (i.image) f.append('image', i.image);
    // multipart cannot carry null: leave cleared fields out on create; on edit with an image, send JSON nulls afterwards
    for (const [k, v] of Object.entries(i.fields)) if (v !== null && v !== '') f.append(k, String(v));
    return api.upload(i.id ? 'PATCH' : 'POST', i.id ? `/home-slides/${i.id}` : '/home-slides', f).then(async () => {
      const nulls = Object.fromEntries(Object.entries(i.fields).filter(([, v]) => v === null));
      if (i.id && Object.keys(nulls).length) await api.patch(`/home-slides/${i.id}`, nulls);
      return true;
    });
  },
  invalidates: () => keys(),
  success: (_o, i) => (i.id ? 'Slide saved' : 'Slide added'),
});
const toggleSlide = defineAction({
  id: 'content.toggleSlide',
  area: 'content',
  level: 'edit',
  describe: (i: { id: number; isActive: boolean }) => `${i.isActive ? 'Show' : 'Hide'} slide #${i.id}`,
  run: (i: { id: number; isActive: boolean }) => api.patch(`/home-slides/${i.id}`, { isActive: i.isActive }).then(() => true),
  invalidates: () => keys(),
  success: false,
});
const deleteSlide = defineAction({
  id: 'content.deleteSlide',
  area: 'content',
  level: 'edit',
  confirm: 'destructive',
  describe: (i: { id: number; title: string }) => `Delete slide “${i.title}”`,
  run: (i: { id: number; title: string }) => api.del(`/home-slides/${i.id}`).then(() => true),
  invalidates: () => keys(),
  success: () => 'Slide deleted',
});
const reorderSlides = defineAction({
  id: 'content.reorderSlides',
  area: 'content',
  level: 'edit',
  describe: (i: { ids: number[]; placement: Placement }) => (i.placement === 'banner' ? 'Reorder home banners' : 'Reorder home slides'),
  run: (i: { ids: number[]; placement: Placement }) => api.put('/home-slides/order', i).then(() => true),
  invalidates: () => keys(),
  success: false,
});

export default function HomePage() {
  const me = useStaff();
  const canEdit = can(me, 'content', 'edit');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: qk.slides, queryFn: ({ signal }) => api.get<{ items: Slide[] }>('/home-slides', { signal }).then((r) => r.items), staleTime: 5 * 60_000 });
  const reorder = useAction(reorderSlides);
  const toggle = useAction(toggleSlide);
  const [editing, setEditing] = useState<Slide | Placement | null>(null);
  const [preview, setPreview] = useState<'desktop' | 'phone'>('desktop');
  const home = useHomeData();
  // the slides the store shows: the API applies the store's own rule (on, inside its dates, sale not over)
  const live = (q.data ?? []).filter((s) => s.placement === 'carousel' && s.state === 'shown');
  const filmOn = !!(home.data && home.data.heroVideo && home.data.hero.video);
  const filmPoster = filmOn ? (home.data!.hero.poster?.url ?? null) : null;

  /** One sortable list: the carousel slides or the banners (each is ordered on its own). */
  const list = (placement: Placement) => {
    const items = q.data?.filter((s) => s.placement === placement);
    if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
    if (!items) return <div className="space-y-2 p-5">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-16" />)}</div>;
    if (!items.length)
      return placement === 'carousel' ? (
        <EmptyState title="No slides yet" description="Add a wide photo with a short title and a button." icon={<ImagePlus className="size-8" strokeWidth={1.5} />} />
      ) : (
        <EmptyState title="No banners yet" description="Add lifestyle photos of people wearing your pieces. They show two side by side in the Lifestyle banners section." icon={<ImagePlus className="size-8" strokeWidth={1.5} />} />
      );
    return (
      <SortableList
        items={items}
        disabled={!canEdit}
        className="divide-y divide-line"
        onReorder={(next) => {
          qc.setQueryData<Slide[]>(qk.slides, (all) => [...next, ...(all ?? []).filter((s) => s.placement !== placement)]);
          reorder.run({ ids: next.map((s) => s.id), placement }).then((r) => {
            if (!r) void qc.invalidateQueries({ queryKey: qk.slides });
          });
        }}
        render={(s, handle) => (
          <div className="flex items-center gap-3 px-3 py-2.5">
            {handle}
            <img src={s.image.small} alt="" className="h-12 w-20 shrink-0 rounded-sm bg-muted object-cover" loading="lazy" />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 truncate font-medium">
                {s.title}
                {s.state === 'off' ? <Badge>Off</Badge> : s.state === 'scheduled' ? <Badge tone="info">Scheduled</Badge> : s.state === 'expired' ? <Badge>Ended</Badge> : s.state === 'sale_ended' ? <Badge tone="warn">Hidden: its sale ended</Badge> : null}
              </p>
              <p className="truncate text-[12px] text-ink-3">{s.starts_at || s.ends_at ? `${s.starts_at ? dateTime(s.starts_at) : 'now'} → ${s.ends_at ? dateTime(s.ends_at) : 'no end'}` : (s.link_url ?? 'No link')}</p>
            </div>
            {canEdit && (
              <>
                <Switch checked={s.is_active} ariaLabel={`Show ${s.title || 'this photo'} on the home page`} onChange={(on) => toggle.run({ id: s.id, isActive: on })} />
                <IconButton size="sm" label={`Edit ${s.title}`} onClick={() => setEditing(s)}>
                  <Pencil className="size-4" />
                </IconButton>
              </>
            )}
          </div>
        )}
      />
    );
  };

  return (
    <>
      <PageHeader
        title="Home page"
        description="Everything on the store’s home page: the sections and their order, the carousel slides at the top and the lifestyle banners."
        actions={
          <>
            {can(me, 'products', 'view') && (
              <ButtonLink to="/products?featured=true" variant="outline" icon={<Star className="size-4" />}>
                Featured products
              </ButtonLink>
            )}
            {canEdit && (
              <Button icon={<Plus className="size-4" />} onClick={() => setEditing('carousel')}>
                Add slide
              </Button>
            )}
          </>
        }
      />
      <div className="mb-4">
        <HomeEditor canEdit={canEdit} />
      </div>
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-3">
          <Card title="Carousel slides" padded={false}>
            <p className="border-b border-line px-4 py-2.5 text-[13px] text-ink-3">The headlines at the top of the store, shown one after another over the banner film (or over their own photos when the film is off). The store shows every slide that is on, inside its dates and, for a sale slide, still in its sale. Drag to change the order.</p>
            {list('carousel')}
          </Card>
          <Card
            title="Lifestyle banners"
            padded={false}
            actions={
              canEdit && (
                <Button size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => setEditing('banner')}>
                  Add banner
                </Button>
              )
            }
          >
            <p className="border-b border-line px-4 py-2.5 text-[13px] text-ink-3">Photos of people wearing your pieces, two side by side where the “Lifestyle banners” section sits in the page sections above (an odd last photo runs the full width). The Text shows as a small label above the title.</p>
            {list('banner')}
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
        <Card
          title="Preview"
          actions={
            <Segmented
              ariaLabel="Preview size"
              value={preview}
              onChange={setPreview}
              options={[
                { value: 'desktop', label: <Monitor className="size-4" aria-label="Desktop" /> },
                { value: 'phone', label: <Smartphone className="size-4" aria-label="Phone" /> },
              ]}
            />
          }
        >
          {live[0] || filmOn ? (
            <div className={preview === 'phone' ? 'mx-auto w-56' : ''}>
              <div className={`relative overflow-hidden rounded-sm bg-muted ${preview === 'phone' ? 'aspect-[4/5]' : 'aspect-[16/7]'}`}>
                {/* with the film on, the store shows the film (its still image here) behind every slide's words */}
                {(filmOn ? (filmPoster ?? live[0]?.image.medium) : live[0]?.image.medium) && <img src={(filmOn ? filmPoster : null) ?? live[0]!.image.medium} alt="" className="absolute inset-0 size-full object-cover" />}
                <div className="absolute inset-0 bg-gradient-to-t from-black/50 to-transparent" />
                {live[0] && (
                  <div className="absolute inset-x-0 bottom-0 p-4 text-white">
                    <p className="font-serif text-lg leading-tight font-semibold">{live[0].title.replace(/\*/g, '')}</p>
                    {live[0].text && <p className="mt-1 line-clamp-2 text-[12px] opacity-90">{live[0].text}</p>}
                    {live[0].button_text && <span className="mt-2 inline-block rounded-xs bg-white px-3 py-1 text-[12px] font-medium text-black">{live[0].button_text}</span>}
                  </div>
                )}
                {filmOn && <span className="absolute top-2 left-2 rounded-xs bg-black/60 px-2 py-0.5 text-[11px] text-white">Film playing</span>}
              </div>
              <p className="mt-2 text-center text-[12px] text-ink-3">
                {live.length
                  ? `The store shows ${live.length} ${live.length === 1 ? 'slide' : 'slides'}, one after another (the first is shown here)${filmOn ? ', over the banner film' : ''}.`
                  : 'No slide is on: the film plays with no headline.'}
              </p>
            </div>
          ) : (
            <p className="text-[13px] text-ink-3">No slide is on right now.</p>
          )}
        </Card>
        </div>
      </div>
      {editing && <SlideDialog slide={typeof editing === 'string' ? null : editing} placement={typeof editing === 'string' ? editing : editing.placement} onClose={() => setEditing(null)} />}
    </>
  );
}

const PROMO_STATE = { running: 'running now', scheduled: 'starts later', paused: 'paused', ended: 'ended' } as const;
const placementIsBanner = (p: Placement) => p === 'banner';

function SlideDialog({ slide, placement, onClose }: { slide: Slide | null; placement: Placement; onClose: () => void }) {
  const banner = placement === 'banner';
  const noun = banner ? 'banner' : 'slide';
  const save = useAction(saveSlide);
  const del = useAction(deleteSlide);
  // from the home page's own list, so a content-only editor can use the countdown picker (audit P6.3)
  const promos = usePromotionsBrief(!placementIsBanner(placement));
  const [image, setImage] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(slide?.image.medium ?? null);
  const [v, setV] = useState({
    title: slide?.title ?? '',
    text: slide?.text ?? '',
    buttonText: slide?.button_text ?? '',
    linkUrl: slide?.link_url ?? '',
    secondButtonText: slide?.second_button_text ?? '',
    secondButtonUrl: slide?.second_button_url ?? '',
    promotionId: slide?.promotion_id ? String(slide.promotion_id) : '',
    startsAt: isoToLocalInput(slide?.starts_at),
    endsAt: isoToLocalInput(slide?.ends_at),
    isActive: slide?.is_active ?? true,
    keepAfterSale: slide?.keep_after_sale ?? false,
  });
  const [error, setError] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));

  async function submit() {
    setError(null);
    if (!slide && !image) return setError(`Choose a photo for the ${noun}.`);
    if (!v.title.trim()) return setError('Enter a title.');
    const startsAt = v.startsAt ? localInputToIso(v.startsAt) : null;
    const endsAt = v.endsAt ? localInputToIso(v.endsAt) : null;
    if (startsAt && endsAt && endsAt <= startsAt) return setError('The end must be after the start.');
    if (v.linkUrl.trim() && normalizeLink(v.linkUrl) === null) return setError('The button link cannot be opened. Use a store path such as /c/jackets, or a full https:// address.');
    if (!banner && v.secondButtonText.trim() && v.secondButtonUrl.trim() && normalizeLink(v.secondButtonUrl) === null) return setError('The second button link cannot be opened. Use a store path such as /c/jackets, or a full https:// address.');
    const fields = {
      ...(slide ? {} : { placement }),
      title: v.title.trim(),
      text: v.text.trim() || null,
      buttonText: v.buttonText.trim() || null,
      linkUrl: v.linkUrl.trim() || null,
      secondButtonText: !banner && v.secondButtonText.trim() && v.secondButtonUrl.trim() ? v.secondButtonText.trim() : null,
      secondButtonUrl: !banner && v.secondButtonText.trim() && v.secondButtonUrl.trim() ? v.secondButtonUrl.trim() : null,
      promotionId: !banner && v.promotionId ? Number(v.promotionId) : null,
      startsAt,
      endsAt,
      isActive: v.isActive,
      ...(banner ? {} : { keepAfterSale: !!v.promotionId && v.keepAfterSale }),
    };
    if (await save.run({ id: slide?.id, fields, image }, { onFieldErrors: (i) => setError(i.map((x) => `${x.path}: ${x.message}`).join(' ')) })) onClose();
  }

  return (
    <>
      <Dialog
        open
        onOpenChange={(o) => !o && onClose()}
        title={`${slide ? 'Edit' : 'Add'} ${noun}`}
        size="lg"
        footer={
          <>
            {slide && (
              <Button variant="ghost" className="text-danger sm:mr-auto" onClick={() => setConfirmDel(true)}>
                Delete {noun}
              </Button>
            )}
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button loading={save.pending} onClick={submit}>
              Save
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <Field label="Photo" hint={banner ? 'A lifestyle photo of people wearing your pieces, at least 1600 px wide. Keep faces away from the bottom: the title sits there.' : 'Wide photos work best (at least 1600 px wide).'}>
            <label className="relative flex aspect-[16/7] cursor-pointer items-center justify-center overflow-hidden rounded-sm border-2 border-dashed border-line-strong bg-muted text-[13px] text-ink-2 hover:border-ink">
              {preview ? <img src={preview} alt="" className="absolute inset-0 size-full object-cover" /> : <span className="flex flex-col items-center gap-2"><ImagePlus className="size-6" />Choose a photo</span>}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic,image/avif"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  if (f.size > 15 * 1024 * 1024) return setError('The photo is larger than 15 MB.');
                  setImage(f);
                  setPreview(URL.createObjectURL(f));
                }}
              />
            </label>
          </Field>
          <TextField label="Title" value={v.title} maxLength={160} onChange={(e) => set({ title: e.target.value })} placeholder="The winter edit" />
          <Field label="Text" optional hint={banner ? 'A few words shown as a small label above the title, for example “Classics · M to 6XL”.' : undefined}>
            <TextArea rows={2} maxLength={400} value={v.text} onChange={(e) => set({ text: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Button text" optional value={v.buttonText} maxLength={60} onChange={(e) => set({ buttonText: e.target.value })} placeholder="Shop now" />
            <TextField label="Button link" optional hint={<LinkNote value={v.linkUrl} />} value={v.linkUrl} maxLength={400} onChange={(e) => set({ linkUrl: e.target.value })} placeholder="/c/jackets" />
          </div>
          {!banner && (
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Second button text" optional hint="An outlined button beside the first, for example “Our story”." value={v.secondButtonText} maxLength={60} onChange={(e) => set({ secondButtonText: e.target.value })} />
              <TextField label="Second button link" optional hint={<LinkNote value={v.secondButtonUrl} />} value={v.secondButtonUrl} maxLength={400} onChange={(e) => set({ secondButtonUrl: e.target.value })} placeholder="/about" />
            </div>
          )}
          {!banner && (
            <>
              <Field label="Countdown to a promotion" optional hint="While the promotion runs the slide shows the time left. Before it starts it says when it starts.">
                {promos.error && !promos.data ? (
                  <div className="flex items-center gap-2">
                    <p className="text-[13px] text-danger">The promotions could not be loaded.</p>
                    <Button size="sm" variant="outline" onClick={() => promos.refetch()}>
                      Try again
                    </Button>
                  </div>
                ) : (
                  <Select value={v.promotionId} onChange={(e) => set({ promotionId: e.target.value })} disabled={!promos.data}>
                    <option value="">None</option>
                    {promos.data
                      ?.filter((p) => p.status !== 'ended' || String(p.id) === v.promotionId)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({PROMO_STATE[p.status]})
                        </option>
                      ))}
                  </Select>
                )}
              </Field>
              {v.promotionId && <Switch checked={v.keepAfterSale} onChange={(keepAfterSale) => set({ keepAfterSale })} label="Keep the slide after the sale" description="Off: the slide hides itself when the promotion ends. On: it stays, without the countdown." />}
            </>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Show from" optional>
              <TextInput type="datetime-local" value={v.startsAt} onChange={(e) => set({ startsAt: e.target.value })} />
            </Field>
            <Field label="Show until" optional>
              <TextInput type="datetime-local" value={v.endsAt} min={v.startsAt || undefined} onChange={(e) => set({ endsAt: e.target.value })} />
            </Field>
          </div>
          <Switch checked={v.isActive} onChange={(isActive) => set({ isActive })} label="Active" />
          <p className="text-[12px] text-ink-3">
            Links: a store path such as <code>/c/jackets</code> or <code>/products/relaxed-hoodie</code>, or a full <code>https://</code> address (<code>wa.me</code>, <code>tel:</code> and <code>mailto:</code> work too).
          </p>
        </div>
      </Dialog>
      {slide && (
        <ConfirmDialog
          open={confirmDel}
          onOpenChange={setConfirmDel}
          title={`Delete this ${noun}?`}
          description={`The ${noun} and its photo are removed. This cannot be undone.`}
          confirmLabel="Delete"
          danger
          onConfirm={async () => {
            const r = await del.run({ id: slide.id, title: slide.title });
            if (r) onClose();
            return !!r;
          }}
        />
      )}
    </>
  );
}
