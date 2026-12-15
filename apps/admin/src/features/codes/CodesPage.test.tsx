import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { qk } from '../../data/keys.ts';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { makeClient, mockMedia } from '../../test-utils.tsx';
import CodesPage, { toBase, type FormV } from './CodesPage.tsx';

const row = (id: number, code: string, status: 'active' | 'disabled' | 'expired', over = {}) => ({
  id, code, kind: 'percent', value: 10, min_order_cents: null, used_count: 0, max_uses: null, expires_at: '2026-11-01T00:00:00.000Z', phone: '+96170123456', source: 'loyalty', status, sent_at: null, created_at: '2026-10-01T00:00:00.000Z', customer_name: 'Rana', customer_email: 'r@x.test', email_opt_out_at: null, ...over,
});

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

function open(rows: ReturnType<typeof row>[], routes: Parameters<typeof mockApi>[0] = {}) {
  const client = makeClient();
  client.setQueryData(qk.categories, []);
  const api = mockApi({ 'GET /codes': { body: { items: rows, nextCursor: null } }, ...routes });
  renderRoute(<CodesPage />, { client });
  return api;
}

describe('codes page: expired and disabled codes (P4.8)', () => {
  it('shows the status, with no Send button and no send or email in the menu for an expired code', async () => {
    open([row(1, 'GOOD-1', 'active'), row(2, 'OLD-2', 'expired'), row(3, 'OFF-3', 'disabled')]);
    await screen.findByText('OLD-2');
    expect(screen.getByText('Expired')).toBeInTheDocument();
    expect(screen.getByText('Disabled')).toBeInTheDocument();
    // one Send button: the active, unsent personal code
    expect(screen.getAllByRole('button', { name: 'Send' })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Actions for OLD-2' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: /Send/ })).not.toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: /Extend/ })).toBeInTheDocument();
  });

  it('a disabled code cannot be extended (enable it first)', async () => {
    open([row(3, 'OFF-3', 'disabled')]);
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for OFF-3' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: /Extend/ })).not.toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Enable' })).toBeInTheDocument();
  });
});

describe('codes page: Extend (P4.9)', () => {
  it('sends a future expiresAt for an expired code', async () => {
    const api = open([row(2, 'OLD-2', 'expired')], { 'PATCH /codes/2': { body: { ...row(2, 'OLD-2', 'active') } } });
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for OLD-2' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Extend/ }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(/Extending it makes it active again/)).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Extend' }));
    await waitFor(() => expect(api.count('PATCH /codes/2')).toBe(1));
    const body = JSON.parse(String(api.calls.find((c) => c.key === 'PATCH /codes/2')!.init!.body));
    expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now());
  });
});

describe('codes form: free delivery ignores the category choice (P4.10)', () => {
  const base: FormV = { kind: 'free_delivery', value: 0, minOrderCents: null, appliesTo: 'categories', categoryIds: [], startsAt: '', expiresAt: '', maxUses: null, maxUsesPerPhone: 1 };
  it('a hidden "some categories" choice does not block creating a free delivery code', () => {
    const r = toBase(base);
    expect(typeof r).toBe('object');
    expect(r).toMatchObject({ kind: 'free_delivery', appliesTo: 'order', categoryIds: [] });
  });
  it('and chosen categories are dropped for it', () => {
    expect(toBase({ ...base, categoryIds: [1, 2] })).toMatchObject({ appliesTo: 'order', categoryIds: [] });
  });
  it('percent codes still need a category when "some categories" is chosen', () => {
    expect(toBase({ ...base, kind: 'percent', value: 10 })).toBe('Choose at least one category.');
  });
});
