import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '../../auth/session.ts';
import { mockApi, renderRoute, type Routes } from '../../test-router.tsx';
import { makeClient, mockMedia, OWNER_ME } from '../../test-utils.tsx';
import { HomeEditor, ProductChooser } from './HomeEditor.tsx';
import HomePage from './HomePage.tsx';
import { describeLink, normalizeLink } from './links.ts';

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

const EDITOR: Me = { ...OWNER_ME, role: 'staff', permissions: { content: 'edit' } };
const empty = { status: 200, body: { items: [] } };

/** What GET /home-sections answers, with the parts these tests change. */
function homeData(over: { spotlight?: object; pieceOfWeek?: object } = {}) {
  const wording = {
    sale: { button: 'Shop the sale' },
    categories: { eyebrow: 'The store', title: 'Shop by *category*', linkLabel: 'Explore' },
    featured: { eyebrow: 'Chosen', title: 'Featured *pieces*', limit: 8 },
    lookbook: { mode: 'auto', photoIds: [], photos: [], eyebrow: 'Lookbook', title: 'Worn *well*', hint: 'Tap' },
    services: [],
    story: { photo1: null, photo2: null, eyebrow: 'Our story', title: 'A house', text: 'x', figures: [], button: null },
    statement: { eyebrow: 'E', sentence: 'S [1] [2]', pill1: null, pill2: null, link: null, signature: 'Sig' },
    seo: { title: '{store} home', description: 'D' },
  };
  return {
    heroVideo: true,
    hero: { video: null, poster: null, eyebrow: 'Saida', showSeal: true },
    band: { lead: 'Lead', messages: [], saleNote: true },
    sections: ['spotlight', 'week'].map((id) => ({ id, visible: true })),
    ...wording,
    pieceOfWeek: { mode: 'chosen', productId: 5, colourId: null, photo: null, eyebrow: 'Piece of the week', title: '', text: '', product: { id: 5, title: 'Coat', status: 'hidden', inStock: true, cover: null }, colours: [], current: { productId: 9, title: 'Other', colour: null, source: 'fallback' }, ...over.pieceOfWeek },
    spotlight: {
      categoryId: 3,
      productIds: [11, 12, 13],
      photo: null,
      eyebrow: '{count} pieces',
      button: 'Shop {category}',
      products: [11, 12, 13].map((id) => ({ id, title: `Piece ${id}`, status: 'published', inStock: true, cover: null })),
      current: { categoryId: 3, name: 'Coats', count: 9, source: 'chosen' },
      ...over.spotlight,
    },
    branches: 1,
    storeName: 'Adlouni',
    defaults: wording,
  };
}
const cat = (id: number, name: string, over: object = {}) => ({ id, parentId: null, name, isVisible: true, hasPhoto: true, published: 9, inStock: 9, ...over });

