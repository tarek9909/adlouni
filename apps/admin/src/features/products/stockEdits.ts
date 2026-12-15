import type { StockChange } from './actions.ts';
import type { ProductDetail } from './types.ts';

/** Typed stock cells, keyed "colourId:sizeId" (or "none:sizeId"). null = the box was cleared. */
export type Edits = Record<string, number | null>;

export const cellKey = (colourId: number | null, sizeId: number) => `${colourId ?? 'none'}:${sizeId}`;
/**
 * Drops typed numbers for cells that no longer exist: a size was unticked or a colour removed after
 * typing (they would be refused as "not offered", failing the whole save: P3.6).
 */
export function pruneEdits(edits: Edits, product: Pick<ProductDetail, 'stock'>): Edits {
  const valid = new Set(product.stock.map((s) => cellKey(s.colour_id, s.size_id)));
  const next: Edits = {};
  for (const [k, v] of Object.entries(edits)) if (valid.has(k)) next[k] = v;
  return Object.keys(next).length === Object.keys(edits).length ? edits : next;
}

/** Cells that were cleared: they need a number before they can be saved. */
export const emptyCells = (edits: Edits): string[] => Object.keys(edits).filter((k) => edits[k] === null);

/**
 * What to send: every typed number that differs from the saved one, in an offered size. Cleared cells
 * are left out (and stay marked "Enter a number"); they block only themselves, not the other cells.
 */
export function stockItems(edits: Edits, product: Pick<ProductDetail, 'stock' | 'sizes'>): { items: StockChange[]; keys: string[] } {
  const offered = new Set(product.sizes.map((s) => s.id));
  const saved = new Map(product.stock.map((s) => [cellKey(s.colour_id, s.size_id), s.on_hand]));
  const items: StockChange[] = [];
  const keys: string[] = [];
  for (const [k, v] of Object.entries(edits)) {
    if (v === null) continue;
    const [rawColour, rawSize] = k.split(':');
    const sizeId = Number(rawSize);
    if (!offered.has(sizeId)) continue;
    keys.push(k);
    if (saved.get(k) !== v) items.push({ colourId: rawColour === 'none' ? null : Number(rawColour), sizeId, set: v });
  }
  return { items, keys };
}
