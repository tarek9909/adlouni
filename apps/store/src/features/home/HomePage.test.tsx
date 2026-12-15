// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MAX_HERO_SLIDES, type Home } from '../../data/types.ts';
import { DEFAULT_STORE_NAME } from '../../lib/seo.ts';
import { Hero, titleSize } from './Hero.tsx';
import HomePage, { lookRepeats } from './HomePage.tsx';
import { bestOffers } from './offers.ts';

const img = (n: string) => ({ small: `/${n}-400.jpg`, medium: `/${n}-800.jpg`, large: `/${n}-1600.jpg` });
const slide = (id: number, extra: Partial<Home['slides'][number]> = {}): Home['slides'][number] => ({ id, title: `Slide ${id}`, text: null, button_text: null, link_url: null, more: null, countdown_to: null, image: img(`s${id}`), ...extra });
const look = (id: number) => ({ id, image: img(`l${id}`), product: { title: `Look ${id}`, slug: `look-${id}`, priceCents: 5000 } });
const banner = (id: number) => ({ id, title: `Banner ${id}`, text: null, button_text: null, link_url: null, image: img(`b${id}`) });
const hero: Home['hero'] = { video: null, poster: null, eyebrow: '', showSeal: false };
const copy: Home['copy'] = {
  sale: { button: 'Shop the sale' },
  categories: { eyebrow: 'Shop', title: 'Categories', linkLabel: '' },
  featured: { eyebrow: 'Chosen', title: 'Featured *pieces*' },
  lookbook: { eyebrow: 'Looks', title: 'The lookbook', hint: '' },
  story: { eyebrow: '', title: '', text: '', photo1: null, photo2: null, figures: [], button: null },
  services: [],
  statement: { eyebrow: '', sentence: '', pill1: null, pill2: null, link: null, signature: '' },
};
const home = (extra: Partial<Home> = {}): Home => ({
  sections: [],
  hero,
  slides: [slide(1), slide(2)],
  banners: [],
  featured: [],
  promotions: [],
  categories: [],
  pieceOfWeek: null,
  spotlight: null,
  lookbook: [],
  copy,
  seo: { title: 'Adlouni · Menswear in Saida', description: 'A family menswear house.' },
  ...extra,
});

