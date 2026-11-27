import { useSyncExternalStore } from 'react';

/**
 * Cart kept in localStorage (no account needed) and shared across open tabs.
 * Lines hold only ids, quantity and display data; prices always come from the server quote.
 */
export interface CartLine {
  productId: number;
  colourId: number | null;
  sizeId: number;
  qty: number;
  title: string;
  slug: string;
  colour: string;
  size: string;
  image: string | null;
}

const KEY = 'adl:cart:v1';
const MAX_QTY = 20;
const keyOf = (l: Pick<CartLine, 'productId' | 'colourId' | 'sizeId'>) => `${l.productId}:${l.colourId}:${l.sizeId}`;

function read(): CartLine[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((l): l is CartLine => !!l && Number.isInteger(l.productId) && (l.colourId === null || Number.isInteger(l.colourId)) && Number.isInteger(l.sizeId) && Number.isInteger(l.qty) && l.qty > 0).slice(0, 50);
  } catch {
    return [];
  }
}

let lines: CartLine[] = typeof localStorage === 'undefined' ? [] : read();
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

function write(next: CartLine[]) {
  lines = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode: keep in memory */
  }
  emit();
}

if (typeof window !== 'undefined') {
  // another tab changed the cart
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {
      lines = read();
      emit();
    }
  });
}

export const cart = {
  get: () => lines,
  subscribe(f: () => void) {
    subs.add(f);
    return () => subs.delete(f);
  },
  add(l: CartLine) {
    const k = keyOf(l);
    const found = lines.find((x) => keyOf(x) === k);
    write(found ? lines.map((x) => (x === found ? { ...x, qty: Math.min(MAX_QTY, x.qty + l.qty) } : x)) : [...lines, { ...l, qty: Math.min(MAX_QTY, l.qty) }]);
  },
  setQty(l: Pick<CartLine, 'productId' | 'colourId' | 'sizeId'>, qty: number) {
    const k = keyOf(l);
    write(qty <= 0 ? lines.filter((x) => keyOf(x) !== k) : lines.map((x) => (keyOf(x) === k ? { ...x, qty: Math.min(MAX_QTY, qty) } : x)));
  },
  remove(l: Pick<CartLine, 'productId' | 'colourId' | 'sizeId'>) {
    const k = keyOf(l);
    write(lines.filter((x) => keyOf(x) !== k));
  },
  clear() {
    write([]);
  },
  keyOf,
  MAX_QTY,
};

export function useCart(): CartLine[] {
  return useSyncExternalStore(cart.subscribe, cart.get, () => []);
}

export const cartCount = (ls: CartLine[]) => ls.reduce((a, l) => a + l.qty, 0);
