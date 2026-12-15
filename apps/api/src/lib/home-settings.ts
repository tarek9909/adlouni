import { z } from 'zod';

/**
 * The store's home page as the dashboard edits it (docs/home-dynamic-plan.md). Every default is
 * the wording the store shipped with. Titles mark their italic words with *stars* (without stars
 * the last word is italic) and may break into lines with a new line.
 */

const Id = z.number().int().positive();
const txt = (max: number, def: string) => z.string().trim().max(max).default(def);

/** A photo uploaded into one of the home page's slots (PUT /home-sections/media/:slot). */
export const ImageRef = z.object({ key: z.string().regex(/^home\/[\w-]+$/), alt: z.string().trim().max(200).default('') });
/** The banner video, stored as uploaded (no conversion on this server). */
export const VideoRef = z.object({ key: z.string().regex(/^home\/[\w-]+\.(mp4|webm)$/), type: z.enum(['video/mp4', 'video/webm']), bytes: z.number().int().positive() });
export type ImageRef = z.infer<typeof ImageRef>;
export type VideoRef = z.infer<typeof VideoRef>;

/**
 * Cleans a link typed in the dashboard (audit P6.11). Returns the link to save, or null when it is
 * not one the store can open. Accepted: a store path (/c/jackets), a web address (https://, http://),
 * wa.me, tel: and mailto:. "www.x.com" and "wa.me/961…" get https://; "c/jackets" becomes /c/jackets.
 */
