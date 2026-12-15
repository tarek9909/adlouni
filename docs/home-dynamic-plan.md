# Home page from the dashboard: implementation plan

Status: implemented on branch `design/restyle-mockup`, with the defaults for all four questions in §10 (seal text fixed with a show/hide switch, automatic pick by sales, About page and footer not included, 40 MB video limit). See §11.

## 1. Goal

Every piece of text, photo and video on the store's home page comes from the dashboard. The code keeps only the layout and the animation. Nothing the owner sees on the home page needs a developer to change.

Two specific asks:

1. **Piece of the week has two modes.** The owner chooses between *Automatic* (the system picks) and *Chosen* (the owner picks a product).
2. **Every remaining fixed section becomes editable**, including the banner video and every photo.

## 2. What is fixed today

Audited in `apps/store/src/features/home/HomePage.tsx`, `Hero.tsx`, `app/Header.tsx` and `apps/api/src/modules/store.ts`.

| # | Section | Already editable | Fixed in code today |
|---|---|---|---|
| 0 | Top band (scrolling line) | First message (`topBarText`) | "Cash on delivery on every order", "No account needed", "Easy exchanges", "Delivery across Lebanon" |
| 1 | Top banner | Slides 02–05 (Content → Home slides); video on/off | The video and its loading image (`/video/hero.mp4`, `/video/hero-poster.jpg`); slide 01 "Dressed by family" with its text and its second button "Our story"; the eyebrow "Saida · Since 1977"; the seal |
| 2 | Sale strip | Built from running promotions | "Shop the sale" text; can't be hidden |
| 3 | Shop by category | Categories, photos | "The store" / "Shop by category", "Explore" |
| 4 | Featured pieces | Products (featured flag) | "Chosen this week" / "Featured pieces" |
| 5 | Two banners | Everything | Nothing |
| 6 | Piece of the week | Product and colour, or automatic | "Piece of the week" label. No mode switch: automatic is implied by "nothing chosen". The photo can only come from the product. |
| 7 | Spotlight | Category, 4 products, category photo and short line | "N pieces", "Shop …" button. The photo is shared with the category tile. |
| 8 | Our story (Heritage) | Branch count | Both photos (`/brand/family.jpg`, `/brand/shopfront.jpg`) and their descriptions, "Our story", "A house that welcomes every generation.", the paragraph, the three figures (Since 1977, Branches, Sizes up to 6XL), "Watch the film" button and link |
| 9 | Lookbook | Through "worn by a model" photos | Which photos and their order are automatic; "Lookbook", "Worn well", "Tap a photo to shop the piece" |
| 10 | Services strip | Nothing | All four icons, titles and lines |
| 11 | Dressed by family (now last) | Nothing | The sentence, both small photos (`/brand/founder.jpg`, `/brand/youngest.jpg`), "Our story" link, "Hajj Samer Adlouni · Saida" |
| — | Section order and visibility | Nothing | Order is fixed in code; sections can't be hidden |
| — | Browser tab title and search description | Store name only | "Dressing Saida since 1977", "Lebanese menswear since 1977. Cash on delivery, no account needed." |

## 3. Decisions in this plan

