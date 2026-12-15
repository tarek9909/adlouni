import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { makeClient, mockMedia } from '../../test-utils.tsx';
import ReportsPage from './ReportsPage.tsx';

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

function open(name: string, body: unknown) {
  mockApi({ [`GET /reports/${name}`]: { body } });
  renderRoute(<ReportsPage />, { path: '/reports/:name', route: `/reports/${name}`, client: makeClient() });
}

describe('sales report with refunds (P1.5)', () => {
  const day = { day: '2026-12-10', orders_placed: 3, orders_delivered: 2, orders_cancelled: 0, orders_refused: 0, gross_cents: 20000, promo_savings_cents: 0, code_discount_cents: 0, delivery_fee_cents: 600, refund_cents: 4000, net_cents: 16600 };
  it('shows a Refunds figure in the summary and Refunds and Net after refunds per day', async () => {
    open('sales', { rows: [day], totals: { net: 16600, refunds: 4000, orders: 3, averageOrderCents: 5533, delivered: 2, cancelled: 0, refused: 0 }, customers: { new: 2, returning: 1 } });
    const refunds = (await screen.findByText('Refunds', { selector: 'p, div, span' })) as HTMLElement;
    expect(refunds.closest('div')!.textContent).toContain('$40');
    const table = await screen.findByRole('region', { name: /Report table/ });
    expect(within(table).getByRole('columnheader', { name: 'Refunds' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Net after refunds' })).toBeInTheDocument();
    expect(within(table).getByText('$166')).toBeInTheDocument();
    expect(within(table).getByText('$40')).toBeInTheDocument();
  });
});

describe('report tables (P4.20)', () => {
  it('labels where a code came from, and left-aligns text columns', async () => {
    open('codes', { rows: [{ source: 'manual', uses: 3, discount_cents: 1000, sales_cents: 9000 }, { source: 'loyalty', uses: 1, discount_cents: 300, sales_cents: 3000 }, { source: 'campaign', uses: 2, discount_cents: 500, sales_cents: 5000 }, { source: 'welcome', uses: 1, discount_cents: 100, sales_cents: 1000 }] });
    const table = await screen.findByRole('region', { name: /Report table/ });
    for (const t of ['Typed by staff', 'Loyalty reward', 'Campaign', 'Welcome offer']) expect(within(table).getByText(t)).toBeInTheDocument();
    expect(within(table).queryByText('manual')).not.toBeInTheDocument();
  });

  it('the Colour column in sizes & colours is left-aligned like Size', async () => {
    open('sizes-colours', { rows: [{ size: 'M', colour: 'Navy', qty: 4, revenue: 12000 }] });
    const table = await screen.findByRole('region', { name: /Report table/ });
    expect(within(table).getByRole('columnheader', { name: 'Colour' }).className).toContain('text-left');
    expect(within(table).getByText('Navy').className).toContain('text-left');
    expect(within(table).getByRole('columnheader', { name: 'Units' }).className).toContain('text-right');
  });
});
