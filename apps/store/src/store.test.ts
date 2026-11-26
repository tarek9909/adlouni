import { beforeEach, describe, expect, it } from 'vitest';
import { cart, cartCount } from './data/cart.ts';
import { qs } from './data/api.ts';
import { markdownToHtml, money, normalizePhone, timeLeft } from './lib/format.ts';

const line = (o: Partial<Parameters<typeof cart.add>[0]> = {}) => ({ productId: 1, colourId: 2, sizeId: 3, qty: 1, title: 'Tee', slug: 'tee', colour: 'Black', size: 'M', image: null, ...o });

describe('cart', () => {
  beforeEach(() => cart.clear());
  it('merges the same colour and size, caps quantity, removes at zero', () => {
    cart.add(line());
    cart.add(line({ qty: 2 }));
    expect(cart.get()).toHaveLength(1);
    expect(cart.get()[0]!.qty).toBe(3);
    cart.add(line({ sizeId: 4 }));
    expect(cartCount(cart.get())).toBe(4);
    cart.setQty(line(), 99);
    expect(cart.get()[0]!.qty).toBe(cart.MAX_QTY);
    cart.setQty(line(), 0);
    expect(cart.get()).toHaveLength(1);
    cart.remove(line({ sizeId: 4 }));
    expect(cart.get()).toHaveLength(0);
  });
  it('survives a reload through localStorage and ignores broken data', () => {
    cart.add(line());
    expect(JSON.parse(localStorage.getItem('adl:cart:v1')!)).toHaveLength(1);
    localStorage.setItem('adl:cart:v1', '{not json');
    window.dispatchEvent(new StorageEvent('storage', { key: 'adl:cart:v1' }));
    expect(cart.get()).toEqual([]);
  });
  it('notifies subscribers (the header count)', () => {
    let calls = 0;
    const off = cart.subscribe(() => calls++);
    cart.add(line());
    off();
    cart.add(line());
    expect(calls).toBe(1);
  });
});

describe('format', () => {
  it('money', () => {
    expect(money(4000)).toBe('$40');
    expect(money(2905)).toBe('$29.05');
    expect(money(123456)).toBe('$1,234.56');
  });
  it('phones', () => {
    expect(normalizePhone('70 123 456')).toBe('+96170123456');
    expect(normalizePhone('03 123456')).toBe('+9613123456');
    expect(normalizePhone('+44 20 7946 0958')).toBe('+442079460958');
    expect(normalizePhone('123')).toBeNull();
  });
  it('time left', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    expect(timeLeft('2026-12-03T04:00:00Z', now)).toBe('2 d 4 h');
    expect(timeLeft('2026-12-01T03:12:00Z', now)).toBe('3 h 12 min');
    expect(timeLeft('2026-12-01T00:00:30Z', now)).toBe('1 min');
    expect(timeLeft('2026-11-30T00:00:00Z', now)).toBeNull();
    expect(timeLeft(null, now)).toBeNull();
  });
  it('query strings drop empty values', () => {
    expect(qs({ a: 1, b: '', c: undefined, d: 'x y' })).toBe('?a=1&d=x+y');
  });
  it('markdown cannot inject HTML or script links', () => {
    const h = markdownToHtml('<script>x</script> [a](javascript:alert(1)) [b](/pages/x) **bold**');
    expect(h).not.toContain('<script');
    expect(h).not.toContain('javascript:');
    expect(h).toContain('<a href="/pages/x">b</a>');
    expect(h).toContain('<strong>bold</strong>');
  });
});
