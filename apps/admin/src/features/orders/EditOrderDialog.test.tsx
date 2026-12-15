import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { makeClient, mockMedia } from '../../test-utils.tsx';
import { editSuccessText } from './actions.ts';
import { EditOrderDialog } from './EditOrderDialog.tsx';
import { item, orderDetail } from './testFixtures.ts';

const lines = [item({ id: 1, title_snapshot: 'Linen Shirt' }), item({ id: 2, product_id: 6, colour_id: null, colour_snapshot: 'Teal', title_snapshot: 'Old Polo', qty: 1, unit_price_cents: 2500, line_total_cents: 2500 })];

function open(order = orderDetail({ items: lines, code: 'SAVE10', code_id: 4, code_discount_cents: 800, total_cents: 5200 }), extra: Parameters<typeof mockApi>[0] = {}) {
  const client = makeClient();
  client.setQueryData(['store-config'], { store: { name: 'x', whatsappNumber: '', currency: 'USD', contactEmail: '' }, freeDeliveryThresholdCents: null, categories: [], deliveryAreas: [{ id: 1, name: 'Saida', fee_cents: 200 }] });
  const api = mockApi({
    'PATCH /orders/7': ({ init }) => {
      const b = JSON.parse(String(init?.body));
      if (b.dryRun) return { body: { dryRun: true, previousTotalCents: 5200, subtotalCents: 6000, deliveryFeeCents: 200, codeDiscountCents: 0, totalCents: 6200, codeRemoved: { code: 'SAVE10', reasonCode: 'expired', reason: 'This code has expired.' }, keptLineIds: [1, 2] } };
      return { body: { ...order, codeRemoved: { code: 'SAVE10', reasonCode: 'expired', reason: 'This code has expired.' } } };
    },
    ...extra,
  });
  const onClose = vi.fn();
  renderRoute(<EditOrderDialog order={order} etag='W/"1"' onClose={onClose} />, { client });
  return { api, onClose };
}

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

const sent = (api: ReturnType<typeof mockApi>, dry: boolean) =>
  api.calls.filter((c) => c.key === 'PATCH /orders/7').map((c) => JSON.parse(String(c.init!.body))).filter((b) => !!b.dryRun === dry);

describe('edit order: a line that cannot be re-priced (P1.8)', () => {
  it('is shown read-only with the stay-as-it-is text and a Remove button', async () => {
    open();
    const row = (await screen.findByTestId('fixed-line')) as HTMLElement;
    expect(within(row).getByText(/Old Polo/)).toBeInTheDocument();
    expect(within(row).getByText(/This line stays as it is unless you remove it\./)).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Remove' })).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'One more' })).not.toBeInTheDocument();
  });

  it('is never sent in items; the other lines go by orderItemId; Remove sends its id in remove', async () => {
    const { api } = open();
    await userEvent.click(await screen.findByRole('button', { name: 'One more' }));
    await userEvent.click(within(screen.getByTestId('fixed-line')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(sent(api, true).length).toBeGreaterThan(0));
    await screen.findByText(/Cash to collect/);
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(sent(api, false)).toHaveLength(1));
    const body = sent(api, false)[0];
    expect(body.items).toEqual([{ orderItemId: 1, productId: 5, colourId: 10, sizeId: 1, qty: 3 }]);
    expect(body.remove).toEqual([2]);
  });

  it('removing only the orphan line sends just remove, no items', async () => {
    const { api } = open();
    await userEvent.click(await within(await screen.findByTestId('fixed-line')).findByRole('button', { name: 'Remove' }));
    await screen.findByText(/Cash to collect/);
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(sent(api, false)).toHaveLength(1));
    expect(sent(api, false)[0]).toEqual({ remove: [2] });
  });
});

describe('edit order: preview before saving (P1.9)', () => {
  it('says the code will be removed and the cash change, before Save is pressed', async () => {
    const { api } = open();
    await userEvent.click(await screen.findByRole('button', { name: 'One more' }));
    expect(await screen.findByText(/Code SAVE10 will be removed: This code has expired\. Cash to collect: \$52 → \$62/)).toBeInTheDocument();
    expect(sent(api, false)).toHaveLength(0); // nothing saved yet
    expect(sent(api, true)[0]).toMatchObject({ dryRun: true, items: [{ orderItemId: 1, qty: 3 }] });
  });

  it('the toast after saving repeats which code was removed', () => {
    expect(editSuccessText({ codeRemoved: { code: 'SAVE10', reason: 'This code has expired.', reasonCode: 'expired' } })).toBe('Order updated. Code SAVE10 was removed: This code has expired.');
    expect(editSuccessText({ codeRemoved: null })).toBe('Order updated');
  });

  it('shows the API message inside the dialog when saving fails', async () => {
    const { api } = open(undefined, {
      'PATCH /orders/7': ({ init }) => (JSON.parse(String(init?.body)).dryRun ? { body: { dryRun: true, previousTotalCents: 5200, subtotalCents: 6000, deliveryFeeCents: 200, codeDiscountCents: 0, totalCents: 6200, codeRemoved: null, keptLineIds: [1, 2] } } : { status: 422, body: { error: { code: 'orphan_line', message: 'That item can no longer be changed: leave it as it is, or remove it.' } } }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'One more' }));
    await screen.findByText(/Cash to collect: \$52 → \$62/);
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(sent(api, false)).toHaveLength(1));
    expect((await screen.findAllByText(/can no longer be changed/)).length).toBeGreaterThan(0);
  });
});
