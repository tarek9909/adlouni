// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { StoreConfig } from '../data/types.ts';
import { DEFAULT_STORE_NAME } from '../lib/seo.ts';
import { Footer } from './Footer.tsx';
import { Band, Header } from './Header.tsx';
import { PageLink } from './PageLink.tsx';
import Mega from './Mega.tsx';
import MenuDrawer from './MenuDrawer.tsx';
import { shellRoutes } from './router.tsx';
import { panels } from './ui-state.ts';

const img = (n: string) => ({ small: `/${n}-400.jpg`, medium: `/${n}-800.jpg`, large: `/${n}-1600.jpg` });
const config = {
  store: { name: 'Adlouni', whatsappNumber: '', currency: 'USD', contactEmail: '' },
  pages: [{ slug: 'delivery', title: 'Delivery' }],
  topBarText: 'Free delivery over $50',
  freeDeliveryThresholdCents: null,
  categories: [
    { id: 1, parent_id: null, name: 'Hoodies', slug: 'hoodies', blurb: 'Warm.', image: img('own'), cover: null, product_count: 12 },
    { id: 2, parent_id: null, name: 'Jackets', slug: 'jackets', blurb: 'Layers.', image: null, cover: img('cover'), product_count: 4 },
    { id: 3, parent_id: 2, name: 'Parkas', slug: 'parkas', blurb: null, image: null, cover: null, product_count: 1 },
  ],
  saleOn: false,
  deliveryAreas: [],
  sizes: [],
  colours: [],
} as StoreConfig;

const wrap = (ui: React.ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['config'], config);
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
};

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
  window.scrollTo = vi.fn();
});
afterEach(() => {
  cleanup();
  panels.set(null);
});

describe('the shell survives a route error (P7.14)', () => {
  it('a page that throws is replaced by the error screen between the header and the footer', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const Boom = () => {
      throw new Error('boom');
    };
    const router = createMemoryRouter(shellRoutes([{ path: '/', Component: Boom }]), { initialEntries: ['/'] });
    render(wrap(<RouterProvider router={router} />));
    await screen.findByText('Something went wrong');
    expect(document.querySelector('header.hdr')).toBeTruthy();
    expect(document.querySelector('footer')).toBeTruthy();
    expect(document.querySelector('main')?.textContent).toContain('Something went wrong');
    quiet.mockRestore();
  });

  it('a page whose code fails to load says the store was updated, and keeps the header', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const router = createMemoryRouter(
      shellRoutes([
        {
          path: '/',
          lazy: async () => {
            throw new TypeError('Failed to fetch dynamically imported module: /assets/x.js');
          },
        },
      ]),
      { initialEntries: ['/'] },
    );
    render(wrap(<RouterProvider router={router} />));
    await screen.findByText('The store was just updated');
    expect(document.querySelector('header.hdr')).toBeTruthy();
    quiet.mockRestore();
  });
});

