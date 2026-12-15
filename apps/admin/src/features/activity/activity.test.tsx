import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../data/api.ts';
import { renderApp } from '../../test-utils.tsx';
import { actorLabel, ENTITIES, entityLabel, PERIODS, periodStart } from './activity.ts';
import ActivityPage from './ActivityPage.tsx';

afterEach(() => vi.restoreAllMocks());

describe('P5.1 activity helpers', () => {
  it('has every kind of record the API logs, with a singular label', () => {
    for (const k of ['assistant_connection', 'size', 'size_set', 'size_chart', 'category', 'promo_code', 'delivery_area', 'home_slide', 'page', 'loyalty_rule', 'staff', 'settings']) expect(ENTITIES[k], k).toBeTruthy();
    expect(entityLabel('category')).toBe('category'); // not "categorie"
    expect(entityLabel('size_set')).toBe('size set');
    expect(entityLabel('assistant_connection')).toBe('assistant connection');
    expect(entityLabel('brand_new_thing')).toBe('brand new thing');
    for (const [k, l] of Object.entries(ENTITIES)) expect(l.singular, k).not.toMatch(/ie$/);
  });
  it('says who the assistant acted for', () => {
    expect(actorLabel({ actor_type: 'assistant', actor_name: null, on_behalf_of_name: 'Rana' })).toBe('Assistant for Rana');
    expect(actorLabel({ actor_type: 'assistant', actor_name: null, on_behalf_of_name: null })).toBe('Assistant');
    expect(actorLabel({ actor_type: 'staff', actor_name: 'Omar', on_behalf_of_name: null })).toBe('Omar');
    expect(actorLabel({ actor_type: 'system', actor_name: null })).toBe('System');
    expect(actorLabel({ actor_type: 'customer', actor_name: null })).toBe('Customer');
  });
  it('"all" has its own value and no start date; the others count back from now', () => {
    const now = Date.parse('2026-12-15T10:00:00Z');
    expect(PERIODS.map((p) => p.value)).toEqual(['1', '7', '30', 'all']);
    expect(periodStart('all', now)).toBeUndefined();
    expect(periodStart('1', now)).toBe('2026-12-14T10:00:00.000Z');
    expect(periodStart('30', now)).toBe('2026-11-15T10:00:00.000Z');
    expect(periodStart('', now)).toBe('2026-12-08T10:00:00.000Z'); // an unknown value falls back to 7 days
    expect(periodStart('abc', now)).toBe('2026-12-08T10:00:00.000Z');
  });
});

describe('ActivityPage', () => {
  let get: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    get = vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
      if (path === '/staff') return { items: [{ id: 5, name: 'Rana' }] };
      return {
        items: [
          { id: 2, actor_type: 'assistant', actor_staff_id: null, actor_name: null, on_behalf_of_staff_id: 5, on_behalf_of_name: 'Rana', entity: 'category', entity_id: 3, action: 'update', before_json: null, after_json: null, request_id: null, created_at: '2025-03-05T12:30:00Z' },
        ],
        nextCursor: null,
      };
    });
  });
  const activityCalls = () => get.mock.calls.filter((c: unknown[]) => c[0] === '/activity').map((c: unknown[]) => (c[1] as { query: Record<string, unknown> }).query);

  it('shows "Assistant for Rana", a singular label and the year of an older entry', async () => {
    renderApp(<ActivityPage />, { route: '/activity' });
    expect(await screen.findByText('Assistant for Rana')).toBeInTheDocument();
    expect(screen.getByText('category #3')).toBeInTheDocument();
    expect(screen.getByText(/5 Mar 2025/)).toBeInTheDocument();
  });

  it('"All time" is kept: it sends no start date, and the choice stays selected', async () => {
    const user = userEvent.setup();
    renderApp(<ActivityPage />, { route: '/activity' });
    await screen.findByText('Assistant for Rana');
    expect(activityCalls()[0]!.from).toEqual(expect.any(String)); // 7 days by default
    await user.click(screen.getByRole('combobox', { name: 'Period' }));
    await user.click(await screen.findByRole('option', { name: 'All time' }));
    await waitFor(() => expect(activityCalls().some((q: Record<string, unknown>) => q.from === undefined)).toBe(true));
    expect(screen.getByRole('combobox', { name: 'Period' })).toHaveTextContent('All time');
  });

  it('has Assistant connections and Sizes in the area filter', async () => {
    const user = userEvent.setup();
    renderApp(<ActivityPage />, { route: '/activity' });
    await screen.findByText('Assistant for Rana');
    await user.click(screen.getByRole('combobox', { name: 'Area' }));
    expect(await screen.findByRole('option', { name: 'Assistant connections' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Sizes' })).toBeInTheDocument();
  });
});