function page(h: Home | null, fetchFails = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (h) qc.setQueryData(['home'], h);
  if (fetchFails) vi.stubGlobal('fetch', () => Promise.resolve(new Response('{}', { status: 500 })));
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the banner (Hero)', () => {
  it('shows every live slide up to MAX_HERO_SLIDES, and no more (P6.4)', () => {
    const slides = Array.from({ length: MAX_HERO_SLIDES + 3 }, (_, i) => slide(i + 1));
    render(
      <MemoryRouter>
        <Hero slides={slides} hero={hero} />
      </MemoryRouter>,
    );
    expect(document.querySelectorAll('.hs')).toHaveLength(MAX_HERO_SLIDES);
    expect(document.querySelectorAll('.ht')).toHaveLength(MAX_HERO_SLIDES);
    expect(MAX_HERO_SLIDES).toBeGreaterThan(5); // the old hidden cap
  });

  it('a scheduled sale counts down to its start, a running one to its end, and phone/mail links leave the router (P6.10, P6.11)', () => {
    const soon = new Date(Date.now() + 3 * 3600_000).toISOString();
    const later = new Date(Date.now() + 2 * 86_400_000).toISOString();
    render(
      <MemoryRouter>
        <Hero
          slides={[
            slide(1, { countdown_from: soon, button_text: 'Call us', link_url: 'tel:+96170123456' }),
            slide(2, { countdown_to: later, button_text: 'Write to us', link_url: 'mailto:shop@adlouni.test' }),
          ]}
          hero={hero}
        />
      </MemoryRouter>,
    );
    const [a, b] = Array.from(document.querySelectorAll('.hs'));
    expect(a!.querySelector('.cd')?.textContent).toMatch(/Starts in/);
    expect(b!.querySelector('.cd')?.textContent).toMatch(/Ends in/);
    expect(a!.querySelector('a')?.getAttribute('href')).toBe('tel:+96170123456');
    expect(b!.querySelector('a')?.getAttribute('href')).toBe('mailto:shop@adlouni.test');
  });

  it('the brand slide is an ordinary slide: it shows its own button and link, not a borrowed one (P6.16)', () => {
    render(
      <MemoryRouter>
        <Hero slides={[slide(1, { title: 'Dressed by family.', button_text: 'Our story', link_url: '/about' }), slide(2, { button_text: 'Shop sale', link_url: '/sale' })]} hero={hero} />
      </MemoryRouter>,
    );
    const first = document.querySelectorAll('.hs')[0]!;
    expect(first.querySelector('a')?.textContent).toContain('Our story');
    expect(first.querySelector('a')?.getAttribute('href')).toBe('/about');
    expect(first.querySelectorAll('a')).toHaveLength(1);
  });

  it('has one h1, outside the slides and always there; the slide titles are h2 (P7.3)', () => {
    render(
      <MemoryRouter>
        <Hero slides={[slide(1), slide(2), slide(3)]} hero={hero} title="Adlouni · Menswear" />
      </MemoryRouter>,
    );
    const h1 = document.querySelectorAll('h1');
    expect(h1).toHaveLength(1);
    expect(h1[0]!.textContent).toBe('Adlouni · Menswear');
    expect(h1[0]!.closest('.hs')).toBeNull();
    expect(h1[0]!.closest('[aria-hidden="true"]')).toBeNull();
    expect(document.querySelectorAll('.hs h2')).toHaveLength(3);
    // the same on the server
    expect(renderToString(<MemoryRouter><Hero slides={[slide(1)]} hero={hero} /></MemoryRouter>)).toContain(`<h1 class="sr">${DEFAULT_STORE_NAME}</h1>`);
  });

  it('rotation stops while keyboard focus is in the banner, and the focused slide stays (P7.2)', () => {
    render(
      <MemoryRouter>
        <Hero slides={[slide(1, { button_text: 'Shop', link_url: '/sale' }), slide(2)]} hero={hero} />
      </MemoryRouter>,
    );
    const bars = () => [...document.querySelectorAll<HTMLElement>('.ht-bar b')];
    // jsdom has no AnimationEvent, so React listens for the prefixed name there
    const advance = () => act(() => void fireEvent(bars()[0]!, new Event('webkitAnimationEnd', { bubbles: true })));
    const on = () => [...document.querySelectorAll('.hs')].findIndex((s) => s.classList.contains('on'));
    const link = document.querySelector<HTMLElement>('.hs a')!;
    act(() => link.focus());
    advance();
    advance();
    expect(on()).toBe(0);
    expect(document.activeElement).toBe(link);
    // focus leaves: the next animation end moves on
    act(() => link.blur());
    advance();
    expect(on()).toBe(1);
  });

  it('a long title takes a smaller size class (P7.18)', () => {
    expect(titleSize('Jackets')).toBe('d1');
    expect(titleSize('x'.repeat(40))).toBe('d1');
    expect(titleSize('x'.repeat(41))).toBe('d2');
    expect(titleSize('x'.repeat(160))).toBe('d3');
    render(
      <MemoryRouter>
        <Hero slides={[slide(1, { title: 'word '.repeat(32).trim() })]} hero={hero} />
      </MemoryRouter>,
    );
    expect(document.querySelector('.hs h2')?.className).toBe('d3');
  });
});

describe('the home page', () => {
  it('the error state draws no banner, so the header keeps its normal colours (P7.1)', async () => {
    page(null, true);
    await screen.findAllByText(/went wrong|Retry|try again/i);
    expect(document.querySelector('.hero')).toBeNull();
  });

  it('with data the banner is drawn (the header turns clear only then)', () => {
    page(home());
    expect(document.querySelector('.hero')).toBeTruthy();
  });

  it('sets the tab title and description from the home settings, like the server (P6.19)', () => {
    page(home());
    expect(document.title).toBe('Adlouni · Menswear in Saida');
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('A family menswear house.');
  });

  it('the statement has a space either side of each photo pill (P7.4)', () => {
    const sentence = 'From the eldest[1]to the youngest [2]and all between';
    page(home({ sections: ['statement'], copy: { ...copy, statement: { ...copy.statement, sentence, pill1: img('p1'), pill2: null } } }));
    const text = document.querySelector('.stmt-t')!.textContent!.replace(/\s+/g, ' ');
    expect(text).toBe('From the eldest to the youngest and all between');
    expect(document.querySelectorAll('.stmt-t .pill')).toHaveLength(1);
  });

  it('a lone sale piece count and the Spotlight eyebrow say "1 piece" (P6.22)', () => {
    const card = { id: 1, title: 'Tee', slug: 'tee', category: 'Tees', priceCents: 1000, originalPriceCents: null, badge: null, promotionEndsAt: null, soldOut: false, image: null };
    const cat = { id: 1, name: 'Tees', slug: 'tees', product_count: 1, image: null, cover: null };
    page(home({ sections: ['featured', 'spotlight'], featured: [card], spotlight: { category: cat, items: [card], photo: null, eyebrow: '1 pieces', button: 'Shop tees' } }));
    expect(document.querySelector('.feat .muted.num')?.textContent).toBe('1 piece');
    expect(document.querySelector('.spot .eyebrow')?.textContent).toBe('1 piece');
  });

  it('the last of an odd number of banners is full width, wide and sized for the whole screen (P7.8)', () => {
    page(home({ sections: ['banners'], banners: [banner(1), banner(2), banner(3)] }));
    const phs = [...document.querySelectorAll('.ban .ph')];
    expect(phs.map((p) => p.classList.contains('r-21'))).toEqual([false, false, true]);
    expect(phs[2]!.querySelector('img')?.getAttribute('sizes')).toBe('100vw');
    expect(phs[0]!.querySelector('img')?.getAttribute('sizes')).toContain('50vw');
    // an even number keeps them all in pairs
    cleanup();
    page(home({ sections: ['banners'], banners: [banner(1), banner(2)] }));
    expect(document.querySelectorAll('.ban .r-21')).toHaveLength(0);
  });
});

