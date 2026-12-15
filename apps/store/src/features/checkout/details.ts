import { normalizePhone } from '../../lib/format.ts';

/** What the shopper typed last time, kept on this device. */
export const DETAILS = 'adl:details';

export interface Details {
  name: string;
  phone: string;
  email: string;
  /** the region: a delivery area, which sets the fee */
  areaId: string;
  street: string;
  building: string;
  floor: string;
  referencePoint: string;
  note: string;
}

export const EMPTY: Details = { name: '', phone: '', email: '', areaId: '', street: '', building: '', floor: '', referencePoint: '', note: '' };
/** remembered between visits (a single `address` saved before the address had parts is dropped) */
export const KEEP = ['name', 'phone', 'email', 'areaId', 'street', 'building', 'floor', 'referencePoint'] as const;

export function loadDetails(): Details {
  try {
    const saved = JSON.parse(localStorage.getItem(DETAILS) ?? '{}') as Partial<Details>;
    const d = { ...EMPTY };
    for (const k of KEEP) if (typeof saved[k] === 'string') d[k] = saved[k];
    return d;
  } catch {
    return { ...EMPTY };
  }
}

/** The shopper's saved phone number in its normal form, or undefined (the cart drawer checks personal codes against it). */
export function savedPhone(): string | undefined {
  if (typeof localStorage === 'undefined') return undefined;
  return normalizePhone(loadDetails().phone) ?? undefined;
}
