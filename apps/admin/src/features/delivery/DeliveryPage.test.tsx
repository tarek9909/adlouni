import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { makeClient, mockMedia } from '../../test-utils.tsx';
import DeliveryPage from './DeliveryPage.tsx';

const areas = [{ id: 1, name: 'Saida', fee_cents: 200, is_active: true, sort_order: 1 }];

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

describe('delivery area switch (P4.20)', () => {
  it('flips at once, shows it is saving, and stays flipped when the save works', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    mockApi({ 'GET /delivery-areas': { body: { items: areas } }, 'PATCH /delivery-areas/1': async () => { await gate; return { body: { ...areas[0], is_active: false } }; } });
    renderRoute(<DeliveryPage />, { client: makeClient() });
    const sw = await screen.findByRole('switch', { name: 'Saida active' });
    expect(sw).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(sw);
    expect(screen.getByRole('switch', { name: 'Saida active' })).toHaveAttribute('aria-checked', 'false'); // before the server answered
    expect(screen.getByText('Saving…')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Saida active' })).toBeDisabled();
    release();
    await waitFor(() => expect(screen.queryByText('Saving…')).not.toBeInTheDocument());
  });

  it('goes back when the save fails', async () => {
    mockApi({ 'GET /delivery-areas': { body: { items: areas } }, 'PATCH /delivery-areas/1': { status: 500, body: { error: { code: 'server_error', message: 'boom' } } } });
    renderRoute(<DeliveryPage />, { client: makeClient() });
    await userEvent.click(await screen.findByRole('switch', { name: 'Saida active' }));
    await waitFor(() => expect(screen.queryByText('Saving…')).not.toBeInTheDocument());
    expect(screen.getByRole('switch', { name: 'Saida active' })).toHaveAttribute('aria-checked', 'true');
  });
});
