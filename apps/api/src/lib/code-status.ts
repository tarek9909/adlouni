/**
 * What a promo code is right now. The nightly job flips `status` to "expired" some time after
 * `expires_at`; until then a code past its expiry would still read "active". Every code response
 * goes through here so the dashboard never shows an expired code as usable.
 */
export type CodeStatus = 'active' | 'disabled' | 'expired';

export function effectiveStatus(c: { status: CodeStatus; expires_at: Date | null }, now = new Date()): CodeStatus {
  return c.status === 'active' && c.expires_at && c.expires_at <= now ? 'expired' : c.status;
}

/** The same row with its status worked out. */
export function withEffectiveStatus<T extends { status: CodeStatus; expires_at: Date | null }>(c: T, now = new Date()): T {
  const status = effectiveStatus(c, now);
  return status === c.status ? c : { ...c, status };
}
