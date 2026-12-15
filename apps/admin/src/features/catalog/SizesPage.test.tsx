import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import type { SizeSet } from '../../domain/catalog.ts';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { makeClient, mockMedia } from '../../test-utils.tsx';
import SizesPage, { reorderSizeSet } from './SizesPage.tsx';

const set = (id: number, name: string, labels: string[]): SizeSet => ({ id, name, updated_at: '2026-12-01T10:00:00.000Z', sizes: labels.map((label, i) => ({ id: id * 100 + i, size_set_id: id, label, sort_order: i + 1 })) });

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

describe('a failed size reorder is rolled back (P3.9)', () => {
  it('puts the old order back in the cache when the server refuses', async () => {
    const qc = new QueryClient();
    const clothing = set(1, 'Clothing', ['S', 'M', 'L']);
    qc.setQueryData(qk.sizeSets, [clothing]);
    const reversed = [...clothing.sizes].reverse();
    let during: string[] = [];
    await reorderSizeSet(qc, clothing, reversed, async () => {
      during = qc.getQueryData<SizeSet[]>(qk.sizeSets)![0]!.sizes.map((s) => s.label);
      return undefined; // useAction's answer for a failed request
    });
    expect(during).toEqual(['L', 'M', 'S']); // shown at once
    expect(qc.getQueryData<SizeSet[]>(qk.sizeSets)![0]!.sizes.map((s) => s.label)).toEqual(['S', 'M', 'L']);
  });

  it('keeps the new order when the server accepts it', async () => {
    const qc = new QueryClient();
    const clothing = set(1, 'Clothing', ['S', 'M', 'L']);
    qc.setQueryData(qk.sizeSets, [clothing]);
    await reorderSizeSet(qc, clothing, [...clothing.sizes].reverse(), async () => ({}));
    expect(qc.getQueryData<SizeSet[]>(qk.sizeSets)![0]!.sizes.map((s) => s.label)).toEqual(['L', 'M', 'S']);
  });
});

describe('the Sizes page states (P3.10)', () => {
  it('shows an error with Retry when the size sets cannot be loaded, not a skeleton forever', async () => {
    let calls = 0;
    mockApi({
      'GET /size-sets': () => (++calls === 1 ? { status: 500, body: { error: { code: 'server_error', message: 'The database is busy.' } } } : { status: 200, body: { items: [set(1, 'Clothing', ['S'])] } }),
      'GET /size-charts': { body: { items: [] } },
    });
    renderRoute(<SizesPage />, { client: makeClient() });
    expect(await screen.findByText('This could not be loaded')).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'Try again' })[0]!);
    expect(await screen.findByText('Clothing')).toBeInTheDocument();
    void ApiError;
  });

  it('shows an empty state with "Create a size set" when there are none', async () => {
    mockApi({ 'GET /size-sets': { body: { items: [] } }, 'GET /size-charts': { body: { items: [] } } });
    renderRoute(<SizesPage />, { client: makeClient() });
    expect(await screen.findByText('No size sets yet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create a size set' }));
    expect(await screen.findByRole('dialog', { name: 'New size set' })).toBeInTheDocument();
  });

  it('a chart list that fails to load says so', async () => {
    mockApi({ 'GET /size-sets': { body: { items: [set(1, 'Clothing', ['S'])] } }, 'GET /size-charts': { status: 500, body: { error: { code: 'server_error', message: 'x' } } } });
    renderRoute(<SizesPage />, { client: makeClient() });
    expect(await screen.findByText('This could not be loaded')).toBeInTheDocument();
  });
});

describe('delete buttons (P9.1)', () => {
  it('delete a size, a set and a chart, each after a confirm', async () => {
    const chart = { id: 7, name: 'Hoodies', table_json: { columns: ['Chest'], rows: [{ size: 'S', values: ['50'] }] }, notes: null, updated_at: '2026-12-01T10:00:00.000Z' };
    const api = mockApi({
      'GET /size-sets': { body: { items: [set(1, 'Clothing', ['S', 'M'])] } },
      'GET /size-charts': { body: { items: [chart] } },
      'DELETE /size-sets/1/sizes/101': { body: set(1, 'Clothing', ['S']) },
      'DELETE /size-sets/1': { status: 204 },
      'DELETE /size-charts/7': { status: 204 },
    });
    renderRoute(<SizesPage />, { client: makeClient() });
    await userEvent.click(await screen.findByRole('button', { name: 'Delete M' }));
    expect(api.count('DELETE /size-sets/1/sizes/101')).toBe(0);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete size' }));
    await waitFor(() => expect(api.count('DELETE /size-sets/1/sizes/101')).toBe(1));

    await userEvent.click(await screen.findByRole('button', { name: 'Delete Clothing' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete size set' }));
    await waitFor(() => expect(api.count('DELETE /size-sets/1')).toBe(1));

    await userEvent.click(await screen.findByRole('button', { name: 'Delete Hoodies' }));
    const dlg = await screen.findByRole('alertdialog').catch(() => screen.getByRole('dialog'));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete chart' }));
    await waitFor(() => expect(api.count('DELETE /size-charts/7')).toBe(1));
  });
});