describe('the lookbook', () => {
  it('repeats its photos until one track is wider than the screen, the same for any count (P7.7)', () => {
    expect(lookRepeats(4)).toBe(2);
    expect(lookRepeats(5)).toBe(1);
    expect(lookRepeats(10)).toBe(1);
    for (let n = 4; n <= 12; n++) expect(n * lookRepeats(n) * 23).toBeGreaterThanOrEqual(110);
    page(home({ sections: ['lookbook'], lookbook: [1, 2, 3, 4].map(look) }));
    const tracks = document.querySelectorAll('.looks-mq .mq-track');
    expect(tracks[0]!.querySelectorAll('.look')).toHaveLength(8);
    // only the first set is a real link; the repeats are for the eye
    expect(tracks[0]!.querySelectorAll('.look:not([aria-hidden])')).toHaveLength(4);
    expect(tracks[1]!.getAttribute('aria-hidden')).toBe('true');
  });

  it('its links are named by the visible label: the photos have empty alt text (P7.15)', () => {
    page(home({ sections: ['lookbook'], lookbook: [1, 2, 3, 4].map(look) }));
    for (const i of document.querySelectorAll('.looks-mq img')) expect(i.getAttribute('alt')).toBe('');
    expect(screen.getAllByRole('link', { name: /^Look 1/ })).toHaveLength(1);
  });

  it('has a Pause button for the visitor, and the band stops with it (P7.6)', () => {
    page(home({ sections: ['lookbook'], lookbook: [1, 2, 3, 4].map(look) }));
    const band = document.querySelector('.looks-mq')!;
    fireEvent.click(screen.getByRole('button', { name: 'Pause the lookbook' }));
    expect(band.classList.contains('is-paused')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Play the lookbook' }));
    expect(band.classList.contains('is-paused')).toBe(false);
  });
});

describe('Piece of the week', () => {
  it('has a Size guide link that opens the size guide drawer (P6.23)', async () => {
    const product = {
      id: 9,
      title: 'Wool coat',
      slug: 'wool-coat',
      description: null,
      priceCents: 9000,
      originalPriceCents: null,
      badge: null,
      promotionEndsAt: null,
      category: null,
      sizes: [{ id: 1, label: 'M' }],
      colours: [],
      availability: [{ colourId: null, sizeId: 1, inStock: true, left: 5 }],
      photos: [],
      sizeGuide: { name: 'Coats', table: { columns: ['Chest'], rows: [{ size: 'M', values: ['100'] }] }, notes: null },
      related: [],
    } as unknown as NonNullable<Home['pieceOfWeek']>['product'];
    page(home({ sections: ['week'], pieceOfWeek: { product, colourId: null, eyebrow: 'This week', title: null, text: null, photo: null } }));
    fireEvent.click(screen.getByRole('button', { name: /size guide/i }));
    expect(await screen.findByText('Coats', { exact: false })).toBeTruthy();
  });
});

describe('the sale strip', () => {
  const promo = (id: number, kind: Home['promotions'][number]['kind'], value: number, minOrderCents: number | null = null): Home['promotions'][number] => ({ id, kind, value, minOrderCents, target: 'store', endsAt: null });
  it('ranks percent offers before amount offers, whatever their numbers (P6.20)', () => {
    expect(bestOffers([promo(1, 'fixed', 20), promo(2, 'percent', 10), promo(3, 'percent', 15)]).item?.id).toBe(3);
    expect(bestOffers([promo(1, 'fixed', 5), promo(2, 'fixed', 20)]).item?.id).toBe(2);
    expect(bestOffers([promo(1, 'order_amount', 5, 5000), promo(2, 'order_amount', 10, 8000)]).offer?.id).toBe(2);
    expect(bestOffers([promo(1, 'order_amount', 5, 5000)]).item).toBeUndefined();
    expect(bestOffers([])).toEqual({ item: undefined, offer: undefined });
  });
  it('says the percent offer when a bigger dollar offer also runs', () => {
    page(home({ sections: ['sale'], promotions: [promo(1, 'fixed', 20), promo(2, 'percent', 10)] }));
    expect(document.querySelector('.strip')?.textContent).toContain('up to 10% off');
  });
});
