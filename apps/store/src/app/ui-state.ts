import { useSyncExternalStore } from 'react';

/** Which overlay is open (cart, menu, search): one at a time, shared by any component. */
type Panel = 'cart' | 'menu' | 'search' | null;
let open: Panel = null;
const subs = new Set<() => void>();
export const panels = {
  get: () => open,
  set(p: Panel) {
    open = p;
    subs.forEach((f) => f());
  },
  subscribe(f: () => void) {
    subs.add(f);
    return () => subs.delete(f);
  },
};
export const usePanel = () => useSyncExternalStore(panels.subscribe, panels.get, () => null);
