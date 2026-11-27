export const AREAS = [
  'orders',
  'products',
  'catalog',
  'content',
  'promotions',
  'codes_loyalty',
  'customers',
  'delivery',
  'reports',
  'assistant',
] as const;
export type Area = (typeof AREAS)[number];
export type Level = 'view' | 'edit';

export interface StaffContext {
  id: number;
  name: string;
  email: string;
  role: 'owner' | 'staff';
  permissions: Partial<Record<Area, Level>>;
  sessionId: number;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** set by attachRequestId; also sent back as X-Request-Id */
      id: string;
      staff?: StaffContext;
      /** true when the request was made by the MCP bridge on behalf of `staff` */
      viaAssistant?: boolean;
    }
  }
}

export function can(staff: Pick<StaffContext, 'role' | 'permissions'>, area: Area | 'owner', level: Level = 'view'): boolean {
  if (staff.role === 'owner') return true;
  if (area === 'owner') return false;
  const p = staff.permissions[area];
  return p === 'edit' || (p === 'view' && level === 'view');
}
