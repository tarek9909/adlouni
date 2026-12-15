import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { makeClient, mockMedia } from '../../test-utils.tsx';
import { leftToReturn, mergeReplacement, ReturnDialog } from './ReturnDialog.tsx';
import { item, orderDetail } from './testFixtures.ts';

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

const order = orderDetail({ status: 'delivered', items: [item({ id: 1, qty: 3, returnedQty: 2 }), item({ id: 2, title_snapshot: 'Wool Scarf', qty: 1, returnedQty: 1 })] });

function open(routes = {}) {
  const api = mockApi(routes);
  renderRoute(<ReturnDialog order={order} onClose={vi.fn()} />, { client: makeClient() });
  return api;
}

describe('return dialog: what is left to return (P1.7)', () => {
  it('leftToReturn is ordered minus returned', () => {
    expect(leftToReturn({ qty: 3, returnedQty: 2 })).toBe(1);
    expect(leftToReturn({ qty: 3 })).toBe(3);
    expect(leftToReturn({ qty: 1, returnedQty: 4 })).toBe(0);
  });

  it('says how many are already returned, stops the quantity at what is left, and locks a fully returned line', async () => {
    open();
    expect(await screen.findByText(/2 already returned/)).toBeInTheDocument();
    const qty = screen.getByLabelText('Quantity returned of Linen Shirt');
    await userEvent.type(qty, '9');
    expect(qty).toHaveValue('1'); // 3 ordered - 2 returned
    expect(screen.getByLabelText('Quantity returned of Wool Scarf')).toBeDisabled();
  });

  it('sends only what is left, and shows the API message inside the dialog when the server refuses', async () => {
    const api = open({ 'POST /orders/7/returns': { status: 422, body: { error: { code: 'too_many', message: 'You cannot return more than was ordered.' } } } });
    await userEvent.type(await screen.findByLabelText('Quantity returned of Linen Shirt'), '1');
    await userEvent.click(screen.getByRole('button', { name: 'Record return' }));
    await waitFor(() => expect(api.count('POST /orders/7/returns')).toBe(1));
    expect(JSON.parse(String(api.calls[0]!.init!.body)).items).toEqual([{ orderItemId: 1, qty: 1, restock: true }]);
    const alert = await screen.findAllByText('You cannot return more than was ordered.');
    expect(alert.length).toBeGreaterThan(0);
    expect(within(screen.getByRole('dialog')).getByText('You cannot return more than was ordered.')).toBeInTheDocument();
  });
});

describe('return dialog: the same replacement twice (P4.4)', () => {
  const p = (qty: number, sizeId = 2) => ({ productId: 9, colourId: 1, sizeId, qty, title: 'Shirt', colour: 'Navy', size: 'L', priceCents: 3000 });
  it('merges lines for the same product, colour and size', () => {
    const merged = mergeReplacement([p(1)], p(2));
    expect(merged).toHaveLength(1);
    expect(merged[0]!.qty).toBe(3);
  });
  it('keeps a different size as its own line, and caps a line at 100', () => {
    expect(mergeReplacement([p(1)], p(1, 3))).toHaveLength(2);
    expect(mergeReplacement([p(99)], p(5))[0]!.qty).toBe(100);
  });
});
