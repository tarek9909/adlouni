import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDebounced } from './useDebounced.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('useDebounced (the quote follows the phone 400 ms after the last keystroke)', () => {
  it('holds the old value until the new one has stayed for the delay', () => {
    const { result, rerender } = renderHook(({ v }) => useDebounced(v, 400), { initialProps: { v: undefined as string | undefined } });
    expect(result.current).toBeUndefined();
    rerender({ v: '+9617012' });
    act(() => void vi.advanceTimersByTime(300));
    rerender({ v: '+96170123456' });
    act(() => void vi.advanceTimersByTime(300));
    expect(result.current).toBeUndefined(); // restarted by the second change
    act(() => void vi.advanceTimersByTime(150));
    expect(result.current).toBe('+96170123456');
  });
});
