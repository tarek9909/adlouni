import { describe, expect, it } from 'vitest';
import type { Product } from '../../data/types.ts';
import { colourOptions, startColour } from './BuyBox.tsx';

const base = { colours: [{ id: 1, name: 'Navy', hex: '#112' }], availability: [] } as unknown as Product;
const withStock = (a: { colourId: number | null; inStock: boolean }[], colours = base.colours) => ({ ...base, colours, availability: a.map((x) => ({ ...x, sizeId: 1, left: null })) }) as unknown as Product;

describe('"No colour" (P3.3)', () => {
  it('is hidden on a product with colours when its stock is 0', () => {
    const p = withStock([{ colourId: 1, inStock: true }, { colourId: null, inStock: false }]);
    expect(colourOptions(p).map((c) => c.name)).toEqual(['Navy']);
  });
  it('is still offered while leftover no-colour stock exists, so nobody loses a sale', () => {
    const p = withStock([{ colourId: 1, inStock: true }, { colourId: null, inStock: true }]);
    expect(colourOptions(p).map((c) => c.name)).toEqual(['Navy', 'No colour']);
  });
  it('a product with no colours at all has the single unnamed choice and starts on it', () => {
    const p = withStock([{ colourId: null, inStock: true }], []);
    expect(colourOptions(p)).toHaveLength(1);
    expect(startColour(p)).toBeNull();
  });
});
