import { useQuery } from '@tanstack/react-query';
import { api } from '../data/api.ts';
import { qk } from '../data/keys.ts';

export interface Category {
  id: number;
  parent_id: number | null;
  name: string;
  slug: string;
  /** a short line for the store's Shop menu and category page */
  blurb: string | null;
  image_key: string | null;
  /** small picture URL, or null */
  image: string | null;
  sort_order: number;
  is_visible: boolean;
  updated_at: string;
  product_count: number;
}
export interface SizeSet {
  id: number;
  name: string;
  updated_at: string;
  sizes: { id: number; size_set_id: number; label: string; sort_order: number }[];
}
export interface SizeChart {
  id: number;
  name: string;
  table_json: { columns: string[]; rows: { size: string; values: string[] }[] };
  notes: string | null;
  updated_at: string;
}

// Catalogue set-up changes rarely: fresh for 5 minutes, refreshed after any related action.
const FIVE_MIN = 5 * 60_000;

export const useCategories = () =>
  useQuery({ queryKey: qk.categories, queryFn: ({ signal }) => api.get<{ items: Category[] }>('/categories', { signal }).then((r) => r.items), staleTime: FIVE_MIN });
export const useSizeSets = () =>
  useQuery({ queryKey: qk.sizeSets, queryFn: ({ signal }) => api.get<{ items: SizeSet[] }>('/size-sets', { signal }).then((r) => r.items), staleTime: FIVE_MIN });
export const useSizeCharts = () =>
  useQuery({ queryKey: qk.sizeCharts, queryFn: ({ signal }) => api.get<{ items: SizeChart[] }>('/size-charts', { signal }).then((r) => r.items), staleTime: FIVE_MIN });

/** Categories in tree order with their depth, for selects */
export function categoryOptions(cats: Category[] | undefined): { id: number; label: string; depth: number; visible: boolean }[] {
  if (!cats) return [];
  const byParent = new Map<number | null, Category[]>();
  for (const c of cats) {
    const k = cats.some((p) => p.id === c.parent_id) ? c.parent_id : null;
    byParent.set(k, [...(byParent.get(k) ?? []), c]);
  }
  const out: { id: number; label: string; depth: number; visible: boolean }[] = [];
  const walk = (parent: number | null, depth: number) => {
    for (const c of (byParent.get(parent) ?? []).sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)) {
      out.push({ id: c.id, label: `${'— '.repeat(depth)}${c.name}`, depth, visible: c.is_visible });
      if (depth < 5) walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}
