# Store restyle: implementation plan

Bring the "heritage editorial" restyle from the mockup into the live store (`apps/store`).

- **Design source:** branch `design/restyle-mockup`, folder `design/restyle-mockup/` (commit `ae41da4`). Run it with `node design/restyle-mockup/tools/serve.mjs` → http://localhost:5190.
- **Target:** `apps/store` on `main` (React 19, React Router, TanStack Query, Tailwind 4, Vite, server-side rendering).
- **Change since the mockup:** every section label (`.eyebrow`: "Dressed by family", "The store", "Chosen this week"…) and its short line are **#550000**. On dark areas (hero, photo banners, dark sections, footer) labels stay light with a gold line so they remain readable.

---

## 1. What stays the same

The restyle changes how the store looks and moves, not how it works. These must not regress:

| Keep | Why |
|---|---|
| Current URLs: `/`, `/c/:slug`, `/sale`, `/products/:slug`, `/search`, `/checkout`, `/order/:token`, `/pages/:slug` | SEO and links already shared. The mockup's `#hash` routes map onto these. |
| Server prices: cart, quote, promo codes and totals all come from `/cart/quote` | The mockup computes prices in the browser. The store must not. |
| Server-side rendering (`entry-server.tsx`) and `early.js` data prefetch | First paint speed. Every new component must render on the server without `window`. |
| Security policy: no inline `<script>`; inline `style` is allowed; media from the same origin | The mockup's intro script and `style="--d:…"` patterns must fit this. |
| Bundle budget (`scripts/check-bundle.mjs`): first load ≤ 130 KB gzip, other chunks ≤ 80 KB | The build fails otherwise. |
| Accessibility: WCAG AA contrast, keyboard use, focus trap in drawers, `prefers-reduced-motion` | The mockup already follows these. Keep them when porting. |

## 2. Mockup vs current store (gap list)

