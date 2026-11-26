import { beforeEach, describe, expect, it } from 'vitest';
import { cache } from '../src/lib/cache.ts';
import { makeArea, makeProduct, newPhone, order, resetDb, store } from './helpers.ts';

beforeEach(resetDb);

describe('cache request coalescing (single flight)', () => {
  it('runs the loader once for many simultaneous misses on one key', async () => {
    let calls = 0;
    const load = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return { v: 1 };
    };
    const results = await Promise.all(Array.from({ length: 25 }, () => cache.wrap('t:coalesce', 10_000, ['catalog'], load)));
    expect(calls).toBe(1);
    expect(results.every((r) => r.v === 1)).toBe(true);
  });

  it('does not store a value loaded while an invalidation happened', async () => {
    let n = 0;
    const slow = () => cache.wrap('t:stale', 10_000, ['catalog'], async () => {
      const mine = ++n;
      await new Promise((r) => setTimeout(r, 20));
      return mine;
    });
    const first = slow();
    cache.invalidate('catalog'); // an admin edit lands mid-load
    expect(await first).toBe(1);
    expect(await slow()).toBe(2); // reloaded, the stale value was not kept
  });

  it('a failed load is not cached and the next call retries', async () => {
    await expect(cache.wrap('t:fail', 10_000, [], async () => { throw new Error('db down'); })).rejects.toThrow('db down');
    expect(await cache.wrap('t:fail', 10_000, [], async () => 'ok')).toBe('ok');
  });
});

describe('catalogue cache after orders', () => {
  const avail = async (slug: string) => (await store().get(`/api/v1/products/${slug}`)).body.availability[0];

  it('stays warm while stock is plentiful and refreshes once a size is low or sold out', async () => {
    const p = await makeProduct({ stock: 6, sizes: ['S'] }); // low-stock threshold is 3
    const areaId = await makeArea();
    const line = { productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: 1 };
    expect(await avail(p.slug)).toMatchObject({ inStock: true, left: null });

    const before = cache.hits;
    expect((await order({ phone: newPhone(), areaId, items: [line] })).status).toBe(201); // 5 left
    await avail(p.slug);
    expect(cache.hits).toBeGreaterThan(before); // served from cache: nothing shoppers see changed

    expect((await order({ phone: newPhone(), areaId, items: [{ ...line, qty: 2 }] })).status).toBe(201); // 3 left
    expect(await avail(p.slug)).toMatchObject({ inStock: true, left: 3 }); // refreshed: "only 3 left"

    expect((await order({ phone: newPhone(), areaId, items: [{ ...line, qty: 3 }] })).status).toBe(201); // 0 left
    expect(await avail(p.slug)).toMatchObject({ inStock: false, left: null });
  });
});
