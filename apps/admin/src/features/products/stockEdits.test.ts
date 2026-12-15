import { describe, expect, it } from 'vitest';
import { emptyCells, pruneEdits, stockItems, type Edits } from './stockEdits.ts';

const product = {
  sizes: [{ id: 1, label: 'S', sort_order: 1 }, { id: 2, label: 'M', sort_order: 2 }],
  stock: [
    { id: 1, colour_id: 10, size_id: 1, on_hand: 3, reserved: 0, available: 3 },
    { id: 2, colour_id: 10, size_id: 2, on_hand: 5, reserved: 0, available: 5 },
  ],
};

describe('stock grid edits (P3.6)', () => {
  it('numbers typed in a size that was unticked afterwards are dropped, so the save cannot fail on them', () => {
    const edits: Edits = { '10:1': 9, '10:2': 4, '10:3': 7 }; // size 3 was offered when it was typed
    expect(pruneEdits(edits, product)).toEqual({ '10:1': 9, '10:2': 4 });
    // and the numbers of a removed colour
    expect(pruneEdits({ '99:1': 2, '10:1': 1 }, product)).toEqual({ '10:1': 1 });
    // nothing to drop: the same object comes back (no needless re-render)
    expect(pruneEdits({ '10:1': 1 }, product)).toBeTruthy();
  });

  it('stockItems sends only changed cells in offered sizes', () => {
    const { items, keys } = stockItems({ '10:1': 3, '10:2': 8, '10:3': 1 }, product);
    expect(items).toEqual([{ colourId: 10, sizeId: 2, set: 8 }]);
    expect(keys.sort()).toEqual(['10:1', '10:2']);
  });

  it('a cleared box is never sent and is reported as needing a number; the other boxes still go', () => {
    const edits: Edits = { '10:1': null, '10:2': 6 };
    expect(emptyCells(edits)).toEqual(['10:1']);
    expect(stockItems(edits, product).items).toEqual([{ colourId: 10, sizeId: 2, set: 6 }]);
    // a no-colour cell uses colourId null
    expect(stockItems({ 'none:1': 2 }, { sizes: product.sizes, stock: [{ id: 9, colour_id: null, size_id: 1, on_hand: 0, reserved: 0, available: 0 }] }).items).toEqual([{ colourId: null, sizeId: 1, set: 2 }]);
  });
});
