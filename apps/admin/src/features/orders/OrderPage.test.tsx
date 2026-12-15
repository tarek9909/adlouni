import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { makeClient, mockMedia } from '../../test-utils.tsx';
import OrderPage from './OrderPage.tsx';
import { item, orderDetail } from './testFixtures.ts';
import type { OrderDetail } from './types.ts';

const code = (over: Partial<OrderDetail['rewardCodes'][number]> = {}) => ({ id: 9, code: 'THX-AB12', kind: 'percent' as const, value: 10, expires_at: '2027-03-01T00:00:00.000Z', sent_at: null, used_count: 0, status: 'active', ...over });

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('open', vi.fn(() => ({ location: { href: '' }, close: vi.fn() })));
});

function page(order: OrderDetail, routes: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({ 'GET /orders/7': { body: order }, ...routes });
  renderRoute(<OrderPage />, { path: '/orders/:id', route: '/orders/7', client: makeClient() });
  return api;
}

describe('order page: loyalty codes (P4.7, P4.8)', () => {
  it('shows Sent after sending, from the order as the server returns it', async () => {
    let sent = false;
    const api = page(orderDetail({ status: 'delivered', allowedMoves: [], rewardCodes: [code()] }), {
      'GET /orders/7': () => ({ body: orderDetail({ status: 'delivered', allowedMoves: [], rewardCodes: [code({ sent_at: sent ? new Date().toISOString() : null })] }) }),
      'POST /codes/9/send': () => {
        sent = true;
        return { body: { url: 'https://wa.me/x', message: 'hi' } };
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Send on WhatsApp' }));
    await waitFor(() => expect(api.count('POST /codes/9/send')).toBe(1));
    expect(await screen.findByText(/^Sent /)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Send again' })).toBeInTheDocument();
  });

  it('an expired or disabled code shows its status and has no Send or Email button', async () => {
    page(orderDetail({ status: 'delivered', allowedMoves: [], customer: { id: 3, name: 'R', phone: 'x', email: 'r@x.test', order_count: 1, delivered_count: 1, refused_count: 0, is_blocked: false }, rewardCodes: [code({ id: 1, code: 'OLD-1', status: 'expired' }), code({ id: 2, code: 'OFF-2', status: 'disabled' })] }));
    expect(await screen.findByText('OLD-1')).toBeInTheDocument();
    expect(screen.getByText('Expired')).toBeInTheDocument();
    expect(screen.getByText('Disabled')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send on WhatsApp|Send again/ })).not.toBeInTheDocument();
    const card = screen.getByText('Loyalty codes earned').closest('div')!.parentElement!;
    expect(within(card).queryByRole('button', { name: 'Email' })).not.toBeInTheDocument();
  });
});

describe('order page: returns (P1.5, P4.5)', () => {
  it('lists what each return took back, whether it went back in stock, and the refund', async () => {
    page(
      orderDetail({
        status: 'delivered',
        allowedMoves: [],
        items: [item({ id: 1, returnedQty: 1 })],
        returns: [
          {
            id: 1,
            kind: 'return',
            reason: 'too small',
            replacement_order_id: null,
            created_at: '2026-12-12T10:00:00.000Z',
            refund_cents: 3000,
            items: [{ order_item_id: 1, title: 'Linen Shirt', colour: 'Navy', size: 'M', qty: 1, restocked: true, backToStock: true, refund_cents: 3000 }],
          },
          { id: 2, kind: 'return', reason: null, replacement_order_id: null, created_at: '2026-12-13T10:00:00.000Z', refund_cents: 0, items: [{ order_item_id: 1, title: 'Wool Scarf', colour: null, size: 'One size', qty: 1, restocked: false, backToStock: false, refund_cents: 0 }] },
        ],
      }),
    );
    const card = (await screen.findByText('Returns and exchanges')).closest('div')!.parentElement!;
    expect(within(card).getByText('Refunded $30')).toBeInTheDocument();
    expect(within(card).getByText(/1 × Linen Shirt/)).toBeInTheDocument();
    expect(within(card).getByText('back in stock')).toBeInTheDocument();
    expect(within(card).getByText('not restocked')).toBeInTheDocument();
  });

  it('a delivered order has no Return or Cancel move (only "Return or exchange")', async () => {
    page(orderDetail({ status: 'delivered', allowedMoves: [] }));
    expect(await screen.findByRole('button', { name: /Return or exchange/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mark returned/ })).not.toBeInTheDocument();
  });
});
