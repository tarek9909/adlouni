import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../data/api.ts';

export const AREAS = ['orders', 'products', 'catalog', 'content', 'promotions', 'codes_loyalty', 'customers', 'delivery', 'reports', 'assistant'] as const;
export type Area = (typeof AREAS)[number];
export type Level = 'view' | 'edit';
export type Need = Area | 'owner';

export interface Me {
  id: number;
  name: string;
  email: string;
  role: 'owner' | 'staff';
  permissions: Partial<Record<Area, Level>>;
  /** email: the store can email customers now (Gmail connected) */
  flags: { assistant: boolean; email?: boolean };
  store: { name: string; timeZone: string; lowStockThreshold: number; defaultCountryCode: string };
}

export function can(me: Pick<Me, 'role' | 'permissions'> | null | undefined, area: Need, level: Level = 'view'): boolean {
  if (!me) return false;
  if (me.role === 'owner') return true;
  if (area === 'owner') return false;
  const p = me.permissions[area];
  return p === 'edit' || (p === 'view' && level === 'view');
}

export const meKey = ['auth', 'me'] as const;

/** null = signed out. Fresh for 5 minutes, refreshed on window focus (plan section 7). */
export function useMe() {
  return useQuery({
    queryKey: meKey,
    queryFn: async (): Promise<Me | null> => {
      try {
        return await api.get<Me>('/auth/me');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: true,
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
  });
}

/** The signed-in person; only used under the authenticated layout. */
export function useStaff(): Me {
  const { data } = useMe();
  if (!data) throw new Error('useStaff outside a signed-in page');
  return data;
}

export function useCan() {
  const me = useStaff();
  return (area: Need, level: Level = 'view') => can(me, area, level);
}

export function useSignOut() {
  const qc = useQueryClient();
  return async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      qc.clear();
      qc.setQueryData(meKey, null);
    }
  };
}
