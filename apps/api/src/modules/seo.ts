/**
 * SEO and link previews for the React single-page store (TRD section 16).
 * WhatsApp/Instagram/Facebook previews do not run JavaScript, so each store URL is
 * served by this handler with its title, description, canonical URL, Open Graph tags
 * and Product JSON-LD written into the HTML <head>.
 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { Router, type Request } from 'express';
import { isPromotionRunning, priceLine } from '@adlouni/pricing';
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import { cache, TAGS } from '../lib/cache.ts';
import { homeSeo } from '../lib/home-settings.ts';
import { imageUrls } from '../lib/images.ts';
import { getSettings } from '../lib/settings.ts';
import { loadPromotions } from '../services/promotions-data.ts';
import { currentSlugFor } from '../services/slugs.ts';
import { firstView, resetFirstView } from '../services/store-ssr.ts';

const FALLBACK_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><!--app-head--></head><body><div id="root"></div></body></html>`;

const mtimeOf = (file: string) => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

// re-read when the store is rebuilt (a stat per page costs microseconds)
let template: { html: string; mtime: number } | null = null;
function storeHtml(): string {
  const file = config.STORE_INDEX_HTML;
  const mtime = file ? mtimeOf(file) : 0;
  if (template && template.mtime === mtime) return template.html;
  let html = FALLBACK_HTML;
  try {
    if (file) html = readFileSync(file, 'utf8');
  } catch {
    /* fallback page */
  }
  if (!html.includes('<!--app-head-->')) html = html.replace('</head>', '<!--app-head--></head>');
  if (file) html = inlineStyles(html, dirname(file));
  template = { html, mtime };
  return html;
}

/**
 * The store's stylesheet written into the page: a phone can paint as soon as the page arrives,
 * instead of waiting one more round trip for the CSS file (the stylesheet is about 9 KB compressed).
 */