| ID | Decision |
|---|---|
| H1 | **One "Home page" screen in the dashboard** (Content → Home page). It lists the sections in page order. Each one can be dragged to reorder, has an eye switch to show or hide it, and opens its own editor. It replaces the current "Home page sections" card. Home slides keep their own list, with a link to it from the banner editor. |
| H2 | **Text is stored in settings**, extending the existing `home` setting, with one object per section. No new table is needed for text. |
| H3 | **Photos and videos are uploaded into the home settings by slot.** Each photo goes through the existing photo pipeline (3 WebP sizes, same storage as product photos, local disk or S3). Videos are stored as uploaded. Replacing a file deletes the old one once the new one is saved. |
| H4 | **Italic word in titles.** A title can mark its italic words with `*stars*`, e.g. `Worn *well*`. Without stars, the last word is italic, as the store does today (`lastItalic`). The dashboard shows a live preview line. |
| H5 | **The defaults are the current wording.** Each text field's default in the settings schema is today's copy, so the store looks the same the day this ships. The photos and videos currently in `public/brand` and `public/video` are uploaded once by a script (§7), then the store stops referencing those files. |
| H6 | **Empty is handled per field.** An empty optional text is not shown, and an empty photo hides that photo's frame. A section whose content is incomplete (e.g. no products) hides itself, as today. A hidden section never leaves a gap. |
| H7 | **Videos are not converted.** ffmpeg isn't available, so the owner uploads a ready MP4 (H.264) plus a still image. Limits: MP4 or WebM only, checked by the file's signature and not just its name; at most 40 MB; the dashboard recommends under 8 MB and shows the file size. |
| H8 | **Production video playback works through the security policy.** Today `media-src` falls back to `'self'`, which would block videos served from the S3 bucket. Add `mediaSrc: ["'self'", <media origin>]` in `apps/api/src/app.ts`. |

## 4. Piece of the week: two modes

The setting changes from `pieceOfWeek: {productId, colourId} | null` to:

```ts
pieceOfWeek: {
  mode: 'auto' | 'chosen',          // default 'auto'
  productId: number | null,         // used when mode = 'chosen'
  colourId: number | null,
  photo: ImageRef | null,           // optional own photo (else the product's photos)
  eyebrow: string,                  // default "Piece of the week"
  title: string | null,             // null = the product's name
  text: string | null,              // null = first line of the product's description
}
```

The existing stored value is converted on read: `null` → `mode: 'auto'`; an object → `mode: 'chosen'`.

**Automatic rule.** The pick is recalculated each week, starting Monday in the store's time zone, so it stays the same all week and doesn't flicker between visits.

1. Candidates: published, in stock in at least two sizes, with a "worn by a model" photo.
2. Score: units sold in the last 28 days, with featured products ahead on a tie.
3. Pick: the top candidate. Last week's pick is skipped so the piece changes every week.
4. Fallbacks: if there are no candidates, use any published, in-stock featured product; then the newest published, in-stock product. The section hides only if the store has nothing in stock.
5. The colour shown first is the colour of the worn photo.

The pick is cached under the week number and stored in `settings.home.pieceOfWeek.lastAuto` so the "skip last week's pick" step works.

**Chosen.** The owner's product is shown. If it becomes unpublished or sells out:
- the store switches to the automatic pick for that time, so it never shows a sold-out piece;
- the dashboard shows a red note: "Your piece is sold out, the automatic pick is showing instead."

**Dashboard.** A two-option switch, **Automatic** or **I choose**. In both modes the editor shows a preview: "This week: Prada Woolen Sweatshirt, Blue."
- *Automatic* shows the rule in one sentence.
- *I choose* shows the product picker, the colour shown first, and an optional own photo.
- In both modes the eyebrow, title and text can be overridden, with "leave empty to use the product's own".

## 5. Section by section

`ImageRef` = `{ key: string; alt: string }`, uploaded through the photo pipeline. `VideoRef` = `{ key: string; type: 'video/mp4' | 'video/webm'; bytes: number }`.

