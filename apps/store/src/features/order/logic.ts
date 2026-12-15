import { ApiError } from '../../data/api.ts';

export type TrackingView = 'loading' | 'ok' | 'stale' | 'notfound' | 'error';

/**
 * What the order page shows (P2.1). Once the order has been read, it stays on screen: a failed
 * refresh only adds a small "couldn't refresh" line ('stale'). The error page is for when there is
 * nothing to show; a 404 is its own message.
 */
export function trackingView(q: { data: unknown; error: unknown; isLoading: boolean }): TrackingView {
  if (q.data) return q.error ? 'stale' : 'ok';
  if (q.isLoading) return 'loading';
  if (q.error instanceof ApiError && q.error.status === 404) return 'notfound';
  return 'error';
}

/** The WhatsApp chat address for the shop's number, or null. */
export function whatsappLink(number: string | null | undefined, text?: string): string | null {
  const n = number?.replace(/\D/g, '');
  if (!n) return null;
  return `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}
