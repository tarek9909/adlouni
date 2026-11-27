import { z } from 'zod';
import { ApiError } from '../bridge.ts';
import { cents, compact, defineTool, id, isEmpty, settle } from './define.ts';
import { tidy } from './products.ts';

const LISTS = ['categories', 'size_sets', 'size_charts', 'delivery_areas'] as const;

export const catalogTools = [
  defineTool({
    name: 'list_catalog',
    title: 'List categories, sizes and delivery areas',
    description:
      'The reference lists you need to turn names into ids: categories (flat; build the tree from parent_id), size sets with their sizes, size charts and delivery areas. Call this before creating or editing a product, promotion, code or order.',
    input: { include: z.array(z.enum(LISTS)).optional().describe('Which lists to return; all four when omitted') },
    readOnly: true,
    run: async (a, { api }) => {
      const want = new Set(a.include?.length ? a.include : LISTS);
      const [categories, sizeSets, sizeCharts, deliveryAreas] = await Promise.all([
        want.has('categories') ? settle(api.get('/categories')) : undefined,
        want.has('size_sets') ? settle(api.get('/size-sets')) : undefined,
        want.has('size_charts') ? settle(api.get('/size-charts')) : undefined,
        want.has('delivery_areas') ? settle(api.get('/delivery-areas')) : undefined,
      ]);
      const items = (r: any) => (r && 'items' in r ? r.items : r);
      return compact({ categories: items(categories), sizeSets: items(sizeSets), sizeCharts: items(sizeCharts), deliveryAreas: items(deliveryAreas) });
    },
  }),

  defineTool({
    name: 'save_category',
    title: 'Create or edit a category',
    description: 'Creates a category (no id) or edits one (with id). Categories cannot be deleted; set isVisible to false to hide one from the store.',
    input: {
      id: id.optional().describe('Category to edit; omit to create'),
      name: z.string().optional().describe('Required when creating'),
      slug: z.string().optional().describe('URL part; made from the name when omitted'),
      parentId: id.nullable().optional().describe('Parent category id, or null for a top-level category'),
      isVisible: z.boolean().optional(),
    },
    destructive: true,
    run: async ({ id: categoryId, ...fields }, { api }) => {
      const body = compact(fields);
      return categoryId ? api.patch(`/categories/${categoryId}`, body) : api.post('/categories', body);
    },
  }),

  defineTool({
    name: 'save_size_set',
    title: 'Create or edit a size set',
    description:
      'A size set is a reusable list of sizes (for example S, M, L, XL or 38 to 45) that products pick from. Without id: creates a set from name and sizes. With id: renames the set, adds sizes at the end, and/or renames existing sizes. Sizes cannot be deleted.',
    input: {
      id: id.optional().describe('Size set to edit; omit to create'),
      name: z.string().optional().describe('Name of the set; required when creating'),
      sizes: z.array(z.string()).optional().describe('When creating: the size labels in display order'),
      addSizes: z.array(z.string()).optional().describe('When editing: labels to add at the end'),
      renameSizes: z.array(z.object({ sizeId: id, label: z.string() })).optional().describe('When editing: sizes to relabel'),
    },
    destructive: true,
    run: async (a, { api }) => {
      if (!a.id) return api.post('/size-sets', { name: a.name, sizes: a.sizes ?? [] });
      let result: unknown;
      if (a.name !== undefined) result = await api.patch(`/size-sets/${a.id}`, { name: a.name });
      for (const label of a.addSizes ?? []) result = await api.post(`/size-sets/${a.id}/sizes`, { label });
      for (const r of a.renameSizes ?? []) result = await api.patch(`/size-sets/${a.id}/sizes/${r.sizeId}`, { label: r.label });
      if (result === undefined) throw new ApiError(400, 'nothing_to_change', 'Give a new name, sizes to add or sizes to rename.');
      return result;
    },
  }),

  defineTool({
    name: 'save_size_chart',
    title: 'Create or edit a size chart',
    description:
      'A size chart is the measurement table shown as the size guide on a product page. Creates one (no id) or edits one (with id). When editing, a table you send replaces the whole table.',
    input: {
      id: id.optional().describe('Size chart to edit; omit to create'),
      name: z.string().optional().describe('Required when creating'),
      table: z
        .object({
          columns: z.array(z.string()).describe('Measurement column headings, for example ["Chest cm", "Length cm"]'),
          rows: z.array(z.object({ size: z.string(), values: z.array(z.string()).describe('One value per column') })),
        })
        .optional()
        .describe('Required when creating'),
      notes: z.string().nullable().optional(),
    },
    destructive: true,
    run: async ({ id: chartId, ...fields }, { api }) => {
      const body = compact(fields);
      return chartId ? api.patch(`/size-charts/${chartId}`, body) : api.post('/size-charts', body);
    },
  }),

  defineTool({
    name: 'save_delivery_area',
    title: 'Create or edit a delivery area',
    description: 'A delivery area is a place the store delivers to, with its delivery fee. Creates one (no id) or edits one (with id). Areas cannot be deleted; set isActive to false to stop offering one.',
    input: {
      id: id.optional().describe('Delivery area to edit; omit to create'),
      name: z.string().optional().describe('Required when creating'),
      feeCents: cents.optional().describe('Delivery fee in cents (400 = $4.00); required when creating'),
      isActive: z.boolean().optional(),
    },
    destructive: true,
    run: async ({ id: areaId, ...fields }, { api }) => {
      const body = compact(fields);
      if (areaId && isEmpty(body)) throw new ApiError(400, 'nothing_to_change', 'Give at least one field to change.');
      return areaId ? api.patch(`/delivery-areas/${areaId}`, body) : api.post('/delivery-areas', body);
    },
  }),

  defineTool({
    name: 'reorder_items',
    title: 'Change display order',
    description:
      'Sets the display order of a list. Send every id of that list in the order you want. kind "sizes" needs parentId = the size set id; kind "product_photos" needs parentId = the product id.',
    input: {
      kind: z.enum(['categories', 'sizes', 'delivery_areas', 'home_slides', 'product_photos']),
      ids: z.array(id).min(1).describe('All ids of the list, first to last'),
      parentId: id.optional().describe('Size set id for "sizes", product id for "product_photos"'),
    },
    destructive: true,
    run: async (a, { api }) => {
      const needsParent = a.kind === 'sizes' || a.kind === 'product_photos';
      if (needsParent && !a.parentId) throw new ApiError(400, 'parent_required', `kind "${a.kind}" needs parentId.`);
      const path = {
        categories: '/categories/order',
        sizes: `/size-sets/${a.parentId}/order`,
        delivery_areas: '/delivery-areas/order',
        home_slides: '/home-slides/order',
        product_photos: `/products/${a.parentId}/photos/order`,
      }[a.kind];
      const out = await api.put(path, { ids: a.ids });
      if (a.kind === 'product_photos') return tidy(out);
      return out ?? { ok: true };
    },
  }),
];
