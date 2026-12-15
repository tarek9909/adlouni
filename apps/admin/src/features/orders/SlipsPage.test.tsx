import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { makeClient, mockMedia } from '../../test-utils.tsx';
import SlipsPage from './SlipsPage.tsx';

const slip = (id: number) => ({ id, number: `ADL-${id}`, name: 'N', phone: 'p', address: 'a', street: 's', building: 'b', floor: '1', reference_point: null, note: null, placed_at: '2026-12-10T10:00:00.000Z', area: 'Saida', cashToCollect: '$10', items: [] });

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

describe('packing slips (P4.15)', () => {
  it('with 140 orders chosen prints the first 100 and says so, with a button for the next 40', async () => {
    const all = Array.from({ length: 140 }, (_, i) => i + 1);
    let asked = '';
    mockApi({ 'GET /orders/slips/print': ({ url }) => { asked = new URL(url, 'http://x').searchParams.get('ids') ?? ''; return { body: { store: 'Adlouni', slips: asked.split(',').map(Number).map(slip) } }; } });
    renderRoute(<SlipsPage />, { route: `/orders/print?ids=${all.join(',')}`, client: makeClient() });
    expect(await screen.findByText('First 100 of 140: print these, then open the next 40.')).toBeInTheDocument();
    expect(asked.split(',')).toHaveLength(100);
    await userEvent.click(screen.getByRole('button', { name: 'Next 40' }));
    expect(await screen.findByText('Last 40 of 140 (batch 2).')).toBeInTheDocument();
    await waitFor(() => expect(asked.split(',')).toHaveLength(40));
    expect(asked.split(',')[0]).toBe('101');
  });

  it('an empty answer says none were found and offers no Print button', async () => {
    mockApi({ 'GET /orders/slips/print': { body: { store: 'Adlouni', slips: [] } } });
    renderRoute(<SlipsPage />, { route: '/orders/print?ids=5,6', client: makeClient() });
    expect(await screen.findByText('None of these orders were found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Print' })).not.toBeInTheDocument();
  });

  it('up to 100 orders show no batch warning', async () => {
    mockApi({ 'GET /orders/slips/print': { body: { store: 'Adlouni', slips: [slip(1), slip(2)] } } });
    renderRoute(<SlipsPage />, { route: '/orders/print?ids=1,2', client: makeClient() });
    expect(await screen.findByRole('button', { name: 'Print' })).toBeInTheDocument();
    expect(screen.queryByText(/First \d+ of/)).not.toBeInTheDocument();
  });
});