| Section | Fields added to `settings.home` | Dashboard editor |
|---|---|---|
| **Top band** | Move to `band: { messages: string[] (≤ 8, each ≤ 80 chars), saleNote: boolean }`, migrating `topBarText` into the first message. | List with add, remove and reorder. Switch: "Add 'Sale & deals on now' while a sale runs". |
| **Banner** | `hero: { video: VideoRef \| null, poster: ImageRef \| null, eyebrow, showSeal: boolean }`. The "on/off" switch becomes "a video is uploaded and switched on". | Video upload with preview, size shown, still image upload (required with a video), on/off switch, eyebrow text, seal switch. Link to Home slides. |
| **Slide 01** | Becomes an ordinary Home slide (seeded). Migration `0012` adds `second_button_text` and `second_button_url` to `home_slides`, so any slide can have the "Our story" style second button. | The two new fields in the slide editor. |
| **Sale strip** | `sale: { button: string }` | Button text. Visibility via the section eye. |
| **Shop by category** | `categories: { eyebrow, title, linkLabel }` | Texts. |
| **Featured** | `featured: { eyebrow, title, limit (4–12) }` | Texts, number shown. Products stay on the "Featured" flag. |
| **Banners** | unchanged | Link to Home slides, banner tab. |
| **Piece of the week** | §4 | §4 |
| **Spotlight** | Add `photo: ImageRef \| null, eyebrow (default "{count} pieces"), button (default "Shop {category}")` | Own photo (else the category photo), texts. `{count}` and `{category}` are filled in, and the editor lists them. |
| **Our story** | `story: { photos: [ImageRef, ImageRef?], eyebrow, title, text, figures: {label, value, countUp: boolean}[] ≤ 3, figureBranches: boolean, button: {label, url, icon: 'play' \| 'arrow'} \| null }` | Two photo slots with description fields, texts, figures list, "show the number of branches" switch, button. |
| **Lookbook** | `lookbook: { mode: 'auto' \| 'chosen', photoIds: number[] (≤ 12), eyebrow, title, hint, min: 4 }` | Automatic or I choose. *I choose* opens a grid of all "worn" photos; you tick photos and drag them into order. Texts. |
| **Services strip** | `services: { icon, title, text }[]` (≤ 4; icon from a fixed list: cash, user, swap, truck, gift, ruler, clock, whatsapp, shield, star) | List editor with an icon picker. |
| **Dressed by family** | `statement: { eyebrow, sentence, pills: [ImageRef?, ImageRef?], link: {label, url} \| null, signature }`. The sentence marks where the small photos go with `[1]` and `[2]`. | Sentence with a live preview of where the photos land, two photo slots, link, signature. |
| **Order and visibility** | `sections: { id, visible }[]` over the ids above. Unknown ids are dropped and missing ones are appended, so adding a section later is safe. The banner always stays first. | Drag handles and eye switches on the section list. |
| **Search and tab** | `seo: { title, description }` | Two fields with a Google-style preview. |

The seal text "DRESSED BY ADLOUNI · SAIDA · SINCE 1977" stays a brand mark in code. See question Q1.

## 6. Work by layer

### API (`apps/api`)
1. **Schema.** `lib/settings.ts`: extend `home` as in §4–5, with defaults equal to today's copy. Add a read-time conversion for the old `pieceOfWeek` and `topBarText`.
2. **Migration.** `db/migrations/0012_home_dynamic.sql`: add the two `home_slides` second-button columns, then regenerate `schema.ts`.
3. **Content endpoints.** `modules/content.ts`:
   - `GET/PATCH /home-sections` accept the new shape (still using `patchOf`, so unsent fields are kept).
   - `PUT /home-sections/media/:slot` takes a multipart upload; `DELETE` the same route. Slots: `heroVideo`, `heroPoster`, `weekPhoto`, `spotPhoto`, `story1`, `story2`, `pill1`, `pill2`.
   - Photos are checked like product photos. Videos: MP4/WebM signature check, 40 MB cap (its own multer instance).
   - The old file is removed only after the settings row is saved.
4. **Home endpoint.** `modules/store.ts` `/home`:
   - returns the section order, the texts and the media URLs;
   - adds the automatic Piece of the week rule (§4) and the chosen-lookbook query;
   - hidden sections are not queried at all.
5. **Preload.** `modules/seo.ts`: the preload uses the uploaded still image, not `/video/hero-poster.jpg`. The home title and description come from `seo`.
6. **Security policy.** `app.ts`: add `mediaSrc` (H8).
7. **Permissions.** Content *edit* to change, *view* to read, as now. Each save is written to the activity log like other settings.

### Store (`apps/store`)
1. **Layout.** `HomePage.tsx` renders `h.sections` in order through a map of id → component. Each component reads its texts from the response, with no copy left in the file. The `SERVICES` constant, `InkIn` pills and the Heritage image paths go.
2. **Banner.** `Hero.tsx`:
   - The video and still image come from the response.
   - The fixed "brand" slide is removed; slide 01 is the first Home slide.
   - The eyebrow comes from settings, and the seal shows if switched on.
   - The rules for when the video starts (after load, not on slow connections or data-saver, not with reduced motion) stay.
