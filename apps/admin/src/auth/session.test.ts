import { describe, expect, it } from 'vitest';
import { AREA_LINKS } from '../app/areas.ts';
import { routes } from '../app/router.tsx';
import { listActions } from '../data/actions.ts';
import { ApiError, buildQuery, errorMessage } from '../data/api.ts';
import { can } from './session.ts';
import '../features/orders/actions.ts';
import '../features/products/actions.ts';
import '../features/promotions/shared.ts';

describe('permissions', () => {
  const staff = { role: 'staff' as const, permissions: { orders: 'edit' as const, products: 'view' as const } };
  it('matches the API rules', () => {
    expect(can({ role: 'owner', permissions: {} }, 'owner', 'edit')).toBe(true);
    expect(can(staff, 'orders', 'edit')).toBe(true);
    expect(can(staff, 'products', 'view')).toBe(true);
    expect(can(staff, 'products', 'edit')).toBe(false);
    expect(can(staff, 'reports')).toBe(false);
    expect(can(staff, 'owner')).toBe(false);
    expect(can(null, 'orders')).toBe(false);
  });
  it('owner-only screens are guarded as owner in the menu', () => {
    for (const to of ['/settings', '/staff', '/activity']) expect(AREA_LINKS.find((l) => l.to === to)?.need).toBe('owner');
  });
  it('every area route is lazy-loaded (code-split)', () => {
    const app = routes.find((r) => r.children)!;
    const leaves = app.children!.flatMap((c) => c.children ?? [c]).filter((r) => r.path && r.path !== '*');
    expect(leaves.length).toBeGreaterThan(20);
    for (const r of leaves) expect(typeof r.lazy).toBe('function');
  });
});

describe('actions registry', () => {
  it('has unique ids, a permission and a readable description for each action', () => {
    const all = listActions();
    expect(all.length).toBeGreaterThan(15);
    expect(new Set(all.map((a) => a.id)).size).toBe(all.length);
    for (const a of all) {
      expect(a.id).toMatch(/^[a-z]+(\.[a-zA-Z]+)+$/);
      expect(a.level === 'view' || a.level === 'edit').toBe(true);
    }
    const ship = all.find((a) => a.id === 'orders.changeStatus')!;
    expect(ship.describe({ id: 1, number: 'ADL-1042', to: 'shipped' })).toBe('Move ADL-1042 to Shipped');
    const promo = all.find((a) => a.id === 'promotions.create')!;
    expect(promo.describe({ name: 'Winter', kind: 'percent', value: 20, minOrderCents: null, target: 'store', productIds: [], categoryIds: [], startsAt: '', endsAt: null })).toBe('20% off: Winter');
  });
});

describe('api client helpers', () => {
  it('builds query strings without empty values', () => {
    expect(buildQuery({ a: 1, b: '', c: undefined, d: null, e: [1, 2], f: 'x y' })).toBe('?a=1&e=1%2C2&f=x+y');
    expect(buildQuery({})).toBe('');
  });
  it('turns errors into plain messages with a reference for server errors', () => {
    expect(errorMessage(new ApiError(412, 'stale_record', 'x'))).toMatch(/changed by someone else/);
    expect(errorMessage(new ApiError(500, 'server_error', 'Something went wrong.', undefined, 'REQ1'))).toBe('Something went wrong. Reference: REQ1');
    expect(errorMessage(new ApiError(400, 'validation_failed', 'Some fields are not valid.', [{ path: 'title', message: 'Too short' }]))).toBe('Some fields are not valid. (title)');
    expect(errorMessage(new Error('x'))).toBe('Something went wrong. Please try again.');
  });
});
