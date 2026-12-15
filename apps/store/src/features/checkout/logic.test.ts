import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../data/api.ts';
import { firstErrorField, regionState, sendWithTooFastRetry, serverFieldErrors, summaryItems, tooFastDelay, totalIsUpdating } from './logic.ts';

describe('P2.4 server errors on the form', () => {
  it('maps field paths, keeps unmapped messages, and lists everything in the summary', () => {
    const { fields, extra } = serverFieldErrors([
      { path: 'phone', message: 'Invalid' },
      { path: 'street', message: 'Enter your street.' },
      { path: 'items.0.qty', message: 'Too many.' },
      { path: '', message: 'Pick a region.' },
      { path: 'items.1.qty', message: 'Too many.' },
    ]);
    expect(fields).toEqual({ phone: 'Enter a valid mobile number.', street: 'Enter your street.' });
    expect(extra).toEqual(['Too many.', 'Pick a region.']);
    const items = summaryItems(fields, extra);
    // fields in page order, then the rest: nothing is lost
    expect(items.map((i) => i.text)).toEqual(['Mobile number: Enter a valid mobile number.', 'Street: Enter your street.', 'Too many.', 'Pick a region.']);
    expect(items[0]!.key).toBe('phone');
    expect(items[2]!.key).toBeNull();
  });
  it('focus goes to the first field in page order, not the first one the server listed', () => {
    const { fields } = serverFieldErrors([
      { path: 'street', message: 'x' },
      { path: 'name', message: 'y' },
    ]);
    expect(firstErrorField(fields)).toBe('name');
    expect(firstErrorField({})).toBeUndefined();
  });
  it('copes with a reply that has no details', () => {
    expect(serverFieldErrors(undefined)).toEqual({ fields: {}, extra: [] });
  });
});

describe('P2.7 the one automatic retry after "too fast"', () => {
  const tooFast = (ms?: number) => new ApiError(400, 'too_fast', 'One moment', ms === undefined ? undefined : { retryAfterMs: ms });
  it('reads the delay the server asks for, within bounds', () => {
    expect(tooFastDelay(tooFast(1700))).toBe(1700);
    expect(tooFastDelay(tooFast(10))).toBe(100);
    expect(tooFastDelay(tooFast(60_000))).toBe(5000);
    expect(tooFastDelay(tooFast())).toBe(2000);
    expect(tooFastDelay(new ApiError(400, 'spam', 'no'))).toBeNull();
    expect(tooFastDelay(new Error('x'))).toBeNull();
  });
  it('waits and sends once more; the second answer is the result', async () => {
    const send = vi.fn().mockRejectedValueOnce(tooFast(1500)).mockResolvedValueOnce('placed');
    const wait = vi.fn().mockResolvedValue(undefined);
    await expect(sendWithTooFastRetry(send, wait)).resolves.toBe('placed');
    expect(wait).toHaveBeenCalledWith(1500);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('retries once only', async () => {
    const send = vi.fn().mockRejectedValue(tooFast(1000));
    const wait = vi.fn().mockResolvedValue(undefined);
    await expect(sendWithTooFastRetry(send, wait)).rejects.toMatchObject({ code: 'too_fast' });
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('other errors are not retried', async () => {
    const send = vi.fn().mockRejectedValue(new ApiError(409, 'sold_out', 'gone'));
    const wait = vi.fn();
    await expect(sendWithTooFastRetry(send, wait)).rejects.toMatchObject({ code: 'sold_out' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });
});

describe('P2.3 the total is updating', () => {
  it('is true while fetching, on a placeholder, or until the quote has the typed phone', () => {
    expect(totalIsUpdating({ isFetching: true, isPlaceholderData: false }, undefined, undefined)).toBe(true);
    expect(totalIsUpdating({ isFetching: false, isPlaceholderData: true }, undefined, undefined)).toBe(true);
    expect(totalIsUpdating({ isFetching: false, isPlaceholderData: false }, '+96170123456', undefined)).toBe(true);
    expect(totalIsUpdating({ isFetching: false, isPlaceholderData: false }, '+96170123456', '+96170123456')).toBe(false);
  });
});

describe('P2.9 a region that was switched off', () => {
  it('is gone when a region is picked but the server did not find it', () => {
    expect(regionState(5, { deliveryAreaChosen: false }, true)).toBe('gone');
    expect(regionState(5, { deliveryAreaChosen: true }, true)).toBe('ok');
    expect(regionState(undefined, { deliveryAreaChosen: false }, true)).toBe('none');
    // while the answer is still on its way the old one says nothing
    expect(regionState(5, { deliveryAreaChosen: false }, false)).toBe('ok');
  });
});
