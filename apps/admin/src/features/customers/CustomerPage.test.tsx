import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { makeClient, mockMedia } from '../../test-utils.tsx';
import CustomerPage from './CustomerPage.tsx';

const customer = {
  id: 3, name: 'Rana Haddad', phone: '+96170123456', email: null, email_opt_out_at: null, order_count: 2, delivered_count: 1, refused_count: 0, total_spent_cents: 6000,
  first_order_at: '2026-10-01T10:00:00.000Z', last_order_at: '2026-12-01T10:00:00.000Z', is_blocked: false, block_reason: null, blocked_at: null, addresses: [],
  orders: [{ id: 7, number: 'ADL-1007', status: 'delivered', total_cents: 6200, placed_at: '2026-12-01T10:00:00.000Z' }],
  codes: [
    { id: 1, code: 'OLD-1', kind: 'percent', value: 10, status: 'expired', used_count: 0, expires_at: '2026-11-01T00:00:00.000Z', sent_at: null, source: 'loyalty' },
    { id: 2, code: 'OFF-2', kind: 'percent', value: 10, status: 'disabled', used_count: 0, expires_at: '2027-11-01T00:00:00.000Z', sent_at: null, source: 'loyalty' },
  ],
};

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

describe('customer page', () => {
  it('Extend on an expired code sends a future expiry (P4.9); a disabled code has no Extend (P4.8)', async () => {
    const api = mockApi({ 'GET /customers/3': { body: customer }, 'PATCH /codes/1': { body: { ...customer.codes[0], status: 'active' } } });
    renderRoute(<CustomerPage />, { path: '/customers/:id', route: '/customers/3', client: makeClient() });
    await screen.findByText('OLD-1');
    expect(screen.getByText('Expired')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Extend' })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Extend' }));
    const dlg = await screen.findByRole('dialog');
    await userEvent.click(Array.from(dlg.querySelectorAll('button')).find((b) => b.textContent === 'Extend')!);
    await waitFor(() => expect(api.count('PATCH /codes/1')).toBe(1));
    expect(Date.parse(JSON.parse(String(api.calls.find((c) => c.key === 'PATCH /codes/1')!.init!.body)).expiresAt)).toBeGreaterThan(Date.now());
  });

  it('an order row has two lines below sm: the date drops under the number, status and total (P4.19)', async () => {
    mockApi({ 'GET /customers/3': { body: customer } });
    renderRoute(<CustomerPage />, { path: '/customers/:id', route: '/customers/3', client: makeClient() });
    const link = (await screen.findByText('ADL-1007')).closest('a')!;
    expect(link.className).toContain('flex-wrap');
    const date = link.querySelector('span.basis-full');
    expect(date).not.toBeNull();
    expect(date!.className).toContain('sm:basis-auto');
  });
});
