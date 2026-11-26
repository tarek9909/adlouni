import { useSyncExternalStore } from 'react';

/** The promo code a shopper typed, shared by the cart drawer and checkout for this visit. */
const KEY = 'adl:code';
let code = typeof sessionStorage === 'undefined' ? '' : (sessionStorage.getItem(KEY) ?? '');
const subs = new Set<() => void>();
export const promoCode = {
  get: () => code,
  set(v: string) {
    code = v.trim().toUpperCase().slice(0, 40);
    try {
      if (code) sessionStorage.setItem(KEY, code);
      else sessionStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
    subs.forEach((f) => f());
  },
  subscribe(f: () => void) {
    subs.add(f);
    return () => subs.delete(f);
  },
};
export const usePromoCode = () => useSyncExternalStore(promoCode.subscribe, promoCode.get, () => '');