export function normalizeLink(input: string): string | null {
  const v = input.trim();
  if (!v || /\s/.test(v) || v.length > 400) return null;
  if (/^\/(?!\/)/.test(v)) return v;
  if (/^https?:\/\//i.test(v)) return URL.canParse(v) ? v : null;
  if (/^(www\.|wa\.me\/)/i.test(v)) {
    const full = `https://${v}`;
    return URL.canParse(full) ? full : null;
  }
  if (/^tel:\+?[\d()-]{3,30}$/i.test(v)) return v;
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(v)) return v;
  // a store path typed without its first slash (c/jackets, products/relaxed-hoodie); anything that looks
  // like another site (a dot in the first part) or has a scheme is refused
  if (/^[\w-]+(\/[\w%.~-]*)*(\?\S*)?(#\S*)?$/.test(v) && !/^[\w-]*\./.test(v.split('/')[0]!)) return `/${v}`;
  return null;
}
/** Whether a saved link leaves the store (the store opens it outside its router). */
export const isExternalLink = (url: string) => !url.startsWith('/');
export const LINK_HELP = 'Use a store path such as /c/jackets, or a full https:// address (wa.me, tel: and mailto: work too).';

/** A store path (/c/jackets) or a full web address, cleaned by normalizeLink. */
export const Url = z
  .string()
  .trim()
  .min(1)
  .max(400)
  .transform((v, ctx) => {
    const n = normalizeLink(v);
    if (n === null) ctx.addIssue({ code: 'custom', message: LINK_HELP });
    return n ?? v;
  });
const LinkRef = z.object({ label: z.string().trim().min(1).max(60), url: Url });

export const SECTION_IDS = ['sale', 'categories', 'featured', 'banners', 'week', 'spotlight', 'story', 'lookbook', 'services', 'statement'] as const;
export type SectionId = (typeof SECTION_IDS)[number];

/** Icons the services strip may use (they exist in the store's icon set, apps/store/src/ui/kit.tsx). */
export const SERVICE_ICONS = ['cash', 'user', 'swap', 'truck', 'ruler', 'clock', 'whatsapp', 'phone', 'pin', 'mail', 'gift', 'shield', 'star'] as const;

const Sections = z
  .array(z.object({ id: z.enum(SECTION_IDS), visible: z.boolean().default(true) }))
  .max(SECTION_IDS.length * 2)
  .default(() => SECTION_IDS.map((id) => ({ id, visible: true })))
  // unknown ids are refused above; duplicates are dropped and missing sections appended (shown)
  .transform((list) => {
    const seen = new Set<SectionId>();
    const out = list.filter((s) => !seen.has(s.id) && seen.add(s.id));
    for (const id of SECTION_IDS) if (!seen.has(id)) out.push({ id, visible: true });
    return out;
  });

const StoryObject = z
    .object({
      photo1: ImageRef.nullable().default(null),
      photo2: ImageRef.nullable().default(null),
      eyebrow: txt(60, 'Our story'),
      title: txt(160, 'A house that welcomes\n*every generation.*'),
      text: txt(600, 'Hajj Samer Adlouni opened the shop in Saida, and it has dressed the city’s families ever since: children, youth and men, from the eldest to the youngest. Today his sons work beside him.'),
      // a number counts up as it comes into view; {branches} is the number of branches (hidden while 0)
      figures: z
        .array(z.object({ label: z.string().trim().min(1).max(30), value: z.string().trim().min(1).max(12) }))
        .max(4)
        .default(() => [
          { label: 'Since', value: '1977' },
          { label: 'Branches', value: '{branches}' },
          { label: 'Sizes up to', value: '6XL' },
        ]),
      button: LinkRef.extend({ icon: z.enum(['play', 'arrow']).default('arrow') })
        .nullable()
        .default(() => ({ label: 'Watch the film', url: '/about#film', icon: 'play' as const })),
    });

const StatementObject = z
    .object({
      eyebrow: txt(60, 'Dressed by family'),
      // [1] and [2] mark where the two small photos sit
      sentence: txt(300, 'Dressing Saida’s families since 1977. From the eldest [1] to the youngest [2], every piece is given its due.'),
      pill1: ImageRef.nullable().default(null),
      pill2: ImageRef.nullable().default(null),
      link: LinkRef.nullable().default(() => ({ label: 'Our story', url: '/about' })),
      signature: txt(80, 'Hajj Samer Adlouni · Saida'),
    });

export const HomeObject = z.object({
  /** the banner video plays behind the slides (when one is uploaded); off shows the slides' photos */
  heroVideo: z.boolean().default(true),
  hero: z
    .object({
      video: VideoRef.nullable().default(null),
      poster: ImageRef.nullable().default(null),
      eyebrow: txt(80, 'Saida · Since 1977'),
      showSeal: z.boolean().default(true),
    })
    .default(() => ({ video: null, poster: null, eyebrow: 'Saida · Since 1977', showSeal: true })),
  /** the scrolling line above the header; the store's topBarText leads it */
  band: z
    .object({
      messages: z.array(z.string().trim().min(1).max(80)).max(8).default(() => ['Cash on delivery on every order', 'No account needed', 'Easy exchanges', 'Delivery across Lebanon']),
      saleNote: z.boolean().default(true),
    })
    .default(() => ({ messages: ['Cash on delivery on every order', 'No account needed', 'Easy exchanges', 'Delivery across Lebanon'], saleNote: true })),
  sections: Sections,
  sale: z.object({ button: txt(40, 'Shop the sale') }).default(() => ({ button: 'Shop the sale' })),
  categories: z
    .object({ eyebrow: txt(60, 'The store'), title: txt(120, 'Shop by *category*'), linkLabel: txt(30, 'Explore') })
    .default(() => ({ eyebrow: 'The store', title: 'Shop by *category*', linkLabel: 'Explore' })),
  featured: z
    .object({ eyebrow: txt(60, 'Chosen this week'), title: txt(120, 'Featured *pieces*'), limit: z.number().int().min(4).max(12).default(8) })
    .default(() => ({ eyebrow: 'Chosen this week', title: 'Featured *pieces*', limit: 8 })),
  pieceOfWeek: z
    .object({
      mode: z.enum(['auto', 'chosen']).default('auto'),
      productId: Id.nullable().default(null),
      colourId: Id.nullable().default(null),
      photo: ImageRef.nullable().default(null),
      eyebrow: txt(60, 'Piece of the week'),
      // empty: the product's own name and the first line of its description
      title: z.string().trim().max(120).default(''),
      text: z.string().trim().max(400).default(''),
    })
    .default(() => ({ mode: 'auto' as const, productId: null, colourId: null, photo: null, eyebrow: 'Piece of the week', title: '', text: '' })),
  spotlight: z
    .object({
      // null: picked automatically (the first category with a photo)
      categoryId: Id.nullable().default(null),
      productIds: z.array(Id).max(4).default([]),
      photo: ImageRef.nullable().default(null),
      eyebrow: txt(60, '{count} pieces'),
      button: txt(60, 'Shop {category}'),
    })
    .default(() => ({ categoryId: null, productIds: [], photo: null, eyebrow: '{count} pieces', button: 'Shop {category}' })),
  story: StoryObject.default(() => StoryObject.parse({})),
  lookbook: z
    .object({
      mode: z.enum(['auto', 'chosen']).default('auto'),
      photoIds: z.array(Id).max(12).default([]),
      eyebrow: txt(60, 'Lookbook'),
      title: txt(120, 'Worn *well*'),
      hint: txt(80, 'Tap a photo to shop the piece'),
    })
    .default(() => ({ mode: 'auto' as const, photoIds: [], eyebrow: 'Lookbook', title: 'Worn *well*', hint: 'Tap a photo to shop the piece' })),
  services: z
    .array(z.object({ icon: z.enum(SERVICE_ICONS), title: z.string().trim().min(1).max(40), text: z.string().trim().max(100).default('') }))
    .max(4)
    .default(() => [
      { icon: 'cash' as const, title: 'Cash on delivery', text: 'Pay when your order arrives.' },
      { icon: 'user' as const, title: 'No account needed', text: 'Order with your name and phone.' },
      { icon: 'swap' as const, title: 'Easy exchanges', text: 'Wrong size? We swap it.' },
      { icon: 'truck' as const, title: 'Delivery across Lebanon', text: 'The fee depends on your region.' },
    ]),
  statement: StatementObject.default(() => StatementObject.parse({})),
  seo: z
    .object({
      // {store} is the store's name
      title: txt(90, '{store} · Dressing Saida since 1977'),
      description: txt(200, 'Lebanese menswear since 1977. Cash on delivery, no account needed.'),
    })
    .default(() => ({ title: '{store} · Dressing Saida since 1977', description: 'Lebanese menswear since 1977. Cash on delivery, no account needed.' })),
});
export type Home = z.output<typeof HomeObject>;

/** Media slots: where each upload is kept in the home settings. */
export const MEDIA_SLOTS = {
  heroVideo: ['hero', 'video'],
  heroPoster: ['hero', 'poster'],
  weekPhoto: ['pieceOfWeek', 'photo'],
  spotPhoto: ['spotlight', 'photo'],
  story1: ['story', 'photo1'],
  story2: ['story', 'photo2'],
  pill1: ['statement', 'pill1'],
  pill2: ['statement', 'pill2'],
} as const satisfies Record<string, readonly [keyof Home, string]>;
export type MediaSlot = keyof typeof MEDIA_SLOTS;

/** Values stored before this plan: a null Piece of the week or spotlight meant "automatic". */
export function legacyHome(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const h: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  if (h.pieceOfWeek === null) delete h.pieceOfWeek;
  else if (h.pieceOfWeek && typeof h.pieceOfWeek === 'object' && !('mode' in h.pieceOfWeek)) h.pieceOfWeek = { mode: 'chosen', ...h.pieceOfWeek };
  if (h.spotlight === null) delete h.spotlight;
  return h;
}

/**
 * Reads stored home settings field by field: one damaged field falls back to its default instead
 * of resetting the whole home page.
 */
export function readHome(raw: unknown): Home {
  const h = legacyHome(raw);
  const src = h && typeof h === 'object' && !Array.isArray(h) ? (h as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  for (const [k, schema] of Object.entries(HomeObject.shape)) {
    const r = (schema as z.ZodType).safeParse(src[k]);
    out[k] = r.success ? r.data : (schema as z.ZodType).parse(undefined);
  }
  return out as Home;
}

export const HomeSchema = z.preprocess(legacyHome, HomeObject);

/** {store} is the store's name. The one home title and description: the server's tags and the browser's (audit P6.19). */
export function homeSeo(home: Pick<Home, 'seo'>, storeName: string): { title: string; description: string } {
  const fill = (t: string) => t.replace(/\{store\}/g, storeName);
  return { title: fill(home.seo.title), description: fill(home.seo.description) };
}
