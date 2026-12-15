// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GRID_KEY, readGrid, useGridChoice } from './grid.ts';
import { LoadMore, countText } from './LoadMore.tsx';
import { offered } from './Filters.tsx';
import { usePriceDraft } from './price.ts';

afterEach(cleanup);

describe('2 / 3 / 4 per row (P8.1)', () => {
  beforeEach(() => sessionStorage.clear());
  it('first renders the default (what the server drew), then picks up the saved choice after mount', () => {
    sessionStorage.setItem(GRID_KEY, '2');
    const seen: number[] = [];
    const { result } = renderHook(() => {
      const r = useGridChoice();
      seen.push(r[0]);
      return r;
    });
    expect(seen[0]).toBe(0); // the first render matches the server's HTML
    expect(result.current[0]).toBe(2); // then the effect applies the saved choice
  });
  it('saves a pick, and ignores values that are not 2, 3 or 4', () => {
    const { result } = renderHook(() => useGridChoice());
    act(() => result.current[1](3));
    expect(sessionStorage.getItem(GRID_KEY)).toBe('3');
    expect(readGrid()).toBe(3);
    sessionStorage.setItem(GRID_KEY, '7');
    expect(readGrid()).toBe(0);
    sessionStorage.setItem(GRID_KEY, 'x');
    expect(readGrid()).toBe(0);
  });
  it('works without storage (private mode)', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readGrid()).toBe(0);
    spy.mockRestore();
  });
});

describe('price boxes (P8.3)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const setup = (applied = { min: '', max: '' }) => {
    const apply = vi.fn();
    const hook = renderHook(({ a }) => usePriceDraft(a, apply), { initialProps: { a: applied } });
    return { apply, ...hook };
  };

  it('applies 500 ms after typing stops, once, with only digits and a dot', () => {
    const { result, apply } = setup();
    act(() => result.current.type('min', '$2'));
    act(() => result.current.type('min', '$20'));
    act(() => void vi.advanceTimersByTime(499));
    expect(apply).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1));
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith({ min: '20', max: '' });
  });

  it('flush applies a typed price at once (Show N pieces, closing the panel) and the timer then does nothing more', () => {
    const { result, apply } = setup();
    act(() => result.current.type('max', '45'));
    act(() => result.current.flush());
    expect(apply).toHaveBeenCalledWith({ min: '', max: '45' });
    act(() => void vi.advanceTimersByTime(2000));
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('flush with nothing typed (or nothing new) applies nothing', () => {
    const { result, apply } = setup({ min: '10', max: '' });
    act(() => result.current.flush());
    expect(apply).not.toHaveBeenCalled();
  });

  it('cancel (Clear) drops the pending price: it never comes back', () => {
    const { result, apply } = setup();
    act(() => result.current.type('min', '30'));
    act(() => result.current.cancel());
    act(() => void vi.advanceTimersByTime(2000));
    expect(apply).not.toHaveBeenCalled();
    expect(result.current.draft).toEqual({ min: '', max: '' });
    // a flush after Clear (the panel closes next) has nothing left to send
    act(() => result.current.flush());
    expect(apply).not.toHaveBeenCalled();
  });

  it('follows the address when it changes (a chip removed, back button)', () => {
    const { result, rerender } = setup({ min: '10', max: '20' });
    expect(result.current.draft).toEqual({ min: '10', max: '20' });
    rerender({ a: { min: '', max: '' } });
    expect(result.current.draft).toEqual({ min: '', max: '' });
  });
});

describe('Load more (P8.4, P8.10)', () => {
  it('says "Showing N of T" with a progress bar', () => {
    const { container } = render(<LoadMore shown={24} total={61} loading={false} error={false} onMore={() => {}} />);
    expect(screen.getByText('Showing 24 of 61')).toBeTruthy();
    expect((container.querySelector('.lmore-bar i') as HTMLElement).style.width).toBe(`${(24 / 61) * 100}%`);
  });
  it('without a total (older server) says "Showing N" and draws no bar', () => {
    const { container } = render(<LoadMore shown={24} loading={false} error={false} onMore={() => {}} />);
    expect(screen.getByText('Showing 24')).toBeTruthy();
    expect(container.querySelector('.lmore-bar')).toBeNull();
  });
  it('a failed load shows a message and "Try again", which loads again', () => {
    const more = vi.fn();
    render(<LoadMore shown={24} total={61} loading={false} error onMore={more} />);
    expect(screen.getByRole('alert').textContent).toMatch(/couldn.t load more/i);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(more).toHaveBeenCalledTimes(1);
  });
  it('shows no error while the retry is loading', () => {
    render(<LoadMore shown={24} total={61} loading error onMore={() => {}} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('counts pieces by the toolbar', () => {
    expect(countText(24, 61, true)).toBe('61 pieces');
    expect(countText(1, 1, false)).toBe('1 piece');
    expect(countText(24, undefined, true)).toBe('24+ pieces');
    expect(countText(5, undefined, false)).toBe('5 pieces');
  });
});

describe('filter options from the current list (P8.10)', () => {
  it('keeps an option when the list offers it or it is chosen, and everything when the list is unknown', () => {
    expect(offered(undefined, false, false)).toBe(true);
    expect(offered({ sizes: [], colours: [] }, false, false)).toBe(false);
    expect(offered({ sizes: [], colours: [] }, true, false)).toBe(true);
    expect(offered({ sizes: [1], colours: [] }, false, true)).toBe(true);
  });
});
