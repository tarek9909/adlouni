import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { z } from 'zod';
import { can } from '../../types.ts';
import { ApiError } from '../bridge.ts';
import { createUploadLink, UPLOAD_LINK_MINUTES } from '../uploadLinks.ts';
import { cents, compact, cursor, defineTool, id, isEmpty, isoDate, limit, settle } from './define.ts';

const REPORTS = ['overview', 'sales', 'by-category', 'by-product', 'sizes-colours', 'promotions', 'codes', 'refusals', 'returning-customers', 'loyalty'] as const;

export const contentTools = [
  defineTool({
    name: 'get_overview',
    title: 'Who am I and how is the store set up',
    description:
      'Start here. Returns the staff member you act for and their permissions (owner can do everything; staff have view or edit per area), how many orders are in each status, the current time, and for owners the store settings (name, time zone, low-stock threshold, WhatsApp message templates). The store sells in USD, cash on delivery only.',
    input: {},
    readOnly: true,
    run: async (_a, { api }) => {
      const [me, orderCounts, settings] = await Promise.all([api.get('/auth/me'), settle(api.get('/orders/counts')), settle(api.get('/settings'))]);
      const { flags: _f, ...staff } = me;
      return { staff, now: new Date().toISOString(), orderCounts, settings };
    },
  }),

  defineTool({
    name: 'update_settings',
    title: 'Change store settings',
    description:
      'Owner only. Changes store settings; anything you leave out stays as it is, including single fields inside store and templates. Templates are WhatsApp message texts: confirmOrder and shipped may use {name} {order} {total} {address}; loyaltyCode and campaignCode may use {name} {code} {discount} {expiry}.',
    input: {
      store: z
        .object({
          name: z.string().optional(),
          contactEmail: z.string().optional(),
          whatsappNumber: z.string().optional(),
          timeZone: z.string().optional().describe('IANA name, for example Asia/Beirut'),
          defaultCountryCode: z.string().optional().describe('Digits only, for example 961'),
        })
        .optional(),
      topBarText: z.string().optional().describe('The line shown at the very top of the store'),
      lowStockThreshold: z.number().int().min(0).optional(),
      refusalLimit: z.number().int().min(1).optional().describe('Refused orders before the dashboard suggests blocking a customer'),
      freeDeliveryThresholdCents: cents.nullable().optional().describe('Orders at or above this get free delivery; null switches it off'),
      ownerNotifyEmail: z.string().optional(),
      templates: z
        .object({ confirmOrder: z.string().optional(), shipped: z.string().optional(), loyaltyCode: z.string().optional(), campaignCode: z.string().optional() })
        .optional(),
    },
    destructive: true,
    run: async ({ store, templates, ...rest }, { api }) => {
      const patch: Record<string, unknown> = compact(rest);
      if (store || templates) {
        // the route replaces store and templates as whole objects, so fill in the fields that were not sent
        const now = await api.get('/settings');
        if (store) patch.store = { ...now.store, ...compact(store) };
        if (templates) patch.templates = { ...now.templates, ...compact(templates) };
      }
      if (isEmpty(patch)) throw new ApiError(400, 'nothing_to_change', 'Give at least one setting to change.');
      return api.patch('/settings', patch);
    },
  }),

  defineTool({
    name: 'list_content',
    title: 'List home slides and info pages',
    description:
      'Without pageId: the home page slides (placement carousel: the slides at the top of the store; banner: full-width lifestyle photos between the sections) and the list of info pages such as Delivery or Returns. With pageId: that page with its full text in Markdown.',
    input: { pageId: id.optional() },
    readOnly: true,
    run: async (a, { api }) => {
      if (a.pageId) return api.get(`/pages/${a.pageId}`);
      const [slides, pages] = await Promise.all([settle(api.get('/home-slides')), settle(api.get('/pages'))]);
      return { homeSlides: 'items' in slides ? slides.items : slides, pages: 'items' in pages ? pages.items : pages };
    },
  }),

  defineTool({
    name: 'save_home_slide',
    title: 'Create or edit a home slide',
    description:
      'Creates a slide (no id) or edits one (with id). imagePath only works on the computer the store server runs on (local testing); everywhere else, create a slide or change its picture with create_slide_upload_link instead. Text, link, schedule and isActive can be edited here anywhere. Use null to clear text, buttonText, linkUrl, promotionId, startsAt or endsAt.',
    input: {
      id: id.optional().describe('Slide to edit; omit to create'),
      imagePath: z.string().optional().describe('Full path of the image file; required when creating'),
      placement: z.enum(['carousel', 'banner']).optional().describe('carousel (default): the slides at the top of the home page; banner: a full-width lifestyle photo between the home page sections'),
      title: z.string().optional().describe('Required when creating'),
      text: z.string().nullable().optional(),
      buttonText: z.string().nullable().optional(),
      linkUrl: z.string().nullable().optional().describe('Where the slide leads, for example /c/coats'),
      promotionId: id.nullable().optional(),
      startsAt: isoDate.nullable().optional(),
      endsAt: isoDate.nullable().optional(),
      isActive: z.boolean().optional(),
    },
    destructive: true,
    run: async ({ id: slideId, imagePath, ...fields }, { api, localFiles }) => {
      const body = compact(fields);
      let form: FormData | undefined;
      if (imagePath) {
        if (!localFiles) throw new ApiError(422, 'no_local_files', 'This store cannot read files from a path. Add or change the slide image in the dashboard.');
        const file = resolve(imagePath);
        const data = await readFile(file).catch(() => null);
        if (!data) throw new ApiError(404, 'path_not_found', `Nothing was found at ${imagePath}.`);
        form = new FormData();
        form.append('image', new Blob([data]), basename(file));
      }
      if (!slideId) {
        if (!form) throw new ApiError(422, 'image_required', 'A new slide needs an image: give imagePath.');
        // multipart cannot carry null, and a new slide has nothing to clear
        for (const [k, v] of Object.entries(body)) if (v !== null) form.append(k, String(v));
        return api.upload('POST', '/home-slides', form);
      }
      if (!form && isEmpty(body)) throw new ApiError(400, 'nothing_to_change', 'Give at least one field to change.');
      let slide: unknown;
      if (form) slide = await api.upload('PATCH', `/home-slides/${slideId}`, form);
      if (!isEmpty(body)) slide = await api.patch(`/home-slides/${slideId}`, body);
      return slide;
    },
  }),

  defineTool({
    name: 'create_slide_upload_link',
    title: 'Get a link for a home slide picture',
    description: `You cannot pass pictures from the chat into the store. To add a home slide, or change the picture of one, call this and give the person the link: they open it and choose one picture from their phone or computer. Without slideId it creates a new slide from the fields given (title required) when the picture arrives, and works once. With slideId it replaces that slide's picture; change its text with save_home_slide. The link works for ${UPLOAD_LINK_MINUTES} minutes. When they say they are done, call list_content to see the slide.`,
    input: {
      slideId: id.optional().describe('Slide whose picture to replace; omit to create a new slide'),
      placement: z.enum(['carousel', 'banner']).optional().describe('carousel (default): the slides at the top of the home page; banner: a full-width lifestyle photo between the home page sections'),
      title: z.string().trim().min(1).max(160).optional().describe('Required for a new slide'),
      text: z.string().trim().max(400).nullable().optional(),
      buttonText: z.string().trim().max(60).nullable().optional(),
      linkUrl: z.string().trim().max(400).nullable().optional().describe('Where the slide leads, for example /c/coats'),
      promotionId: id.nullable().optional(),
      startsAt: isoDate.nullable().optional(),
      endsAt: isoDate.nullable().optional(),
      isActive: z.boolean().optional().describe('false keeps the new slide switched off; on when omitted'),
    },
    run: async ({ slideId, ...fields }, { api, staff, publicOrigin }) => {
      if (!can(staff, 'content', 'edit')) throw new ApiError(403, 'forbidden_area', "You don't have access to this.");
      if (slideId) {
        const extra = Object.keys(compact(fields));
        if (extra.length) throw new ApiError(400, 'use_save_home_slide', `With slideId this link only changes the picture; change ${extra.join(', ')} with save_home_slide.`);
        const slides = (await api.get('/home-slides')).items as Array<{ id: number; title: string }>;
        const slide = slides.find((s) => s.id === slideId);
        if (!slide) throw new ApiError(404, 'not_found', 'Slide not found.');
        const { token, expiresAt } = createUploadLink({ kind: 'slide', slideId }, staff.id);
        return { url: `${publicOrigin}/upload/${token}`, slide: slide.title, expiresAt, validMinutes: UPLOAD_LINK_MINUTES };
      }
      if (!fields.title) throw new ApiError(422, 'title_required', 'A new slide needs a title.');
      if (fields.startsAt && fields.endsAt && new Date(fields.endsAt) <= new Date(fields.startsAt)) throw new ApiError(422, 'bad_window', 'The end must be after the start.');
      if (fields.promotionId) await api.get(`/promotions/${fields.promotionId}`); // a missing promotion is refused now, not after the upload
      const { token, expiresAt } = createUploadLink({ kind: 'slide', slideId: null, slide: { ...fields, title: fields.title } }, staff.id);
      return { url: `${publicOrigin}/upload/${token}`, slide: fields.title, creates: 'a new slide, when the picture arrives', expiresAt, validMinutes: UPLOAD_LINK_MINUTES };
    },
  }),

  defineTool({
    name: 'save_page',
    title: 'Create or edit an info page',
    description: 'Creates an info page (no id) or edits one (with id), for example Delivery, Returns or About. The body is Markdown. slug is the URL part: lower-case letters, digits and dashes.',
    input: {
      id: id.optional().describe('Page to edit; omit to create'),
      slug: z.string().optional().describe('Required when creating'),
      title: z.string().optional().describe('Required when creating'),
      bodyMarkdown: z.string().optional().describe('Required when creating; when editing it replaces the whole text'),
    },
    destructive: true,
    run: ({ id: pageId, ...fields }, { api }) => (pageId ? api.patch(`/pages/${pageId}`, compact(fields)) : api.post('/pages', compact(fields))),
  }),

  defineTool({
    name: 'list_activity',
    title: 'Read the activity log',
    description:
      'Owner only. Who changed what and when, newest first. actor_type is staff, assistant (changes made through this connection), system or customer. entity is the kind of record, for example order, product, promotion, promo_code, customer, settings.',
    input: {
      entity: z.string().optional(),
      entityId: id.optional(),
      actorStaffId: id.optional().describe('Only changes made by this staff member'),
      from: isoDate.optional(),
      to: isoDate.optional(),
      cursor,
      limit: limit(25, 200),
    },
    readOnly: true,
    run: (a, { api }) => api.get('/activity', { entity: a.entity, entityId: a.entityId, actor: a.actorStaffId, from: a.from, to: a.to, cursor: a.cursor, limit: a.limit ?? 25 }),
  }),

  defineTool({
    name: 'get_report',
    title: 'Run a report',
    description:
      'Sales and performance reports for a range of days (inclusive, in the store time zone; the last 7 days when omitted; one year at most). overview: totals, sales by day, top 5 products, low stock. sales: per day with gross, savings, delivery fees and net. by-category, by-product, sizes-colours: units and revenue. promotions, codes, loyalty: how discounts performed. refusals: cancelled and refused rates. returning-customers: new against returning per day. Money is in cents (every money field name ends in Cents); cancelled and refused orders are not counted as sales.',
    input: {
      report: z.enum(REPORTS),
      from: z.string().optional().describe('First day, YYYY-MM-DD'),
      to: z.string().optional().describe('Last day, YYYY-MM-DD'),
    },
    readOnly: true,
    run: async (a, { api }) => reportNames(await api.get(`/reports/${a.report}`, { from: a.from, to: a.to })),
  }),
];

/**
 * The dashboard's report field names, made consistent for the assistant: every money field ends
 * in Cents and every id is camelCase (the same report mixed productId and product_id, and
 * revenue or gross gave no hint they were cents).
 */
const MONEY_KEYS: Record<string, string> = { revenue: 'revenueCents', gross: 'grossCents', savings: 'savingsCents', codes: 'codesCents', delivery: 'deliveryCents', net: 'netCents', discount_cents: 'discountCents', sales_cents: 'salesCents' };
function reportNames(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(reportNames);
  if (!v || typeof v !== 'object' || v instanceof Date) return v;
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    const key = MONEY_KEYS[k] ?? k.replace(/_(\w)/g, (_s, c: string) => c.toUpperCase());
    out[key] = reportNames(val);
  }
  return out;
}
