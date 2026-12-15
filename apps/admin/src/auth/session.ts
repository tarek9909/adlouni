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

/**
 * Whether to ask /auth/me again after a failure: a network blip (status 0, a timeout) or a server
 * error (500+), up to 2 more times. An answer like 401 or 403 is final.
 */
export function retryMe(failures: number, e: unknown): boolean {
  if (failures >= 2) return false;
  if (e instanceof ApiError) return e.status === 0 || e.status >= 500;
  return true; // not an API answer at all (a bug or an aborted fetch): one more look costs nothing
}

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
    retry: retryMe,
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

/** Shown when the server could not be told about a sign out: the session may still be alive there. */
export const SIGN_OUT_OFFLINE = "You're signed out on this device. We couldn't reach the server, so sign out again when you're online.";

/**
 * Signs out here no matter what. Resolves true when the server ended the session too, false when
 * it could not be reached (the person is still sent to /login, with a notice).
 */
export function useSignOut() {
  const qc = useQueryClient();
  return async (): Promise<boolean> => {
    let serverOk = true;
    try {
      await api.post('/auth/logout');
    } catch {
      serverOk = false;
    }
    qc.clear();
    qc.setQueryData(meKey, null);
    return serverOk;
  };
}
