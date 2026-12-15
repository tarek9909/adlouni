import { describe, expect, it } from 'vitest';
import { qk } from '../../data/keys.ts';
import { bulkOrderStatus, changeOrderStatus, editOrder, recordReturn } from './actions.ts';
import { etagOfRow } from './types.ts';

const has = (keys: readonly unknown[][], k: readonly unknown[]) => keys.some((x) => JSON.stringify(x) === JSON.stringify(k));

describe('order actions refresh what they touch (P4.6)', () => {
  it('a bulk status change refreshes the codes list, the customers and the reports', () => {
    const keys = bulkOrderStatus.invalidates({ ids: [1, 2], to: 'cancelled' }, undefined) as unknown[][];
    expect(has(keys, qk.codes.all)).toBe(true);
    expect(has(keys, qk.customers.all)).toBe(true);
    expect(has(keys, qk.reports.all)).toBe(true);
  });
  it('an order edit refreshes the codes list, the customers and that order', () => {
    const keys = editOrder.invalidates({ id: 7 }, undefined) as unknown[][];
    expect(has(keys, qk.codes.all)).toBe(true);
    expect(has(keys, qk.customers.all)).toBe(true);
    expect(has(keys, qk.orders.detail(7))).toBe(true);
  });
  it('status moves and returns already did', () => {
    expect(has(changeOrderStatus.invalidates({ id: 7, number: 'x', to: 'confirmed' }, undefined) as unknown[][], qk.codes.all)).toBe(true);
    expect(has(recordReturn.invalidates({ id: 7, kind: 'return', items: [] }, undefined) as unknown[][], qk.codes.all)).toBe(true);
  });
});

describe('etagOfRow (P4.3)', () => {
  it('turns the list row\'s updated_at into the API\'s ETag', () => {
    expect(etagOfRow('2026-12-10T10:00:00.000Z')).toBe(`W/"${Date.parse('2026-12-10T10:00:00.000Z')}"`);
    expect(etagOfRow('W/"123"')).toBe('W/"123"');
    expect(etagOfRow(undefined)).toBeNull();
    expect(etagOfRow('nonsense')).toBeNull();
  });
});