describe('P6.1 / P6.9 Piece of the week texts', () => {
  it('says the chosen piece is not available and the automatic pick shows, and describes the real automatic rule', async () => {
    mockApi({ 'GET /home-sections': { body: homeData() } as never });
    renderRoute(<HomeEditor canEdit />, { me: EDITOR, client: makeClient(EDITOR) });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Piece of the week' }));
    expect(await screen.findByText(/Your piece is not available, the automatic pick is showing instead/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Automatic' }));
    expect(screen.getByText(/best seller of the last 28 days/)).toBeInTheDocument();
    expect(screen.getByText(/never picks last week’s piece again/)).toBeInTheDocument();
  });
});

describe('P6.3 the pickers work for an editor with content access only', () => {
  it('the Spotlight reads its categories from the home page endpoint, and shows an error with Try again when they fail', async () => {
    let n = 0;
    const api = mockApi({
      'GET /home-sections': { body: homeData() } as never,
      'GET /home-sections/categories-brief': () => (++n === 1 ? { status: 500, body: { error: { code: 'server_error', message: 'Busy.' } } } : { body: { items: [cat(3, 'Coats')] } }),
    } as Routes);
    renderRoute(<HomeEditor canEdit />, { me: EDITOR, client: makeClient(EDITOR) });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Spotlight' }));
    expect(await screen.findByText('The categories could not be loaded.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await userEvent.click(await screen.findByRole('combobox', { name: 'Category' }));
    expect(await screen.findByRole('option', { name: /Coats · 9 in stock/ })).toBeInTheDocument();
    expect(api.calls.some((c) => c.key === 'GET /categories')).toBe(false);
  });

  it('the product chooser asks the home page endpoint, limited to the category, and has an error state', async () => {
    let n = 0;
    const api = mockApi({
      'GET /home-sections/products-search': ({ url }) => {
        expect(url).toContain('categoryId=3');
        return ++n === 1 ? { status: 500, body: { error: { code: 'server_error', message: 'Busy.' } } } : { body: { items: [{ id: 1, title: 'Wool coat', price_cents: 9000, status: 'published', cover: null, stock_available: 4, category: 'Coats' }] } };
      },
    } as Routes);
    renderRoute(<ProductChooser open onOpenChange={() => {}} onPick={() => {}} title="Add a piece" categoryId={3} />, { client: makeClient(EDITOR) });
    expect(await screen.findByText('This could not be loaded')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Wool coat')).toBeInTheDocument();
    expect(api.calls.some((c) => c.key === 'GET /products')).toBe(false);
  });

  it('with no match the empty state is not inside the list', async () => {
    mockApi({ 'GET /home-sections/products-search': { body: { items: [] } } } as Routes);
    renderRoute(<ProductChooser open onOpenChange={() => {}} onPick={() => {}} title="Add a piece" />, { client: makeClient(EDITOR) });
    const empty = await screen.findByText('No published products match');
    expect(empty.closest('ul')).toBeNull();
  });

  it('the Featured products button is for people who can open Products', async () => {
    const routes = { 'GET /home-slides': { body: { items: [] } }, 'GET /home-sections': { body: homeData() } } as unknown as Routes;
    mockApi(routes);
    const a = renderRoute(<HomePage />, { me: EDITOR, client: makeClient(EDITOR) });
    await screen.findByText('No slides yet');
    expect(screen.queryByRole('link', { name: /Featured products/ })).toBeNull();
    a.unmount();
    mockApi(routes);
    const withProducts: Me = { ...EDITOR, permissions: { content: 'edit', products: 'view' } };
    renderRoute(<HomePage />, { me: withProducts, client: makeClient(withProducts) });
    expect(await screen.findByRole('link', { name: /Featured products/ })).toBeInTheDocument();
  });
});

describe('P6.4 the slide count is what the store shows', () => {
  const slide = (id: number, state: string) => ({
    id, placement: 'carousel', title: `Slide ${id}`, text: null, button_text: null, link_url: null, second_button_text: null, second_button_url: null, promotion_id: null,
    starts_at: null, ends_at: null, is_active: state !== 'off', keep_after_sale: false, state, sale_state: 'none', sort_order: id, image: { small: '/s.jpg', medium: '/m.jpg', large: '/l.jpg' },
  });
  it('counts the slides the server says are shown, and marks the others', async () => {
    mockApi({
      'GET /home-slides': { body: { items: [1, 2, 3, 4, 5, 6].map((i) => slide(i, 'shown')).concat([slide(7, 'off'), slide(8, 'sale_ended')]) } },
      'GET /home-sections': { body: homeData() },
    } as unknown as Routes);
    renderRoute(<HomePage />, { client: makeClient() });
    expect(await screen.findByText(/The store shows 6 slides, one after another/)).toBeInTheDocument();
    expect(screen.getByText('Off')).toBeInTheDocument();
    expect(screen.getByText('Hidden: its sale ended')).toBeInTheDocument();
  });

  it('shows the film’s still image in the preview when the film is on', async () => {
    const d: Record<string, unknown> = homeData();
    d.hero = { video: { key: 'home/a.mp4', type: 'video/mp4', bytes: 100, url: '/media/home/a.mp4' }, poster: { key: 'home/p', alt: '', url: '/media/poster.jpg' }, eyebrow: '', showSeal: true };
    mockApi({ 'GET /home-slides': { body: { items: [slide(1, 'shown')] } }, 'GET /home-sections': { body: d } } as unknown as Routes);
    const { container } = renderRoute(<HomePage />, { client: makeClient() });
    expect(await screen.findByText('Film playing')).toBeInTheDocument();
    expect(container.querySelector('img[src="/media/poster.jpg"]')).not.toBeNull();
    expect(screen.getByText(/the first is shown here\), over the banner film/)).toBeInTheDocument();
  });
});

describe('P6.8 changing the Spotlight category', () => {
  it('asks first when chosen pieces would be cleared, and clears them only after Change category', async () => {
    mockApi({
      'GET /home-sections': { body: homeData() } as never,
      'GET /home-sections/categories-brief': { body: { items: [cat(3, 'Coats'), cat(4, 'Shirts')] } },
    } as Routes);
    renderRoute(<HomeEditor canEdit />, { me: EDITOR, client: makeClient(EDITOR) });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Spotlight' }));
    const dialog = await screen.findByRole('dialog', { name: 'Spotlight' });
    expect(within(dialog).getByText('Piece 11')).toBeInTheDocument();
    const pick = async (name: RegExp) => {
      await userEvent.click(await within(dialog).findByRole('combobox', { name: 'Category' }));
      await userEvent.click(await screen.findByRole('option', { name }));
    };
    await pick(/Shirts/);
    const confirm = await screen.findByRole('dialog', { name: 'Change category?' });
    expect(within(confirm).getByText('Change category?')).toBeInTheDocument();
    expect(within(confirm).getByText('The 3 chosen pieces will be cleared.')).toBeInTheDocument();
    // cancelled: nothing changed
    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Change category?' })).toBeNull());
    expect(within(dialog).getByText('Piece 11')).toBeInTheDocument();
    expect(within(dialog).getByRole('combobox', { name: 'Category' })).toHaveTextContent('Coats');
    // confirmed: the pieces go
    await pick(/Shirts/);
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Change category?' })).getByRole('button', { name: 'Change category' }));
    await waitFor(() => expect(within(dialog).queryByText('Piece 11')).toBeNull());
    expect(within(dialog).getByRole('combobox', { name: 'Category' })).toHaveTextContent('Shirts');
  });

  it('changes at once when no piece is chosen', async () => {
    mockApi({
      'GET /home-sections': { body: homeData({ spotlight: { productIds: [], products: [] } }) } as never,
      'GET /home-sections/categories-brief': { body: { items: [cat(3, 'Coats'), cat(4, 'Shirts')] } },
    } as Routes);
    renderRoute(<HomeEditor canEdit />, { me: EDITOR, client: makeClient(EDITOR) });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Spotlight' }));
    const dialog = await screen.findByRole('dialog', { name: 'Spotlight' });
    await userEvent.click(await within(dialog).findByRole('combobox', { name: 'Category' }));
    await userEvent.click(await screen.findByRole('option', { name: /Shirts/ }));
    expect(screen.queryByRole('dialog', { name: 'Change category?' })).toBeNull();
    expect(within(dialog).getByRole('combobox', { name: 'Category' })).toHaveTextContent('Shirts');
  });
});

describe('P6.5 / P6.9 the Spotlight offers categories with pieces and says what is wrong with the chosen one', () => {
  it('lists only top-level categories with pieces, marks a hidden or short one, and explains the rules', async () => {
    mockApi({
      'GET /home-sections': { body: homeData({ spotlight: { categoryId: 4, productIds: [], products: [], current: { categoryId: 3, name: 'Coats', count: 9, source: 'fallback' } } }) } as never,
      'GET /home-sections/categories-brief': {
        body: { items: [cat(3, 'Coats'), cat(4, 'Shirts', { isVisible: false, inStock: 2 }), cat(5, 'Empty', { published: 0, inStock: 0 }), cat(6, 'Parkas', { parentId: 3 })] },
      },
    } as Routes);
    renderRoute(<HomeEditor canEdit />, { me: EDITOR, client: makeClient(EDITOR) });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Spotlight' }));
    const dialog = await screen.findByRole('dialog', { name: 'Spotlight' });
    await userEvent.click(await within(dialog).findByRole('combobox', { name: 'Category' }));
    expect(await screen.findByRole('option', { name: /Coats · 9 in stock/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Shirts · 2 in stock · hidden/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Empty/ })).toBeNull();
    expect(screen.queryByRole('option', { name: /Parkas/ })).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(within(dialog).getByText(/“Shirts” is hidden, so the store shows another category instead/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Your category cannot show right now, so the store shows another/)).toBeInTheDocument();
    expect(within(dialog).getByText(/at least 4 pieces in stock. Pieces in its sub-categories count/)).toBeInTheDocument();
  });
});

describe('P6.11 link notes', () => {
  it('normalises and describes the same way as the API', () => {
    expect(normalizeLink('c/jackets')).toBe('/c/jackets');
    expect(normalizeLink('www.example.com')).toBe('https://www.example.com');
    expect(normalizeLink('wa.me/96170123456')).toBe('https://wa.me/96170123456');
    expect(normalizeLink('javascript:alert(1)')).toBeNull();
    expect(normalizeLink('//evil.example')).toBeNull();
    expect(describeLink('')).toBeNull();
    expect(describeLink('/c/jackets')).toEqual({ tone: 'info', text: 'Opens the store page /c/jackets' });
    expect(describeLink('c/jackets')!.text).toBe('Opens the store page /c/jackets (saved as /c/jackets)');
    expect(describeLink('www.example.com')!.text).toBe('Opens outside the store (saved as https://www.example.com)');
    expect(describeLink('tel:+96170123456')!.text).toContain('Opens outside the store');
    expect(describeLink('nonsense words')!.tone).toBe('danger');
  });
});

void empty;
