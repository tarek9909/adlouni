import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { z } from 'zod';
import { can } from '../../types.ts';
import { ApiError, type AdminApi } from '../bridge.ts';
import { fetchImage, type FetchedImage } from '../../lib/fetch-image.ts';
import { createUploadLink, UPLOAD_LINK_MINUTES } from '../uploadLinks.ts';
import { Blocks, cents, compact, cursor, defineTool, id, isEmpty, limit, settle, type ContentBlock } from './define.ts';

const STATUS = z.enum(['draft', 'published', 'hidden']);
const HEX = z.string().describe('Colour as #RRGGBB, for example #D8C9B0');

/**
 * Photos sent back for Claude to look at in one call; more can be asked for by id.
 * Kept low because clients cap the size of a tool result (a 400 px photo is about 27,000 base64 characters).
 */
const PHOTOS_PER_VIEW = 3;
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif', '.avif', '.tif', '.tiff']);
const MAX_LOCAL_FILES = 40;

/** The product as the dashboard sees it, without internal fields. */
export function tidy(product: any) {
  if (!product || typeof product !== 'object') return product;
  const { search_text: _s, photos, ...rest } = product;
  return {
    ...rest,
    photos: (photos ?? []).map(({ storage_key: _k, ...ph }: any) => ph),
  };
}

async function photoBlocks(api: AdminApi, product: any, photoIds?: number[]): Promise<ContentBlock[]> {
  const all: any[] = product.photos ?? [];
  const chosen = photoIds?.length ? all.filter((p) => photoIds.includes(p.id)).slice(0, PHOTOS_PER_VIEW) : all.slice(0, PHOTOS_PER_VIEW);
  const colourName = new Map<number, string>((product.colours ?? []).map((c: any) => [c.id, c.name]));
  const images = await Promise.all(chosen.map((p) => api.media(p.urls.small)));
  const blocks: ContentBlock[] = [];
  chosen.forEach((p, i) => {
    const colour = p.colour_id ? `, colour ${colourName.get(p.colour_id) ?? p.colour_id}` : ', no colour linked';
    blocks.push({ type: 'text', text: `Photo id ${p.id}${p.is_cover ? ' (cover)' : ''}${colour}:` });
    blocks.push({ type: 'image', data: images[i]!.data.toString('base64'), mimeType: images[i]!.mimeType });
  });
  const notShown = all.filter((p) => !chosen.includes(p)).map((p) => p.id);
  if (notShown.length) blocks.push({ type: 'text', text: `Not shown: photo ids ${notShown.join(', ')}. Ask for them with photoIds (up to ${PHOTOS_PER_VIEW} at a time).` });
  return blocks;
}

async function localImages(paths: string[]): Promise<string[]> {
  const files: string[] = [];
  for (const p of paths) {
    const full = resolve(p);
    const info = await stat(full).catch(() => null);
    if (!info) throw new ApiError(404, 'path_not_found', `Nothing was found at ${p}.`);
    if (info.isDirectory()) {
      const names = (await readdir(full)).filter((n) => IMAGE_EXT.has(extname(n).toLowerCase()));
      names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      files.push(...names.map((n) => join(full, n)));
    } else files.push(full);
  }
  if (!files.length) throw new ApiError(422, 'no_files', 'No photos were found at that path.');
  if (files.length > MAX_LOCAL_FILES) throw new ApiError(422, 'too_many_files', `That is ${files.length} photos; add at most ${MAX_LOCAL_FILES} at a time.`);
  return files;
}