| Area | Mockup | Store today | Work |
|---|---|---|---|
| Tokens and type | Cream page, Playfair (incl. italic) + Jost 300–600, display sizes d1–d4, eyebrow, seal | Same palette, fewer weights, no italic | Port tokens; add font weights; new `.eyebrow` (#550000) |
| Announcement | Scrolling band of notes | Static top bar | New marquee (pauses on hover, hidden from screen readers, label holds full text) |
| Header | Centred "Adlouni / Saida · 1977" lockup, hides on scroll down, mega menu with photo preview and blurb | Logo, mega menu with category photos, search dropdown | Restyle; mega preview needs category blurb (**data**) |
| Search | Full-width overlay with category chips and featured rows | Inline search box with suggestions | Rebuild as overlay using existing `/search` |
| Menu and cart drawers | Restyled drawers, promo code field, totals | Drawers exist | Restyle only |
| Footer | Dark footer that is uncovered at the end ("curtain"), seal, giant wordmark | Simple footer | Rebuild |
| Product card | White tile, second photo on hover, quick-add sizes, colour dots (only on products with 2 or more colours: audit decision D9; the mockup follows), category line | Photo, title, price, badge | Restyle; hover photo, colour dots and quick add need **more card data** |
| Category page | Large header with lifestyle photo and blurb, category rail, filter drawer, chips, 2/3/4 per row, "Load more" with progress | Filters and infinite list | Restyle; blurb and "In stock only" filter need **data** |
| Product page | Thumbnails, colour-linked gallery, zoom, buy box, size guide drawer, accordions, sticky phone bar, "On the body" lifestyle photos, related | Most exist | Restyle; "On the body" needs **photo kind** |
| Home | Video hero with slides as headlines, statement, category rail, featured, 2 banners, Piece of the week, jackets spotlight, heritage block, lookbook marquee, service strip | Photo carousel, sale strip, categories, banners, featured, promises | Mostly new layout; several sections need **settings** |
| About | Dedicated page: hero, 1-minute film, 3 chapters, values, 3 branches | `/pages/about-us` (markdown) | New `/about` page; branch details from the client |
| Info pages | Side nav, FAQ accordion | Markdown page | Restyle; FAQ accordion from markdown headings |
| Checkout and order | Numbered sections, step line, order progress line | Same fields (address in parts exists) | Restyle only |
| 404 | "Not on the rail" page with search and chips | Simple 404 | Restyle |
| Motion | Lines rise, photo unmask, word-by-word "ink in", sticky hero sheet, footer curtain, parallax, count-up, intro lockup, view transition from card to product | Small CSS fades; GSAP and Motion installed | One small motion layer (section 4) |

**Mockup-only parts that are not built:** the "Mockup guide" panel, "Preview a sale" switch, sample cart and order, `mock-note` texts, example delivery regions, example sale prices, and the style guide page. The style guide can stay as a design reference in the mockup folder.

## 3. Data and dashboard changes (parallel workstream)

The visual work can start with today's data. These additions unlock the remaining parts. Each one is a migration plus API plus dashboard change.

| # | Change | Migration | API | Dashboard (`apps/admin`) | Unlocks |
|---|---|---|---|---|---|
| D1 | Category blurb | `categories.blurb VARCHAR(200) NULL` | Add to `/store/config` and `/store/home` categories | Text field on the category form | Mega menu, category header |
| D2 | Photo kind: product shot or lifestyle (worn) | `photos.kind ENUM('product','lifestyle') NOT NULL DEFAULT 'product'` | Add `kind` to product photos; add `hoverImage` to cards | Toggle per photo | Card hover photo, "On the body", lookbook, piece of the week |
| D3 | Richer product card | none | Card adds `colours: {name, hex}[]` (first 6). For quick add, also first colour's sizes with `inStock` | none | Colour dots, quick add |
| D4 | "In stock only" filter | none | `/products?inStock=1` (also in `early.js` and `listQuery`; `store.test.ts` checks they match) | none | Filter drawer switch |
| D5 | Home settings | `settings` keys (no schema change) | Add to `/store/home`: `pieceOfWeek {productId, colourId}`, `spotlight {categoryId, productIds[4]}`, `heroVideo {mp4, poster}` | New "Home page" panels | Piece of the week, spotlight, video hero |
| D6 | Lookbook | none | `/store/home` returns up to 10 lifestyle photos linked to their product (from D2) | none, automatic | Lookbook marquee |
| D7 | Branches | `settings` key `branches` (name, address, hours, map link) | In `/store/config` | "Branches" panel | About page, footer, contact |
| D8 | FAQ format | none | none | Help text: "Write each question as a `###` heading" | FAQ accordion |

**Videos:** `hero.mp4` (3.9 MB) and `about.mp4` (6 MB) ship as static files in `apps/store/public/video/` for the first release, each with a poster image. Re-encode them to about 1.5 MB (720p H.264, plus WebM). Uploading video from the dashboard is out of scope; images only, as today.

## 4. How to port the styles and motion

- **Styles:** move the mockup's tokens into `src/styles.css` `@theme`. Port its component classes (`base.css`, `shell.css`, `pages.css`, about 900 lines) into `src/styles/*.css` under `@layer components`, keeping the class names (`.pc`, `.bb`, `.sec-h`, `.eyebrow`…). This matches the mockup pixel for pixel and is faster than rewriting into utility classes. Keep Tailwind utilities for layout glue. Delete old store styles once each screen is ported.
- **Motion:** add one small module (`src/motion/`) of about 3 KB.
  - `useReveal()`: one shared IntersectionObserver that adds `.in` to `[data-rv]` (lines rise, photo unmask, fade).
  - `<Lines>`: renders the heading line spans on the server, so nothing jumps on load.
  - `useInkIn()`, `useParallax()` and `useCountUp()`: one scroll listener using `requestAnimationFrame`.
  - Everything is off under `prefers-reduced-motion`.
- **Do not load GSAP or Motion on the first page.** Remove GSAP from the carousel. Use the View Transitions API for card to product page photo motion where supported; skip it elsewhere.
- **Intro lockup:** in `index.html` as static markup, hidden by default. The existing external `early.js` adds a class to play it once per visit (sessionStorage). No inline script is needed.
- **Hero:** the first slide is the brand slide ("Dressed by family"). Slides from the dashboard follow, as headlines over one video. If no video is set, the slide photos crossfade instead. Keep the countdown feature on promotion slides. The poster image is the page's main image for speed scores. Pause the video when it is covered or off screen.

## 5. Phases

Each phase ships on its own and keeps the store working. Work on a branch `feature/store-restyle` from `main`. Merge `design/restyle-mockup` into it so the reference travels with the code.

| Phase | Scope | Depends on | Rough size |
|---|---|---|---|
| 0. Groundwork | Tokens, fonts (Jost 300, Playfair italic), styles folder, motion module, `Seal`, `Lockup`, `Icon` set (24 grid, 1.5 stroke), `Eyebrow`, `SectionHead`, buttons (`btn`, `btn-out`, `btn-light`, `round`, `lnk`). Playwright screenshot baseline of the current store. | none | 2 days |
| 1. Shell | Marquee band, header and hide-on-scroll, mega menu, search overlay, menu drawer, cart drawer, footer curtain | 0 (D1 for blurbs) | 3 days |
| 2. Cards and lists | Product card, grid, category and sale pages, category rail, filter drawer, chips, 2/3/4 per row, load more | 1 (D2–D4 for full card) | 3 days |
| 3. Product page | Gallery and thumbnails, zoom layer, buy box, size guide drawer (real `sizeGuide`), accordions, sticky phone bar, "On the body", related | 2 (D2) | 3 days |
| 4. Home | Video hero, statement, category rail, featured, duo banners (existing `banners`), piece of the week, spotlight, heritage, lookbook, services | 1–3 (D5, D6) | 4 days |
| 5. Content pages | New `/about` (with `/pages/about-us` redirecting to it), info pages with side nav and FAQ accordion, 404, search results | 1 (D7, D8) | 2 days |
| 6. Checkout and order | Numbered sections, step line, order progress line from `history` | 1 | 2 days |
| 7. Hardening | Accessibility pass, reduced motion, SSR hydration check, bundle budget, Lighthouse on a mid-range phone, e2e tests updated, cross-browser (iOS Safari autoplay, Android Chrome) | all | 3 days |
| Data workstream | D1–D8: migrations, API, dashboard panels, API contract and tests | none, in parallel | 4–5 days |

**Rough total:** 4–5 weeks for one developer, or about 3 weeks with the data workstream done in parallel. These are estimates to refine after Phase 0.

## 6. Testing and acceptance

- **Visual:** for each screen, compare the store against the mockup at 390 px, 768 px and 1440 px. Keep Playwright screenshots in `apps/store/shots/`.
- **Functional:** existing unit and e2e suites pass (`npm test`, `npm run e2e`). Update selectors where markup changed. Add e2e coverage for the search overlay, quick add, filter drawer, size guide drawer and FAQ accordion.
- **Speed:** `npm run build` passes the bundle budget. On a mid-range phone, home LCP is under 2.5 s, CLS under 0.1, and the hero video never blocks first paint.
- **Accessibility:** keyboard-only run through every screen. Drawers trap and return focus. Marquees have a readable label. Contrast is checked, including #550000 labels on cream and white (about 13:1 and 15:1, passes).
- **Content:** no placeholder text ("[Street or landmark]", "[cm]", "[Write your … here]") on any live page. Sections with missing data hide themselves.

## 7. Decisions needed before or during the build

1. **Label colour vs brand guide.** `docs/brand-identity.html` says "no red". The #550000 labels change that rule. Confirm, then update the brand guide and the style guide palette.
2. **Quick add on product cards.** It needs larger card data (D3). Keep it, or show colour dots only?
3. **Hero.** One brand video with the dashboard slides as headlines (mockup), or keep a photo per slide?
4. **Intro lockup.** The once-per-visit opening animation adds about 1.5 s before the first headline. Keep it?
5. **Piece of the week and spotlight.** Chosen in the dashboard (D5), or picked automatically (for example, the newest featured piece and the category with the most stock)?
6. **Branches.** The client must supply the addresses and hours for the 3 branches, or the About page hides that section.
7. **Videos.** Final film files and English subtitles for the About film (the mockup says "In Arabic, with English subtitles"; captions need a `.vtt` file).

## 8. Risks

| Risk | Mitigation |
|---|---|
| Bundle budget exceeded by the new CSS and motion | Motion stays tiny and dependency-free. CSS is split per route where possible. Check the budget at the end of each phase. |
| Video hero hurts speed on mobile data | Poster first; video loads after first paint; no video on `Save-Data`. Re-encoded files. |
| Sticky hero and footer curtain stutter on low-end phones | Only `transform` and `opacity` animate. The effects switch off under reduced motion and on small screens if needed. |
| Server and browser render differently (hydration errors) from scroll and animation state | Motion only adds classes after mount. The server always renders the final, visible state. |
| Missing content (blurbs, lifestyle photos, branches) leaves holes | Every section has a fallback or hides itself. Phase 7 checks for placeholders. |

---

## 9. Implementation status (14 Dec 2026)

Everything in sections 3–6 is built. Decisions taken where section 7 asked:

| # | Decision taken |
|---|---|
| 1 | Section labels are #550000; the brand guide now lists "Label Wine" for labels only. |
| 2 | Quick add is on product cards (sizes of the colour the card shows). |
| 3 | The family film plays behind the dashboard slides as headlines. Dashboard switch: Home page → Home page sections → "Family film behind the slides"; off shows the slides' own photos. |
| 4 | The opening lockup plays once per visit, on the home page, on screens 861 px and wider only (on phones it held back the first content). |
| 5 | Piece of the week and the spotlight are chosen in the dashboard, with an automatic pick when left empty. |
| 6 | Branches are entered in Settings → Branches (owner). Until then the About page hides "Visit us". |
| 7 | The film's subtitles are burned into the video, so no `.vtt` file is needed. The videos ship as supplied (hero 3.9 MB, about 6 MB); re-encoding was not done (no ffmpeg on the build machine). The film loads only after the page has loaded, never on Save-Data or 2G/3G. |

Changes from the plan:

- **Tailwind removed from the store.** The restyle uses no utility classes; dropping Tailwind's reset kept the first load inside the 130 KB budget (now 128.8 KB gzip).
- **Route styles.** Rules for pages the server never draws (checkout, order, help pages, 404) and for drawers (filters, size guide, zoom) live in `apps/store/src/styles/routes/` and load with their page.
- **Fixes to the mockup:** the seal read "DRESSED BADLOUNI" (text longer than the circle); it now reads "DRESSED BY ADLOUNI · SAIDA · SINCE 1977" stretched to fit (also fixed in the mockup). The home banner's tabs hung 36 px below the fold; the banner is now the screen height minus the announcement band. Faded words in the "ink in" sentence start at 50% (was 20%) to meet contrast for large text.
- **Phone add-to-cart bar** shows whenever the main button is off screen (the mockup showed it only after scrolling past), so the button is always in reach.
- **About us** moved from `/pages/about-us` (301 redirect) to `/about`, drawn by the server.

New for developers:

- `npm run db:seed:showcase` (after `db:seed:catalog -- --publish`) loads the client's model photos as lifestyle photos, category photos and blurbs, and the live slides and banners (`apps/api/seed/catalog/showcase.json`).
- Migration `0011_restyle_blurbs_photo_kind.sql`: `categories.blurb`, `photos.kind`.
- Admin endpoint `GET/PATCH /api/v1/admin/home-sections` (content area): film switch, Piece of the week, spotlight.
- Store API additions: card `hoverImage`, `colours`, `colourCount`, `quick`; `/products?inStock=1`; home `heroVideo`, `pieceOfWeek`, `spotlight`, `lookbook`; config `branches` and category `blurb`.

Tests: API suite (216 tests, including `test/restyle.test.ts`), store unit tests, store browser suite on desktop, phone, tablet and iPhone Safari, server-drawing check (now including `/about`), Lighthouse phone speed (home LCP 0.7 s), bundle budgets. Known failures not caused by the restyle: the dashboard tests "products: create…" (expects a colour message removed on 27 Nov), the dashboard phone reference screenshot of New product, and the journey "staff hide a product" (the product page lost its Visibility card on 27 Nov).
