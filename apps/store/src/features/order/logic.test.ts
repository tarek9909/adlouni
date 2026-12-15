import { describe, expect, it } from 'vitest';
import { ApiError } from '../../data/api.ts';
import { trackingView, whatsappLink } from './logic.ts';

describe('P2.1 the order page keeps what it has', () => {
  const order = { number: 'ADL-1' };
  it('data plus a failed refresh stays on the order', () => {
    expect(trackingView({ data: order, error: new ApiError(0, 'network', 'x'), isLoading: false })).toBe('stale');
    expect(trackingView({ data: order, error: null, isLoading: false })).toBe('ok');
  });
  it('the error page is for no data; a 404 is its own message', () => {
    expect(trackingView({ data: undefined, error: new ApiError(500, 'x', 'x'), isLoading: false })).toBe('error');
    expect(trackingView({ data: undefined, error: new ApiError(404, 'not_found', 'x'), isLoading: false })).toBe('notfound');
    expect(trackingView({ data: undefined, error: null, isLoading: true })).toBe('loading');
  });
});

describe('whatsappLink', () => {
  it('keeps digits only, adds the text, and is null without a number', () => {
    expect(whatsappLink('+961 70 123 456', 'Hi there')).toBe('https://wa.me/96170123456?text=Hi%20there');
    expect(whatsappLink('+961 70 123 456')).toBe('https://wa.me/96170123456');
    expect(whatsappLink(null)).toBeNull();
    expect(whatsappLink('')).toBeNull();
  });
});

describe('the order page refresh retries', () => {
  it('twice for a failure, never for a missing order', async () => {
    const { trackingRetry } = await import('../../data/queries.ts');
    expect(trackingRetry(0, new ApiError(0, 'network', 'x'))).toBe(true);
    expect(trackingRetry(1, new ApiError(500, 'x', 'x'))).toBe(true);
    expect(trackingRetry(2, new ApiError(500, 'x', 'x'))).toBe(false);
    expect(trackingRetry(0, new ApiError(404, 'not_found', 'x'))).toBe(false);
  });
});
