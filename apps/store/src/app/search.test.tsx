// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Card } from '../data/types.ts';
import { SearchResults, searchStatus } from './SearchLayer.tsx';

afterEach(cleanup);

const card = (id: number, title: string): Card => ({ id, title, slug: `p-${id}`, category: 'Hoodies', priceCents: 4000, originalPriceCents: null, badge: null, promotionEndsAt: null, soldOut: false, image: null });
const show = (props: Partial<React.ComponentProps<typeof SearchResults>>) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <SearchResults q="navy" hits={undefined} loading={false} error={null} onRetry={() => {}} onGo={() => {}} onAll={() => {}} {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('search results (P7.10)', () => {
  it('older results keep their own heading and are dimmed while a newer search loads', () => {
    const { container } = show({ q: 'nav', hits: [card(1, 'Navy hoodie')], loading: true });
    expect(screen.getByText(/for “nav”/)).toBeTruthy(); // the words the results came from
    expect((container.firstElementChild as HTMLElement).style.opacity).toBe('0.5');
  });

  it('an error with no results says so and offers Try again, instead of "Searching…" for ever', () => {
    const retry = vi.fn();
    show({ error: new Error('network down'), onRetry: retry });
    expect(screen.queryByText('Searching…')).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(/didn.t work/);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('shows Searching… only while there is neither an answer nor an error', () => {
    show({});
    expect(screen.getByText('Searching…')).toBeTruthy();
  });

  it('keeps the results when a refresh fails (an error only matters with nothing to show)', () => {
    show({ hits: [card(1, 'Navy hoodie')], error: new Error('x') });
    expect(screen.getByText('Navy hoodie')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('an empty answer says nothing matches', () => {
    show({ hits: [] });
    expect(screen.getByText(/Nothing matches “navy”/)).toBeTruthy();
  });

  it('the live line is short: a count, not the results', () => {
    expect(searchStatus('navy', [card(1, 'a'), card(2, 'b')], false)).toBe('2 pieces for navy');
    expect(searchStatus('navy', [card(1, 'a')], false)).toBe('1 piece for navy');
    expect(searchStatus('navy', [], false)).toBe('No pieces match navy');
    expect(searchStatus('navy', undefined, true)).toMatch(/failed/);
    expect(searchStatus('navy', undefined, false)).toBe('Searching');
  });
});
