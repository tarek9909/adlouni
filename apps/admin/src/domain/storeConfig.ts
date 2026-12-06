import { useQuery } from '@tanstack/react-query';
import { screenName } from '../data/api.ts';

export interface StoreConfig {
  store: { name: string; whatsappNumber: string; phone?: string; currency: string; contactEmail: string };
  freeDeliveryThresholdCents: number | null;
  categories: { id: number; parent_id: number | null; name: string; slug: string }[];
  deliveryAreas: { id: number; name: string; fee_cents: number }[];
}

/** Public store config: active delivery areas for anyone who edits orders, even without the Delivery area. */
export function useStoreConfig() {
  return useQuery({
    queryKey: ['store-config'],
    queryFn: async ({ signal }) => {
      const r = await fetch('/api/v1/store/config', { signal, headers: import.meta.env.DEV ? { 'X-Screen': screenName() } : {} });
      if (!r.ok) throw new Error('Could not load the delivery areas.');
      return (await r.json()) as StoreConfig;
    },
    staleTime: 5 * 60_000,
  });
}
