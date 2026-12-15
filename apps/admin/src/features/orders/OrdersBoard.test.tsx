import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { makeClient, mockMedia } from '../../test-utils.tsx';
import { orderDetail } from './testFixtures.ts';
import { OrdersBoard } from './OrdersBoard.tsx';
import { etagOfRow } from './types.ts';

const UPDATED = '2026-12-10T11:00:00.000Z';
const shipped = { id: 7, number: 'ADL-1007', name: 'Rana Haddad', phone: '+96170123456', status: 'shipped', total_cents: 6200, placed_at: '2026-12-10T10:00:00.000Z', updated_at: UPDATED, item_count: 2, thumbs: [] };

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

function board(routes: Parameters<typeof mockApi>[0]) {
  const api = mockApi({
    'GET /orders': ({ url }) => ({ body: { items: new URL(url, 'http://x').searchParams.get('status') === 'shipped' ? [shipped] : [], nextCursor: null } }),
    ...routes,
  });
  renderRoute(
    <>
      <OrdersBoard query={{}} canEdit />
      <Toaster />
    </>,
    { client: makeClient() },
  );
  return api;
}

async function moveRefused() {
  await userEvent.click(await screen.findByRole('button', { name: 'Move ADL-1007' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Mark refused' }));
  const dlg = await screen.findByRole('dialog');
  await userEvent.type(within(dlg).getByRole('textbox'), 'not home');
  await userEvent.click(within(dlg).getByRole('button', { name: 'Mark refused' }));
}

describe('orders board: moving a card (P4.2, P4.3)', () => {
  it('sends the card\'s ETag with the move', async () => {
    const api = board({ 'POST /orders/7/status': { body: { order: orderDetail({ status: 'refused' }), issuedCodes: [], suggestBlock: false } } });
    await moveRefused();
    await waitFor(() => expect(api.count('POST /orders/7/status')).toBe(1));
    const call = api.calls.find((c) => c.key === 'POST /orders/7/status')!;
    expect((call.init!.headers as Record<string, string>)['If-Match']).toBe(etagOfRow(UPDATED));
  });

  it('a stale move says "This order changed. Refreshed." and loads the board again', async () => {
    const api = board({ 'POST /orders/7/status': { status: 409, body: { error: { code: 'stale_record', message: 'This order was changed by someone else. Reload to see the latest version.' } } } });
    await moveRefused();
    expect(await screen.findByText('This order changed. Refreshed.')).toBeInTheDocument();
    await waitFor(() => expect(api.count('GET /orders')).toBeGreaterThan(5)); // five columns, then refetched
  });

  it('marking a parcel refused at the refusal limit offers to block the customer', async () => {
    board({ 'POST /orders/7/status': { body: { order: orderDetail({ status: 'refused', customer: { id: 3, name: 'Rana Haddad', phone: 'x', email: null, order_count: 4, delivered_count: 0, refused_count: 3, is_blocked: false } }), issuedCodes: [], suggestBlock: true } } });
    await moveRefused();
    expect(await screen.findByText('Block Rana Haddad?')).toBeInTheDocument();
    expect(screen.getByText(/refused 3 orders/)).toBeInTheDocument();
  });

  it('no prompt when the customer is not at the limit', async () => {
    const api = board({ 'POST /orders/7/status': { body: { order: orderDetail({ status: 'refused' }), issuedCodes: [], suggestBlock: false } } });
    await moveRefused();
    await waitFor(() => expect(api.count('POST /orders/7/status')).toBe(1));
    expect(screen.queryByText(/^Block /)).not.toBeInTheDocument();
  });
});