3. **Top band.** `Header.tsx` `Band` reads `band.messages`.
4. **Titles.** `ui/kit.tsx` gets a small `richTitle()` that handles `*stars*` and falls back to `lastItalic`.
5. **Types.** `data/types.ts` updated.
6. **Remove old files.** Delete `public/brand/{family,shopfront,founder,youngest}.jpg` and `public/video/hero*` once the script (§7) has run. `about*` stays: it belongs to the About page, see Q3.

### Dashboard (`apps/admin`)
1. **New page.** `features/content/HomePage editor`: section list (drag, eye switch), a side panel per section, a save bar per panel, and "Reset to default wording" per field.
2. **Reusable parts:**
   - `MediaSlot`: upload, preview, replace, remove, description field; for videos it shows size and length, with a warning over 8 MB.
   - `TitleField`: text with an italic preview.
   - `ListEditor`: band messages, services, figures.
   - `IconPicker`.
3. **Pickers.** Piece of the week mode switch and preview (§4). Lookbook photo picker grid.
4. **Home slides.** The slide form gets the second-button fields.
5. **Cleanup.** `HomeSections.tsx` is folded into the new page, and the old card removed from `HomePage.tsx`.
6. **User guide.** `docs/user-guide/guide.html`: new "Home page" chapter.

## 7. Moving today's content into the dashboard

A one-time script, `npm run db:seed:home-media`:
- uploads the current hero video and still image, the four brand photos and their descriptions into storage;
- writes the result into `settings.home`;
- creates the "Dressed by family" Home slide.

It is safe to run twice: it skips any slot that already has a file. It runs on the dev database now, and once on production at deploy. Before it has run, those slots are empty and the sections fall back as in H6 (no broken images).

## 8. Testing

| Layer | What is checked |
|---|---|
| API (vitest) | Schema defaults equal today's copy. Old `pieceOfWeek` and `topBarText` convert correctly. PATCH keeps unsent fields. Each media slot: accepted types, rejected types, wrong signature, size cap, old file removed, permissions (owner, editor, viewer). Automatic Piece of the week: weekly stable, skips last week's pick, all three fallbacks, sold-out chosen piece falls back. Lookbook chosen order. Hidden sections absent from `/home`. Section order applied. Preload uses the uploaded still image. Security policy has `media-src`. |
| Store (Playwright, desktop, phone, tablet, iPhone) | Home renders the same as before with default settings (screenshot compare). A hidden section disappears with no gap. Reordered sections render in the new order. Changed texts appear. Banner with an uploaded video, without a video, and on a slow connection. Accessibility scan. No sideways scroll. |
| Dashboard (Playwright) | Each section editor end to end: change, save, see it on the store. Upload video and photo; replace; remove. Drag-reorder sections. Viewer sees everything read-only. |
| SSR check, Lighthouse, bundle budget | Home still drawn on the server with no mismatch. Home LCP stays under 2.5 s on phone with an uploaded still image. Store first load stays ≤ 130 KB (copy moves to data, so it should shrink). |
| Manual | Owner flow on desktop and phone: replace the video, switch Piece of the week between modes, choose lookbook photos, hide and reorder sections, edit the band. |

## 9. Order of work

1. API schema, migration, conversions and tests.
2. Media upload endpoints, security policy and tests.
3. Piece of the week automatic rule and tests.
4. `/home` response and store rendering from data (with defaults matching today, the screenshots must not change).
5. Dashboard Home page editor, one section at a time.
6. Seed script, removal of the static files, user guide.
7. Full test pass (§8), manual pass, plan status update.

## 10. Questions for the owner