function inlineStyles(html: string, dir: string): string {
  return html.replace(/<link rel="stylesheet"[^>]*href="\/(assets\/[\w.-]+\.css)"[^>]*>/g, (tag, rel: string) => {
    try {
      return `<style>${readFileSync(join(dir, rel), 'utf8')}</style>`;
    } catch {
      return tag;
    }
  });
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const abs = (url: string) => (/^https?:/.test(url) ? url : `${config.PUBLIC_STORE_URL.replace(/\/$/, '')}${url.startsWith('/') ? '' : '/'}${url}`);

interface Meta {
  title: string;
  description: string;
  path: string;
  image?: string;
  type?: string;
  jsonLd?: unknown;
  status?: number;
}

function head(m: Meta): string {
  const url = `${config.PUBLIC_STORE_URL.replace(/\/$/, '')}${m.path}`;
  const tags = [
    `<title>${esc(m.title)}</title>`,
    `<meta name="description" content="${esc(m.description)}">`,
    `<link rel="canonical" href="${esc(url)}">`,
    `<meta property="og:type" content="${m.type ?? 'website'}">`,
    `<meta property="og:title" content="${esc(m.title)}">`,
    `<meta property="og:description" content="${esc(m.description)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta name="twitter:card" content="${m.image ? 'summary_large_image' : 'summary'}">`,
  ];
  if (m.image) tags.push(`<meta property="og:image" content="${esc(abs(m.image))}">`, `<meta name="twitter:image" content="${esc(abs(m.image))}">`);
  if (m.jsonLd) tags.push(`<script type="application/ld+json">${JSON.stringify(m.jsonLd).replace(/</g, '\\u003c')}</script>`);
  return tags.join('\n');
}

async function metaFor(req: Request): Promise<Meta> {
  const s = await getSettings();
  const store = s.store.name;
  const path = req.path;
  const product = /^\/products\/([^/]+)$/.exec(path);
  if (product) {
    const p = await db
      .selectFrom('products as p')
      .innerJoin('categories as c', 'c.id', 'p.category_id')
      .select(['p.id', 'p.title', 'p.slug', 'p.description', 'p.price_cents', 'p.category_id', 'c.name as category'])
      .where('p.slug', '=', decodeURIComponent(product[1]!))
      .where('p.status', '=', 'published')
      .executeTakeFirst();
    if (!p) return { title: `Not found · ${store}`, description: 'This page does not exist.', path, status: 404 };
    const [cover, stock] = await Promise.all([
      db.selectFrom('photos').select('storage_key').where('product_id', '=', p.id).orderBy('is_cover', 'desc').orderBy('sort_order').limit(1).executeTakeFirst(),
      db.selectFrom('stock').select('id').where('product_id', '=', p.id).where('available', '>', 0).limit(1).executeTakeFirst(),
    ]);
    const { promotions } = await loadPromotions();
    const now = new Date();
    const price = priceLine({ key: '0', productId: p.id, categoryId: p.category_id, qty: 1, unitPriceCents: p.price_cents }, promotions.filter((x) => isPromotionRunning(x, now))).unitCents;
    const image = cover ? imageUrls(cover.storage_key).large : undefined;
    const description = (p.description ?? `${p.title} — ${p.category}. Pay cash on delivery.`).replace(/\s+/g, ' ').slice(0, 160);
    return {
      title: `${p.title} · $${(price / 100).toFixed(2)} · ${store}`,
      description,
      path: `/products/${p.slug}`,
      ...(image ? { image } : {}),
      type: 'product',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: p.title,
        description,
        ...(image ? { image: abs(image) } : {}),
        category: p.category,
        offers: {
          '@type': 'Offer',
          price: (price / 100).toFixed(2),
          priceCurrency: s.store.currency,
          availability: stock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
          url: `${config.PUBLIC_STORE_URL.replace(/\/$/, '')}/products/${p.slug}`,
        },
      },
    };
  }
  const category = /^\/c\/([^/]+)$/.exec(path);
  if (category) {
    const c = await db.selectFrom('categories').select(['name', 'slug', 'image_key']).where('slug', '=', decodeURIComponent(category[1]!)).where('is_visible', '=', 1).executeTakeFirst();
    if (!c) return { title: `Not found · ${store}`, description: 'This page does not exist.', path, status: 404 };
    return { title: `${c.name} · ${store}`, description: `Shop ${c.name} at ${store}. Cash on delivery, no account needed.`, path: `/c/${c.slug}`, ...(c.image_key ? { image: imageUrls(c.image_key).large } : {}) };
  }
  const page = /^\/pages\/([^/]+)$/.exec(path);
  if (page) {
    const pg = await db.selectFrom('pages').select(['title', 'slug', 'body_markdown']).where('slug', '=', decodeURIComponent(page[1]!)).executeTakeFirst();
    if (!pg) return { title: `Not found · ${store}`, description: 'This page does not exist.', path, status: 404 };
    return { title: `${pg.title} · ${store}`, description: pg.body_markdown.replace(/[#*_>`\-\n]+/g, ' ').trim().slice(0, 160), path: `/pages/${pg.slug}` };
  }
  if (path === '/sale') return { title: `Sale & deals · ${store}`, description: `Everything on sale at ${store}.`, path };
  if (path === '/about')
    return { title: `About us · ${store}`, description: `A family menswear house in Saida since 1977, dressing every generation: children, youth and men.`, path, image: '/brand/family.jpg' };
  if (path === '/') {
    // the home page's title and description are set in the dashboard ({store} is the store's name). The store app
    // sets the same ones from /store/home (the same function), so the tab never changes after the page loads.
    return { ...homeSeo(s.home, store), path: '/', ...(s.home.hero.poster ? { image: imageUrls(s.home.hero.poster.key).large } : {}) };
  }
  // the pages the store's router knows; anything else is a real 404 (not a 200 with the home page's tags)
  if (!isKnownPath(path)) return { title: `Page not found · ${store}`, description: 'This page does not exist.', path, status: 404 };
  return { title: store, description: `${store}: clothing delivered to your door. Pay cash on delivery, no account needed.`, path };
}

/** Store pages that need no database lookup to exist (home, search, checkout, order tracking). */
export const isKnownPath = (path: string) => path === '/' || path === '/search' || path === '/checkout' || /^\/order\/[^/]+$/.test(path);

export const seoRouter = Router();

seoRouter.get('/robots.txt', (_req, res) => {
  res.type('text/plain').send(`User-agent: *\nDisallow: /checkout\nDisallow: /cart\nDisallow: /order/\nDisallow: /api/\nSitemap: ${config.PUBLIC_STORE_URL.replace(/\/$/, '')}/sitemap.xml\n`);
});

seoRouter.get('/sitemap.xml', async (_req, res) => {
  const xml = await cache.wrap('seo:sitemap', 3600_000, [TAGS.catalog, TAGS.content], async () => {
    const base = config.PUBLIC_STORE_URL.replace(/\/$/, '');
    const [products, categories, pages] = await Promise.all([
      db.selectFrom('products').select(['slug', 'updated_at']).where('status', '=', 'published').execute(),
      db.selectFrom('categories').select(['slug', 'updated_at']).where('is_visible', '=', 1).execute(),
      db.selectFrom('pages').select(['slug', 'updated_at']).execute(),
    ]);
    const url = (loc: string, lastmod?: Date) => `<url><loc>${esc(base + loc)}</loc>${lastmod ? `<lastmod>${lastmod.toISOString().slice(0, 10)}</lastmod>` : ''}</url>`;
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[
      url('/'),
      url('/sale'),
      url('/about'),
      ...categories.map((c) => url(`/c/${c.slug}`, c.updated_at)),
      ...products.map((p) => url(`/products/${p.slug}`, p.updated_at)),
      ...pages.filter((p) => p.slug !== 'about-us').map((p) => url(`/pages/${p.slug}`, p.updated_at)),
    ].join('')}</urlset>`;
  });
  res.type('application/xml').send(xml);
});

/**
 * Preloads for the first data a store page asks for (and the home page's first slide), so the
 * browser fetches them while it is still loading the scripts instead of after. Each URL is the
 * exact request the store app makes (apps/store/src/data/queries.ts), so the app reuses the
 * preloaded response; the hero uses the same srcset and sizes as the carousel's first slide.
 */
async function preloads(path: string): Promise<string> {
  const fetchTag = (url: string) => `<link rel="preload" as="fetch" href="${esc(url)}" crossorigin="anonymous">`;
  const tags = [fetchTag('/api/v1/store/config')];
  if (path === '/') {
    tags.push(fetchTag('/api/v1/store/home'));
    // with the banner video on, its still image is the first thing on screen (Hero.tsx)
    const { home } = await getSettings();
    if (home.heroVideo && home.hero.video && home.hero.poster) {
      const u = imageUrls(home.hero.poster.key);
      tags.push(`<link rel="preload" as="image" imagesrcset="${esc(`${u.small} 400w, ${u.medium} 800w, ${u.large} 1600w`)}" imagesizes="100vw" fetchpriority="high">`);
      return tags.join('\n');
    }
    const hero = await cache.wrap('seo:hero', 60_000, [TAGS.content], async () => {
      const now = new Date();
      const s = await db
        .selectFrom('home_slides')
        .select('image_key')
        .where('placement', '=', 'carousel')
        .where('is_active', '=', 1)
        .where((eb) => eb.or([eb('starts_at', 'is', null), eb('starts_at', '<=', now)]))
        .where((eb) => eb.or([eb('ends_at', 'is', null), eb('ends_at', '>', now)]))
        .orderBy('sort_order')
        .limit(1)
        .executeTakeFirst();
      return s?.image_key ?? '';
    });
    if (hero) {
      const u = imageUrls(hero);
      tags.push(`<link rel="preload" as="image" imagesrcset="${esc(`${u.small} 400w, ${u.medium} 800w, ${u.large} 1600w`)}" imagesizes="100vw" fetchpriority="high">`);
    }
  }
  const product = /^\/products\/([^/]+)$/.exec(path);
  if (product) tags.push(fetchTag(`/api/v1/products/${encodeURIComponent(decodeURIComponent(product[1]!))}`));
  const info = /^\/pages\/([^/]+)$/.exec(path);
  if (info) tags.push(fetchTag(`/api/v1/pages/${encodeURIComponent(decodeURIComponent(info[1]!))}`));
  return tags.join('\n');
}

/**
 * Every other GET that is not an API call: the store's HTML with this page's head tags and,
 * for the main shopping pages, the page itself already drawn (see firstView). Pages that are not
 * drawn here (info pages, or any page when the store's server build is missing or slow) get the
 * preloads instead, so their first data still starts with the page.
 */
// the all-products page was removed (products are browsed by category): old links and search results go home
seoRouter.get('/shop', (_req, res) => res.redirect(301, '/'));
// About us became its own page with the restyle (it was an info page)
seoRouter.get('/pages/about-us', (_req, res) => res.redirect(301, '/about'));

seoRouter.get(/^\/(?!api\/|media\/).*/, async (req, res) => {
  // /sale/ and /c/jackets/ are the same pages as without the slash: one address each, so search engines
  // see no duplicates and the store never has to guess (it showed the whole catalogue for /sale/)
  if (req.path.length > 1 && req.path.endsWith('/')) {
    const q = req.originalUrl.indexOf('?');
    // one leading slash only: //host/ must never become a redirect to another site
    const to = `/${req.path.replace(/^\/+|\/+$/g, '')}`;
    return res.redirect(301, `${to}${q >= 0 ? req.originalUrl.slice(q) : ''}`);
  }
  const [m, view] = await Promise.all([metaFor(req), firstView(req.originalUrl)]);
  // a renamed product's old address goes to the new one for good (audit P9.2)
  const moved = m.status === 404 ? /^\/products\/([^/]+)$/.exec(req.path) : null;
  if (moved) {
    const current = await currentSlugFor(decodeURIComponent(moved[1]!));
    if (current) return res.redirect(301, `/products/${encodeURIComponent(current)}${new URL(req.originalUrl, 'http://x').search}`);
  }
  const drawn = view && !m.status ? view : null;
  const extra = drawn ? '' : `\n${await preloads(req.path)}`;
  let page = storeHtml().replace('<!--app-head-->', () => `${head(m)}${extra}`);
  if (drawn) {
    page = page
      .replace('<div id="root"></div>', () => `<div id="root">${drawn.html}</div><script type="application/json" id="__seed">${drawn.seeds}</script>`)
      // tells early.js the data and photo are already in the page
      .replace(/<html([^>]*)>/, (_all, attrs: string) => `<html${attrs} data-ssr>`);
  }
  // always asked again, but answered with a 304 when nothing changed: a sale starting or ending shows at once, and the
  // drawing itself is kept by the server until the next promotion change (services/store-ssr.ts)
  const etag = `W/"${createHash('sha1').update(page).digest('base64url').slice(0, 27)}"`;
  res.status(m.status ?? 200).type('html').set('Cache-Control', 'public, max-age=0, must-revalidate').set('ETag', etag).set('Vary', 'Accept-Encoding');
  // drawn pages are 30-50 KB of HTML: compressed they are a fifth of that on a slow connection
  if (/\bgzip\b/.test(req.get('Accept-Encoding') ?? '')) res.set('Content-Encoding', 'gzip').send(gzipSync(page, { level: 6 }));
  else res.send(page);
});

export const _resetTemplate = () => {
  template = null;
  resetFirstView();
};
