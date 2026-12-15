/**
 * The checkout page's decisions as small pure functions, so each one has a unit test
 * (logic.test.ts): server errors on the form (P2.4), the automatic retry after "too fast" (P2.7),
 * the "total is updating" lock (P2.3), a region that was switched off (P2.9).
 */
import { ApiError } from '../../data/api.ts';
import type { Quote } from '../../data/types.ts';

/** The form fields in the order they appear on the page: the first one with an error gets focus. */
export const FIELD_ORDER = ['name', 'phone', 'email', 'areaId', 'street', 'building', 'floor', 'referencePoint', 'note'] as const;
export type FieldKey = (typeof FIELD_ORDER)[number];

export const FIELD_LABELS: Record<FieldKey, string> = {
  name: 'Full name',
  phone: 'Mobile number',
  email: 'Email',
  areaId: 'Region',
  street: 'Street',
  building: 'Building',
  floor: 'Floor',
  referencePoint: 'Reference point',
  note: 'Note for the courier',
};

export type FieldErrors = Partial<Record<FieldKey, string>>;

/**
 * Splits a `validation_failed` reply into messages for form fields and messages for anything the
 * form has no field for (they are only shown in the summary at the top, never dropped).
 */
export function serverFieldErrors(details: unknown): { fields: FieldErrors; extra: string[] } {
  const fields: FieldErrors = {};
  const extra: string[] = [];
  if (!Array.isArray(details)) return { fields, extra };
  for (const i of details as { path?: string; message?: string }[]) {
    const path = String(i?.path ?? '');
    const message = String(i?.message ?? '').trim() || 'Check this and try again.';
    const k = path.split('.')[0] as FieldKey;
    if ((FIELD_ORDER as readonly string[]).includes(k)) {
      if (!fields[k]) fields[k] = k === 'phone' ? 'Enter a valid mobile number.' : message;
    } else if (!extra.includes(message)) extra.push(message);
  }
  return { fields, extra };
}

/** Every message to list in the summary at the top: fields in page order, then the unmapped ones. */
export function summaryItems(fields: FieldErrors, extra: string[] = []): { key: FieldKey | null; text: string }[] {
  const out: { key: FieldKey | null; text: string }[] = [];
  for (const k of FIELD_ORDER) if (fields[k]) out.push({ key: k, text: `${FIELD_LABELS[k]}: ${fields[k]}` });
  for (const m of extra) out.push({ key: null, text: m });
  return out;
}

export const firstErrorField = (fields: FieldErrors): FieldKey | undefined => FIELD_ORDER.find((k) => fields[k]);

/** How long to wait before the one automatic retry after the server said "too fast" (null: not that error). */
export function tooFastDelay(err: unknown): number | null {
  if (!(err instanceof ApiError) || err.code !== 'too_fast') return null;
  const ms = Number((err.details as { retryAfterMs?: unknown } | undefined)?.retryAfterMs);
  return Number.isFinite(ms) ? Math.min(5000, Math.max(100, ms)) : 2000;
}

/** Runs `send`; when the server says "too fast", waits as long as it asks and sends once more. */
export async function sendWithTooFastRetry<T>(send: () => Promise<T>, wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<T> {
  try {
    return await send();
  } catch (e) {
    const ms = tooFastDelay(e);
    if (ms === null) throw e;
    await wait(ms);
    return send();
  }
}

/**
 * True while the total on screen may not be the one for what the shopper has typed: the quote is
 * loading, is showing the previous answer, or the phone has changed and its quote has not started.
 */
export function totalIsUpdating(q: { isFetching: boolean; isPlaceholderData: boolean }, phone: string | undefined, quotedPhone: string | undefined): boolean {
  return q.isFetching || q.isPlaceholderData || phone !== quotedPhone;
}

/** What to tell the shopper about the chosen region, from the server's answer (P2.9). */
export function regionState(areaId: number | undefined, q: Pick<Quote, 'deliveryAreaChosen'> | undefined, settled: boolean): 'none' | 'ok' | 'gone' {
  if (!areaId) return 'none';
  if (q && settled && !q.deliveryAreaChosen) return 'gone';
  return 'ok';
}

export const REGION_GONE = "This region isn't available any more, choose another.";