describe('announcement band (P7.6)', () => {
  it('has a Pause button that stops the band and a Play button that starts it again', () => {
    render(wrap(<Band />));
    const band = document.querySelector('.band')!;
    const pause = screen.getByRole('button', { name: 'Pause the announcements' });
    expect(pause.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(pause);
    expect(band.classList.contains('is-paused')).toBe(true);
    const play = screen.getByRole('button', { name: 'Play the announcements' });
    expect(play.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(play);
    expect(band.classList.contains('is-paused')).toBe(false);
  });
});

describe('the Shop menu (P7.9)', () => {
  const header = () =>
    render(
      wrap(
        <MemoryRouter>
          <Header />
          <button type="button">outside</button>
        </MemoryRouter>,
      ),
    );

  it('draws an empty #mega container at first, so aria-controls points at something, right after the nav and before Search and Cart', () => {
    header();
    const trigger = screen.getByRole('button', { name: /Shop/ });
    const mega = document.getElementById('mega')!;
    expect(trigger.getAttribute('aria-controls')).toBe('mega');
    expect(mega).toBeTruthy();
    expect(mega.hasAttribute('inert')).toBe(true);
    expect(mega.childElementCount).toBe(0);
    const nav = document.querySelector('.hdr-nav')!;
    const search = screen.getByRole('button', { name: 'Search' });
    expect(nav.compareDocumentPosition(mega) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mega.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Escape closes the menu and returns focus to the Shop button', async () => {
    header();
    const trigger = screen.getByRole('button', { name: /Shop/ });
    fireEvent.click(trigger);
    const link = await screen.findByRole('link', { name: /Hoodies/ }, { timeout: 4000 });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    act(() => link.focus());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  it('closes when focus leaves the menu for another part of the page', async () => {
    header();
    const trigger = screen.getByRole('button', { name: /Shop/ });
    fireEvent.click(trigger);
    const link = await screen.findByRole('link', { name: /Hoodies/ }, { timeout: 4000 });
    act(() => link.focus());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    act(() => screen.getByRole('button', { name: 'Search' }).focus());
    await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'));
  });

  it('lists the categories with their counts, and links only to info pages that exist', () => {
    render(
      wrap(
        <MemoryRouter>
          <Mega cats={config.categories} open onPointerEnter={() => {}} onPointerLeave={() => {}} />
        </MemoryRouter>,
      ),
    );
    const hoodies = screen.getByRole('link', { name: /Hoodies/ });
    expect(hoodies.querySelector('sup')?.textContent).toBe('12');
    expect(screen.getByRole('link', { name: /Delivery/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Size guide/ })).toBeNull(); // that page does not exist in this store
  });

  it('shows a piece photo (cover) for a category with none of its own, and keeps the last preview while closing', () => {
    const mega = (open: boolean) => (
      <MemoryRouter>
        <Mega cats={config.categories} open={open} onPointerEnter={() => {}} onPointerLeave={() => {}} />
      </MemoryRouter>
    );
    const { rerender } = render(wrap(mega(false)));
    expect(document.querySelectorAll('.mega-prev img').length).toBe(0); // nothing loads until the menu first opens
    rerender(wrap(mega(true)));
    const srcs = [...document.querySelectorAll('.mega-prev img')].map((i) => i.getAttribute('src') ?? i.getAttribute('srcset') ?? '');
    expect(srcs.some((s) => s.includes('own'))).toBe(true);
    expect(srcs.some((s) => s.includes('cover'))).toBe(true);
    expect(document.querySelector('.mega-prev img.pack')).toBeTruthy(); // the cover is a product shot
    rerender(wrap(mega(false)));
    expect(document.querySelectorAll('.mega-prev img').length).toBe(2); // still there while the panel slides away
  });
});

describe('the menu drawer (P7.9, P8.7)', () => {
  it('shows category counts, and no link to a help page that does not exist', () => {
    render(
      wrap(
        <MemoryRouter>
          <MenuDrawer open onClose={() => {}} />
        </MemoryRouter>,
      ),
    );
    const hoodies = screen.getAllByRole('link', { name: /Hoodies/ })[0]!;
    expect(hoodies.querySelector('sup')?.textContent).toBe('12');
    const help = [...document.querySelectorAll('.mnu-foot a')].map((a) => a.getAttribute('href'));
    expect(help).toEqual(['/pages/delivery']);
  });
});

describe('links to info pages (P8.7)', () => {
  it('PageLink shows only while the page exists: delete "returns" and no link to it is left', () => {
    render(
      wrap(
        <MemoryRouter>
          <PageLink slug="delivery">Delivery</PageLink>
          <PageLink slug="returns">Returns</PageLink>
        </MemoryRouter>,
      ),
    );
    expect(screen.getByRole('link', { name: 'Delivery' }).getAttribute('href')).toBe('/pages/delivery');
    expect(screen.queryByRole('link', { name: 'Returns' })).toBeNull();
  });
});

describe('the footer and the store name (P6.21, P6.19)', () => {
  const withConfig = (c: Partial<StoreConfig>) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['config'], { ...config, ...c });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <Footer />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };
  const branch = (id: number) => ({ id, name: 'B', address: '', hours: '', mapUrl: '' });
  it('says "N branches" with no town, and "1 branch" for one', () => {
    withConfig({ branches: [branch(1), branch(2), branch(3)] });
    expect(screen.getByRole('link', { name: '3 branches' })).toBeTruthy();
    expect(document.querySelector('.ftr-i.ul[href="/about#branches"]')?.textContent).not.toMatch(/Saida/);
    cleanup();
    withConfig({ branches: [branch(1)] });
    expect(screen.getByRole('link', { name: '1 branch' })).toBeTruthy();
  });
  it('keeps the giant wordmark', () => {
    withConfig({ branches: [] });
    expect(document.querySelector('.ftr-word')?.textContent).toBe('Adlouni');
  });
  it('uses one name until the settings arrive, in the footer and the header', () => {
    expect(DEFAULT_STORE_NAME).toBe('Adlouni');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <Header />
          <Footer />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(document.querySelector('.ftr-base')?.textContent).toContain(`${DEFAULT_STORE_NAME}`);
    expect(document.querySelector('.ftr-base')?.textContent).not.toContain('Stores');
    expect(document.querySelector('.hdr-lock')?.textContent).toContain(DEFAULT_STORE_NAME);
  });
});