export const productTools = [
  defineTool({
    name: 'find_products',
    title: 'Search products',
    description:
      'Lists products, newest first, with price, status, category name, total available stock and cover photo. Use q to find a product by name before acting on it; when several match, ask which one is meant.',
    input: {
      q: z.string().optional().describe('Part of the title or slug'),
      categoryId: id.optional(),
      status: STATUS.optional(),
      featured: z.boolean().optional(),
      lowStock: z.boolean().optional().describe('true: only products with a size at or below the low-stock threshold'),
      cursor,
      limit: limit(),
    },
    readOnly: true,
    run: (a, { api }) =>
      api.get('/products', {
        q: a.q,
        category: a.categoryId,
        status: a.status,
        featured: a.featured === undefined ? undefined : String(a.featured),
        lowStock: a.lowStock ? 'true' : undefined,
        cursor: a.cursor,
        limit: a.limit ?? 25,
      }),
  }),

  defineTool({
    name: 'get_product',
    title: 'Get one product',
    description:
      'Everything about one product: fields, offered sizes, colours, photos and stock per colour and size (available = on_hand - reserved). Set showPhotos to true to also receive the photos themselves so you can look at them, for example to describe the product or match photos to colours.',
    input: {
      productId: id,
      showPhotos: z.boolean().optional().describe(`true: include up to ${PHOTOS_PER_VIEW} photos as images`),
      photoIds: z.array(id).optional().describe('With showPhotos: which photos to show; the first ones when omitted'),
    },
    readOnly: true,
    run: async (a, { api }) => {
      const product = await api.get(`/products/${a.productId}`);
      if (!a.showPhotos) return tidy(product);
      return new Blocks([{ type: 'text', text: JSON.stringify(tidy(product)) }, ...(await photoBlocks(api, product, a.photoIds))]);
    },
  }),

  defineTool({
    name: 'create_product',
    title: 'Create a product',
    description:
      'Creates a product. It starts as a draft (not visible in the store) unless status says otherwise. Get categoryId and sizeSetId from list_catalog. Photos are added afterwards with create_photo_upload_link. Prices are in cents: $45.00 is 4500.',
    input: {
      title: z.string(),
      description: z.string().nullable().optional(),
      fabricCare: z.string().nullable().optional().describe('Fabric and care text'),
      categoryId: id,
      sizeSetId: id,
      priceCents: cents.describe('Selling price in cents (4500 = $45.00)'),
      costCents: cents.nullable().optional().describe('What the store pays for it, in cents; used for margin only'),
      status: STATUS.optional().describe('draft when omitted'),
      isFeatured: z.boolean().optional(),
      sizeGuideOn: z.boolean().optional().describe('true shows the size guide; needs sizeChartId'),
      sizeChartId: id.nullable().optional(),
      sizeIds: z.array(id).optional().describe('Sizes of the size set this product comes in; every size of the set when omitted'),
      colours: z.array(z.object({ name: z.string(), hex: HEX })).optional(),
      stockPerVariant: z.number().int().min(0).optional().describe('Puts this quantity on hand for every colour and size, for example 5'),
    },
    run: async ({ stockPerVariant, ...fields }, { api }) => {
      const body: Record<string, unknown> = compact(fields);
      if (body.sizeIds === undefined) {
        const sets = await settle(api.get('/size-sets'));
        const set = 'items' in sets ? sets.items.find((s: any) => s.id === fields.sizeSetId) : undefined;
        if (set) body.sizeIds = set.sizes.map((s: any) => s.id);
      }
      let product = await api.post('/products', body);
      if (stockPerVariant && product.stock?.length) {
        product = await api.put(`/products/${product.id}/stock`, {
          items: product.stock.map((s: any) => ({ colourId: s.colour_id, sizeId: s.size_id, set: stockPerVariant })),
        });
      }
      return tidy(product);
    },
  }),

  defineTool({
    name: 'update_product',
    title: 'Edit a product',
    description:
      'Changes fields of a product; anything you leave out stays as it is. Use status to publish ("published"), hide ("hidden") or return to draft. sizeIds replaces the offered sizes (a size that still has stock cannot be removed). Colours, stock and photos have their own tools. Prices are in cents.',
    input: {
      productId: id,
      title: z.string().optional(),
      slug: z.string().optional(),
      description: z.string().nullable().optional(),
      fabricCare: z.string().nullable().optional(),
      categoryId: id.optional(),
      sizeSetId: id.optional().describe('Changing the size set removes all offered sizes; only allowed when all stock is 0'),
      priceCents: cents.optional().describe('Selling price in cents (4500 = $45.00)'),
      costCents: cents.nullable().optional(),
      status: STATUS.optional(),
      isFeatured: z.boolean().optional(),
      sizeGuideOn: z.boolean().optional(),
      sizeChartId: id.nullable().optional(),
      sizeIds: z.array(id).optional().describe('Full list of offered sizes'),
    },
    destructive: true,
    run: async ({ productId, sizeIds, ...fields }, { api }) => {
      const patch = compact(fields);
      if (isEmpty(patch) && sizeIds === undefined) throw new ApiError(400, 'nothing_to_change', 'Give at least one field to change.');
      let product: unknown;
      if (!isEmpty(patch)) product = await api.patch(`/products/${productId}`, patch);
      if (sizeIds !== undefined) product = await api.put(`/products/${productId}/sizes`, { sizeIds });
      return tidy(product);
    },
  }),

  defineTool({
    name: 'edit_product_colours',
    title: 'Add or edit product colours',
    description: 'Adds colours to a product and/or renames, recolours or reorders existing ones. New colours get stock rows at 0 for every offered size. To remove a colour use delete_item.',
    input: {
      productId: id,
      add: z.array(z.object({ name: z.string(), hex: HEX })).optional(),
      update: z.array(z.object({ colourId: id, name: z.string().optional(), hex: HEX.optional(), sortOrder: z.number().int().min(0).optional() })).optional(),
    },
    destructive: true,
    run: async (a, { api }) => {
      if (!a.add?.length && !a.update?.length) throw new ApiError(400, 'nothing_to_change', 'Give colours to add or update.');
      let product: unknown;
      for (const c of a.add ?? []) product = await api.post(`/products/${a.productId}/colours`, c);
      for (const { colourId, ...fields } of a.update ?? []) product = await api.patch(`/products/${a.productId}/colours/${colourId}`, compact(fields));
      return tidy(product);
    },
  }),

  defineTool({
    name: 'set_stock',
    title: 'Change stock',
    description:
      'Changes the quantity on hand per colour and size. For each line use set (new quantity) or add (positive to receive stock, negative to remove). Lines you do not list are untouched. Stock cannot go below what open orders have reserved. Get colour and size ids from get_product.',
    input: {
      productId: id,
      items: z
        .array(
          z.object({
            colourId: id,
            sizeId: id,
            set: z.number().int().min(0).optional().describe('New quantity on hand'),
            add: z.number().int().optional().describe('Change to the quantity on hand; used when set is not given'),
          }),
        )
        .min(1),
    },
    destructive: true,
    run: async (a, { api }) => tidy(await api.put(`/products/${a.productId}/stock`, { items: a.items })),
  }),

  defineTool({
    name: 'duplicate_product',
    title: 'Duplicate a product',
    description: 'Copies a product with its sizes and colours into a new draft titled "<title> (copy)". Stock starts at 0 and photos are not copied.',
    input: { productId: id },
    run: async (a, { api }) => tidy(await api.post(`/products/${a.productId}/duplicate`)),
  }),

  defineTool({
    name: 'bulk_update_products',
    title: 'Change many products at once',
    description: 'Applies one action to several products: publish, hide, draft, feature, unfeature or setCategory (needs categoryId). Returns how many products changed.',
    input: {
      productIds: z.array(id).min(1).max(500),
      action: z.enum(['publish', 'hide', 'draft', 'feature', 'unfeature', 'setCategory']),
      categoryId: id.optional().describe('Required for setCategory'),
    },
    destructive: true,
    run: (a, { api }) => api.post('/products/bulk', compact({ ids: a.productIds, action: a.action, categoryId: a.categoryId })),
  }),

  defineTool({
    name: 'create_photo_upload_link',
    title: 'Get a link for uploading product photos',
    description: `You cannot pass photos from the chat into the store. To add photos to a product, call this and give the person the link: they open it, choose the photos from their phone or computer and upload them. The link works for ${UPLOAD_LINK_MINUTES} minutes and only for this product. When they say they are done, call get_product with showPhotos to see what arrived, then set the cover and link photos to colours with update_product_photo.`,
    input: {
      productId: id,
      colourId: id.optional().describe('Link every photo uploaded through this link to this colour'),
    },
    run: async (a, { api, staff, publicOrigin }) => {
      if (!can(staff, 'products', 'edit')) throw new ApiError(403, 'forbidden_area', "You don't have access to this.");
      const product = await api.get(`/products/${a.productId}`);
      if (a.colourId && !product.colours.some((c: any) => c.id === a.colourId)) throw new ApiError(404, 'not_found', 'Colour not found.');
      const { token, expiresAt } = createUploadLink({ kind: 'product', productId: a.productId, colourId: a.colourId ?? null }, staff.id);
      return { url: `${publicOrigin}/upload/${token}`, product: product.title, expiresAt, validMinutes: UPLOAD_LINK_MINUTES };
    },
  }),

  defineTool({
    name: 'add_product_photos',
    title: 'Add product photos from this computer',
    description: `Adds photos to a product from files or folders on the computer the store server runs on (local testing). A folder adds every image in it, in name order; at most ${MAX_LOCAL_FILES} photos per call. The first photo of a product becomes its cover.`,
    input: {
      productId: id,
      paths: z.array(z.string()).min(1).describe('Full paths of image files or folders, for example C:\\Photos\\overshirt'),
      colourId: id.optional().describe('Link these photos to this colour'),
    },
    localOnly: true,
    run: async (a, { api }) => {
      const files = await localImages(a.paths);
      let product: any;
      for (let i = 0; i < files.length; i += 10) {
        const form = new FormData();
        for (const file of files.slice(i, i + 10)) form.append('files', new Blob([await readFile(file)]), basename(file));
        if (a.colourId) form.append('colourId', String(a.colourId));
        product = await api.upload('POST', `/products/${a.productId}/photos`, form);
      }
      return { added: files.length, product: tidy(product) };
    },
  }),

  defineTool({
    name: 'add_product_photos_from_urls',
    title: 'Add product photos from web addresses',
    description:
      'Adds photos to a product from direct links to image files on the public internet (for example a supplier page\'s image link, or a photo the person shared by link). The store downloads each one itself: up to 10 links per call, 15 MB each, http or https. A link that is not an image, too big, or not public is skipped and reported; the others are added. The first photo of a product becomes its cover. Photos pasted into the chat cannot be added this way: use create_photo_upload_link for those.',
    input: {
      productId: id,
      urls: z.array(z.string()).min(1).max(10).describe('Direct links to image files, for example https://example.com/coat.jpg'),
      colourId: id.optional().describe('Link these photos to this colour'),
    },
    run: async (a, { api, staff }) => {
      if (!can(staff, 'products', 'edit')) throw new ApiError(403, 'forbidden_area', "You don't have access to this.");
      const product = await api.get(`/products/${a.productId}`); // a missing product is refused before anything is downloaded
      if (a.colourId && !product.colours.some((c: any) => c.id === a.colourId)) throw new ApiError(404, 'not_found', 'Colour not found.');
      const got = await Promise.all(
        [...new Set(a.urls)].map(async (url) => {
          try {
            return { url, image: await fetchImage(url) };
          } catch (e) {
            return { url, error: e instanceof Error ? e.message : String(e) };
          }
        }),
      );
      const images = got.filter((g): g is { url: string; image: FetchedImage } => 'image' in g);
      const failed = got.filter((g): g is { url: string; error: string } => 'error' in g);
      if (!images.length) throw new ApiError(422, 'no_photos', `None of the links gave a photo: ${failed.map((f) => `${f.url}: ${f.error}`).join(' ')}`);
      const form = new FormData();
      for (const { image } of images) form.append('files', new Blob([new Uint8Array(image.data)], { type: image.contentType }), image.fileName);
      if (a.colourId) form.append('colourId', String(a.colourId));
      const updated = await api.upload('POST', `/products/${a.productId}/photos`, form);
      return { added: images.length, failed, product: tidy(updated) };
    },
  }),

  defineTool({
    name: 'update_product_photo',
    title: 'Set a photo as cover or link it to a colour',
    description: 'Makes a photo the cover of its product and/or links it to one of the product colours (null unlinks). To change the order of photos use reorder_items; to remove one use delete_item.',
    input: {
      productId: id,
      photoId: id,
      makeCover: z.boolean().optional().describe('true: this becomes the only cover photo'),
      colourId: id.nullable().optional(),
    },
    destructive: true,
    run: async (a, { api }) => {
      const body = compact({ isCover: a.makeCover ? true : undefined, colourId: a.colourId });
      if (isEmpty(body)) throw new ApiError(400, 'nothing_to_change', 'Set makeCover or colourId.');
      return tidy(await api.patch(`/products/${a.productId}/photos/${a.photoId}`, body));
    },
  }),

  defineTool({
    name: 'delete_item',
    title: 'Delete a photo, colour, slide or page',
    description:
      'Permanently deletes one thing: a product photo or a product colour (both need productId), a home slide, or an info page. This cannot be undone, so confirm with the person first. Products, categories, sizes, promotions, codes and delivery areas cannot be deleted; hide, end or deactivate them instead.',
    input: {
      kind: z.enum(['product_photo', 'product_colour', 'home_slide', 'page']),
      id: id.describe('Id of the photo, colour, slide or page'),
      productId: id.optional().describe('Required for product_photo and product_colour'),
    },
    destructive: true,
    run: async (a, { api }) => {
      if ((a.kind === 'product_photo' || a.kind === 'product_colour') && !a.productId) throw new ApiError(400, 'product_required', `kind "${a.kind}" needs productId.`);
      const path = {
        product_photo: `/products/${a.productId}/photos/${a.id}`,
        product_colour: `/products/${a.productId}/colours/${a.id}`,
        home_slide: `/home-slides/${a.id}`,
        page: `/pages/${a.id}`,
      }[a.kind];
      const result = await api.del(path);
      return result ? tidy(result) : { deleted: true };
    },
  }),
];
