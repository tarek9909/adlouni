import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '../../auth/session.ts';
import { qk } from '../../data/keys.ts';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { makeClient, mockMedia, OWNER_ME } from '../../test-utils.tsx';
import PromotionPage from './PromotionPage.tsx';
import { changedBody, DEFAULT_VALUE, type PromotionDetail } from './shared.ts';

const promo = (over: Partial<PromotionDetail> = {}): PromotionDetail => ({
  id: 3,
  name: 'Winter sale',
  kind: 'percent',
  value: 20,
  min_order_cents: null,
  target: 'store',
  starts_at: '2026-12-01T10:00:00.000Z',
  ends_at: null,
  is_paused: false,
  status: 'running',
  updated_at: '2026-12-10T10:00:00.000Z',
  products: [],
  categories: [],
  ...over,
});

const VIEWER: Me = { ...OWNER_ME, id: 2, role: 'staff', permissions: { promotions: 'view' } } as Me;

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
});

function open(p: PromotionDetail, routes: Parameters<typeof mockApi>[0] = {}, route = `/promotions/${p.id}`) {
  const client = makeClient();
  client.setQueryData(qk.categories, []);
  const api = mockApi({ 'GET /promotions/3': { body: p }, 'POST /promotions/preview': { body: { productCount: null, example: null } }, ...routes });
  client.setQueryData(qk.promotions.detail(p.id), { data: p, etag: `W/"${Date.parse(p.updated_at)}"` });
  renderRoute(<PromotionPage />, { path: '/promotions/:id', route, client });
  return { api, client };
}

describe('promotion page: End now, then edit (P4.1)', () => {
  it('rename and Save after End now does not send the dates, so the promotion stays ended', async () => {
    const ended = promo({ status: 'ended', ends_at: '2026-12-14T10:00:00.000Z', updated_at: '2026-12-14T10:00:00.000Z' });
    const renamed = { ...ended, name: 'Winter sale (over)', updated_at: '2026-12-14T10:05:00.000Z' };
    const { api } = open(promo(), { 'POST /promotions/3/end': { body: ended }, 'PATCH /promotions/3': { body: renamed } });
    await userEvent.click(await screen.findByRole('button', { name: 'End now' }));
    await userEvent.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'End now' }));
    await waitFor(() => expect(api.count('POST /promotions/3/end')).toBe(1));
    expect(await screen.findByText(/This promotion has ended/)).toBeInTheDocument();
    // the form now shows the end date it was given (it is not "No end date" any more)
    expect(screen.getByLabelText('Ends')).toBeInTheDocument();
    const name = screen.getByLabelText(/^Name/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Winter sale (over)');
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.count('PATCH /promotions/3')).toBe(1));
    const body = JSON.parse(String(api.calls.find((c) => c.key === 'PATCH /promotions/3')!.init!.body));
    expect(body).toEqual({ name: 'Winter sale (over)' });
    expect(await screen.findByText(/This promotion has ended/)).toBeInTheDocument();
  });

  it('Pause also resets the form from the reply', async () => {
    const paused = promo({ status: 'paused', is_paused: true, updated_at: '2026-12-11T10:00:00.000Z' });
    const { api } = open(promo(), { 'POST /promotions/3/pause': { body: paused } });
    await userEvent.click(await screen.findByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(api.count('POST /promotions/3/pause')).toBe(1));
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('changedBody sends only the fields that changed', () => {
    const body = { name: 'A', kind: 'percent' as const, value: 20, minOrderCents: null, target: 'store' as const, productIds: [], categoryIds: [], startsAt: '2026-12-01T10:00:00.000Z', endsAt: null };
    expect(changedBody(body, ['name'])).toEqual({ name: 'A' });
    expect(changedBody(body, ['noEnd'])).toEqual({ endsAt: null });
    expect(changedBody(body, ['startsAt', 'value'])).toEqual({ startsAt: body.startsAt, kind: 'percent', value: 20, minOrderCents: null });
    expect(changedBody(body, ['products'])).toEqual({ target: 'store', productIds: [], categoryIds: [] });
  });
});

describe('promotion page: switching the type (P4.17)', () => {
  it('resets the value to the new type\'s default instead of keeping the number', async () => {
    open(promo({ value: 35 }));
    expect(await screen.findByLabelText('Percent off')).toHaveValue('35');
    await userEvent.click(screen.getByRole('radio', { name: 'Amount per item' }));
    expect(await screen.findByLabelText('Amount off each item')).toHaveValue(String(DEFAULT_VALUE.fixed / 100));
    await userEvent.click(screen.getByRole('radio', { name: 'Percent' }));
    expect(await screen.findByLabelText('Percent off')).toHaveValue(String(DEFAULT_VALUE.percent));
  });
});

describe('promotion page: items that would be free (P4.16)', () => {
  it('shows the preview\'s free products and the cheapest, and the save warning', async () => {
    const warning = '$5 off each item is as much as the cheapest product (Sock, $5): it would be free.';
    open(promo({ kind: 'fixed', value: 500 }), {
      'POST /promotions/preview': { body: { productCount: 4, example: { sentence: 'Customers pay $0 instead of $5 on Sock' }, freeCount: 2, freeProducts: ['Sock', 'Tie'], cheapest: { title: 'Sock', priceCents: 500 }, warning } },
      'PATCH /promotions/3': { body: { ...promo({ kind: 'fixed', value: 600, updated_at: '2026-12-11T10:00:00.000Z' }), warning } },
    });
    expect(await screen.findByText(/2 products would be free: Sock, Tie\./)).toBeInTheDocument();
    expect(screen.getByText(/The cheapest in this offer is Sock at \$5/)).toBeInTheDocument();
    const amount = screen.getByLabelText('Amount off each item');
    await userEvent.clear(amount);
    await userEvent.type(amount, '6');
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Saved\. \$5 off each item is as much as the cheapest product/)).toBeInTheDocument();
  });
});

describe('promotion page: viewers (P4.18)', () => {
  it('a viewer opening /promotions/new goes back to the list with a message', async () => {
    const client = makeClient(VIEWER);
    mockApi({});
    const { router } = renderRoute(
      <>
        <PromotionPage />
        <Toaster />
      </>,
      { path: '*', route: '/promotions/new', client },
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/promotions'));
    expect(await screen.findByText('You can view promotions but not create them.')).toBeInTheDocument();
  });
});
