import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { qs } from './data/api.ts';
import { listFiltersFromUrl, listQuery } from './data/queries.ts';

/**
 * src/early.js (served as /early.js) asks for a page's data before the app's code arrives. Its requests are only
 * used when they match the app's exactly, so this runs the real script for a set of addresses
 * and compares what it asks for with what the app would ask for.
 */
const script = readFileSync(join(import.meta.dirname, 'early.js'), 'utf8');

function earlyRequests(url: string, drawnByServer = false, answers: Record<string, unknown> = {}) {
  const u = new URL(url, 'http://store.test');
  const asked: string[] = [];
  const links: Array<Record<string, string>> = [];
  const el = () => {
    const attrs: Record<string, string> = {};
    return { attrs, setAttribute: (k: string, v: string) => (attrs[k] = v), set rel(v: string) { attrs.rel = v; }, set as(v: string) { attrs.as = v; }, set href(v: string) { attrs.href = v; } };
  };
  const window: Record<string, unknown> = {
    fetch: (path: string) => {
      asked.push(path.replace(/^\/api\/v1/, ''));
      return Promise.resolve(new Response(JSON.stringify(answers[path.replace(/^\/api\/v1/, '')] ?? {}), { status: 200 }));
    },
    URLSearchParams,
  };
  runInNewContext(script, {
    window,
    fetch: window.fetch,
    URLSearchParams,
    location: { pathname: u.pathname, search: u.search },
    document: { documentElement: { hasAttribute: (k: string) => drawnByServer && k === 'data-ssr' }, createElement: el, head: { appendChild: (l: { attrs: Record<string, string> }) => links.push(l.attrs) } },
  });
  return { asked, early: Object.keys(window.__early as object), links };
}

const appList = (url: string) => {
  const u = new URL(url, 'http://store.test');
  return `/products${qs(listQuery(listFiltersFromUrl(u.pathname, u.searchParams)))}`;
};

describe('early.js asks for exactly what the app will', () => {
  it.each(['/sale', '/c/jackets', '/c/t-shirts?sort=price_asc', '/c/jackets?sizes=2,3&colours=Black&min=10&max=40', '/c/jackets?sale=1&sort=price_desc', '/c/jackets/', '/c/caf%C3%A9', '/c/jackets?stock=1', '/sale/', '/sale?stock=1&sort=price_desc', '/c/jackets?sort=', '/c/jackets?sort=popular', '/c/jackets?stock=1&sale=1&sizes=2&colours=Navy'])('list %s', (url) => {
    const r = earlyRequests(url);
    expect(r.asked).toContain(appList(url));
    expect(r.asked).toContain('/store/config');
  });

  it('home: config and home (no product list since New arrivals left the home page)', () => {
    expect(earlyRequests('/').asked).toEqual(['/store/config', '/store/home']);
  });

  it('product page', () => {
    expect(earlyRequests('/products/relaxed-tee-1').asked).toContain(`/products/${encodeURIComponent('relaxed-tee-1')}`);
  });

  it('search trims the words like the page does, and skips one-letter searches', () => {
    expect(earlyRequests('/search?q=%20black%20hoodie%20').asked).toContain(`/search${qs({ q: 'black hoodie', limit: 48 })}`);
    expect(earlyRequests('/search?q=a').asked).toEqual(['/store/config']);
  });

  it('other pages only warm the store settings', () => {
    expect(earlyRequests('/checkout').asked).toEqual(['/store/config']);
    expect(earlyRequests('/pages/delivery').asked).toEqual(['/store/config']);
  });

  it('a page the server already drew: no data requests, but fonts and the page code still start early', () => {
    const r = earlyRequests('/products/relaxed-tee-1', true);
    expect(r.asked).toEqual([]);
    expect(r.links.some((l) => l.rel === 'stylesheet')).toBe(true);
  });

  it('loads the fonts without a blocking <link> in the page', () => {
    expect(earlyRequests('/').links.some((l) => l.rel === 'stylesheet' && /fonts\.googleapis/.test(l.href ?? ''))).toBe(true);
  });

  it('the product page preloads the first product shot of the colour it opens on, not a lifestyle photo', async () => {
    const urls = (n: string) => ({ small: `/${n}-400.jpg`, medium: `/${n}-800.jpg`, large: `/${n}-1600.jpg` });
    const product = {
      colours: [{ id: 1 }, { id: 2 }],
      // colour 1 is sold out, so the page opens on colour 2
      availability: [{ colourId: 1, inStock: false }, { colourId: 2, inStock: true }],
      photos: [
        { colourId: 1, kind: 'product', urls: urls('c1-shot') },
        { colourId: 2, kind: 'lifestyle', urls: urls('c2-worn') },
        { colourId: 2, kind: 'product', urls: urls('c2-shot') },
      ],
    };
    const r = earlyRequests('/products/tee', false, { '/products/tee': product });
    await new Promise((done) => setTimeout(done, 0));
    const photo = r.links.find((l) => l.as === 'image');
    expect(photo?.imagesrcset).toContain('c2-shot-400.jpg');
    // a colour with only a worn photo still gets that one
    const only = { ...product, photos: [{ colourId: 2, kind: 'lifestyle', urls: urls('only-worn') }] };
    const r2 = earlyRequests('/products/tee', false, { '/products/tee': only });
    await new Promise((done) => setTimeout(done, 0));
    expect(r2.links.find((l) => l.as === 'image')?.imagesrcset).toContain('only-worn-400.jpg');
  });

  describe('the home page preload (P6.17)', () => {
    const urls = (n: string) => ({ small: `/${n}-400.jpg`, medium: `/${n}-800.jpg`, large: `/${n}-1600.jpg` });
    const slides = [{ image: urls('slide1') }, { image: urls('slide2') }];
    const photo = async (answer: unknown) => {
      const r = earlyRequests('/', false, { '/store/home': answer });
      await new Promise((done) => setTimeout(done, 0));
      return r.links.filter((l) => l.as === 'image');
    };
    it('with the film on, preloads the film poster and not slide 1', async () => {
      const found = await photo({ hero: { video: { url: '/v.mp4' }, poster: urls('poster') }, slides });
      expect(found).toHaveLength(1);
      expect(found[0]!.imagesrcset).toContain('poster-400.jpg');
    });
    it('with the film on but no poster of its own, preloads the first slide (what the banner shows)', async () => {
      const found = await photo({ hero: { video: { url: '/v.mp4' }, poster: null }, slides });
      expect(found[0]!.imagesrcset).toContain('slide1-400.jpg');
    });
    it('with no film, preloads the first slide photo and not the poster', async () => {
      const found = await photo({ hero: { video: null, poster: urls('poster') }, slides });
      expect(found).toHaveLength(1);
      expect(found[0]!.imagesrcset).toContain('slide1-400.jpg');
    });
  });
});