| ID | Question | Default if not answered |
|---|---|---|
| Q1 | Should the round seal's text be editable too? It is drawn to fit one exact length, so long text would need a smaller font. | Keep it fixed as the brand mark; only a show/hide switch. |
| Q2 | Automatic Piece of the week: rank by **sales in the last 28 days** (plan) or by **newest featured piece**? | Sales, with featured as tie-break. |
| Q3 | Should the About page (film, story, photos) and the footer get the same treatment? | Not in this plan; a follow-up. |
| Q4 | Video size cap: 40 MB upload limit, recommended under 8 MB. Is that acceptable for your hosting? | Yes. |

## 11. What was built

- **API**: `apps/api/src/lib/home-settings.ts` (schema, defaults, conversion of older saves, field-by-field reading), `apps/api/src/services/home.ts` (weekly automatic Piece of the week, lookbook), `/home-sections` GET/PATCH, `/home-sections/media/:slot` PUT/DELETE, `/home-sections/lookbook-photos`, `/store/home` and `/store/config` (band), the home page's head and banner preload (`seo.ts`), `media-src` in the security policy, migration `0012_home_dynamic.sql`, and `npm run db:seed:home-media`.
- **Store**: `HomePage.tsx` renders the sections in the dashboard's order from data only; `Hero.tsx` reads the video, still image, small line and seal setting; the top band reads its messages; `titleLines()` reads `*stars*` and new lines.
- **Dashboard**: `features/content/HomeEditor.tsx` (section list with drag, eye and pencil; one editor per section; photo and video slots); slides have a second button.
- **Fixed on the way**: the product edit page had lost its Visibility card (Published / Draft / Hidden and the Featured switch), so the Featured section could not be chosen; the New product page ran off the side of a phone.
- **Moved**: the home page's photos and video now live in the photo storage; `apps/store/public/brand/{founder,youngest}.jpg` and `public/video/hero*` were removed (their copies are in `apps/api/seed/home/`). `family.jpg` and `shopfront.jpg` stay for the About page.
- **Tests**: `apps/api/test/home-dynamic.test.ts`, `apps/admin/e2e/home-editor.spec.ts`, `apps/store/e2e/home-dynamic.spec.ts`, `apps/store/src/ui/title.test.tsx`; the API response contract was re-recorded.

## 12. Audit follow-up (phase 6)

- **Caching.** A drawn store page (`services/store-ssr.ts`) is kept until the next promotion starts or ends (`ttlUntil(nextChangeAt)`, the same rule as `store:home`), at most 60 seconds, and dropped at once by any catalogue, promotion, content or settings edit. The cache is per server process: with several processes each keeps its own copy, which is why it also has the 60-second ceiling. Pages are sent with `Cache-Control: public, max-age=0, must-revalidate` and a weak `ETag`, so a browser asks again every time and gets a 304 while nothing changed.
- **One home title and description.** The `seo` setting is the only source: `homeSeo()` fills `{store}` and is used for the server's `<title>`/description (`modules/seo.ts`) and for `seo` in `/store/home` (the browser sets the same). `DEFAULT_STORE_NAME` (`lib/settings.ts`) is the only copy of the fallback name; the store reads the name from `/store/config`.
- **Spotlight.** `resolveSpotlight()` (`services/home.ts`) decides what shows: the owner's category if it is visible and has four pieces to show, else the first category (with a photo first) that has four pieces in stock. Sub-categories count. Chosen pieces must sit in the category; the rest are filled with in-stock pieces. Fewer than four: the section is hidden.
- **Home pickers for content editors.** `GET /home-sections/categories-brief`, `/home-sections/products-search` and `/home-sections/promotions-brief` are open to anyone with content access.
- **Saving.** Home saves read, merge and write under a row lock (`lockHome`). `PATCH /settings` refuses `home` and `homeAuto`.
- **Slides.** Links are cleaned by `normalizeLink`. `home_slides.keep_after_sale` (migration 0016): a slide linked to a promotion hides itself when the promotion ends, unless this is set. The countdown is sent only while the promotion runs (`countdown_to`); before it starts the slide carries `countdown_from`.
- **Deleted references.** A deleted colour, category or worn photo that the home settings still name is read as none (nothing is cleared in the database; the reader ignores it).
