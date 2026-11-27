import { z } from 'zod';
import { ApiError } from '../bridge.ts';
import { cents, compact, cursor, defineTool, id, isoDate, limit, settle } from './define.ts';

const REWARD = z.enum(['percent', 'fixed', 'free_delivery']);

const CAMPAIGN_FILTER = z.object({
  minDeliveredOrders: z.number().int().min(0).optional().describe('Customers with at least this many delivered orders'),
  minSpentCents: cents.optional().describe('Customers who spent at least this much, in cents'),
  inactiveDays: z.number().int().min(1).optional().describe('Customers whose last order is older than this many days'),
  areaId: id.optional().describe('Customers with an address in this delivery area'),
});

export const marketingTools = [
  defineTool({
    name: 'list_promotions',
    title: 'List promotions or get one',
    description:
      'Without promotionId: every promotion with its status (running, scheduled, paused, ended), the orders it drove and their sales. With promotionId: one promotion with the products or categories it covers. A promotion is a price reduction customers get automatically, with no code.',
    input: { promotionId: id.optional() },
    readOnly: true,
    run: (a, { api }) => (a.promotionId ? api.get(`/promotions/${a.promotionId}`) : api.get('/promotions')),
  }),

  defineTool({
    name: 'save_promotion',
    title: 'Create or edit a promotion',
    description:
      'Creates a promotion (no id) or edits one (with id; fields you leave out stay as they are). kind percent: value is 1-100 % off each item. kind fixed: value is cents off each item unit. kind order_amount: value is cents off the whole order once goods reach minOrderCents, and target must be store. target products needs productIds; target categories needs categoryIds. Leave endsAt out (or null) for an open-ended promotion. Set dryRun to true to see how many products it covers and an example price without saving anything; do this first and show the person the result before creating.',
    input: {
      id: id.optional().describe('Promotion to edit; omit to create'),
      dryRun: z.boolean().optional().describe('true: preview only, nothing is saved'),
      name: z.string().optional().describe('Required when creating'),
      kind: z.enum(['percent', 'fixed', 'order_amount']).optional().describe('Required when creating'),
      value: z.number().int().positive().optional().describe('Percent (1-100) or cents; required when creating'),
      minOrderCents: cents.nullable().optional(),
      target: z.enum(['store', 'products', 'categories']).optional().describe('store when omitted'),
      productIds: z.array(id).optional(),
      categoryIds: z.array(id).optional(),
      startsAt: isoDate.optional().describe('Required when creating; use the current time to start now'),
      endsAt: isoDate.nullable().optional(),
    },
    destructive: true,
    run: async ({ id: promotionId, dryRun, ...fields }, { api }) => {
      const body = compact(fields);
      if (!dryRun) return promotionId ? api.patch(`/promotions/${promotionId}`, body) : api.post('/promotions', body);
      if (!promotionId) return api.post('/promotions/preview', body);
      // previewing an edit: the preview route wants the whole promotion, so start from the saved one
      const now = await api.get(`/promotions/${promotionId}`);
      return api.post('/promotions/preview', {
        name: now.name,
        kind: now.kind,
        value: now.value,
        minOrderCents: now.min_order_cents,
        target: now.target,
        productIds: now.products.map((p: any) => p.id),
        categoryIds: now.categories.map((c: any) => c.id),
        startsAt: now.starts_at,
        endsAt: now.ends_at,
        ...body,
      });
    },
  }),

  defineTool({
    name: 'set_promotion_state',
    title: 'Pause, resume or end a promotion',
    description: 'pause stops a promotion until it is resumed. end stops it for good from this moment (a scheduled one never runs). Promotions cannot be deleted.',
    input: { promotionId: id, action: z.enum(['pause', 'resume', 'end']) },
    destructive: true,
    run: (a, { api }) => api.post(`/promotions/${a.promotionId}/${a.action}`),
  }),

  defineTool({
    name: 'find_codes',
    title: 'Search promo codes',
    description:
      'Lists promo codes, newest first. source: manual (made by staff), loyalty (earned by a delivered order), campaign (issued to a customer group), welcome. sent false finds personal codes that have not been sent to their customer yet.',
    input: {
      q: z.string().optional().describe('Part of the code'),
      status: z.enum(['active', 'disabled', 'expired']).optional(),
      source: z.enum(['manual', 'loyalty', 'campaign', 'welcome']).optional(),
      sent: z.boolean().optional(),
      cursor,
      limit: limit(25, 500),
    },
    readOnly: true,
    run: (a, { api }) =>
      api.get('/codes', { q: a.q, status: a.status, source: a.source, sent: a.sent === undefined ? undefined : String(a.sent), cursor: a.cursor, limit: a.limit ?? 25 }),
  }),

  defineTool({
    name: 'create_codes',
    title: 'Create promo codes',
    description:
      'Creates one promo code, or many at once when count and prefix are given (codes look like PREFIX-7KQ2MZ). kind percent: value 1-100. kind fixed: value in cents off the order. kind free_delivery: value is ignored. phone makes a single code personal to one customer. Money is in cents.',
    input: {
      code: z.string().optional().describe('The code text (4-40 letters, digits or dashes); generated when omitted. Not used with count.'),
      count: z.number().int().min(1).max(500).optional().describe('Create this many codes; needs prefix'),
      prefix: z.string().optional().describe('2-12 letters or digits put before each generated code'),
      kind: REWARD,
      value: z.number().int().min(0).optional(),
      minOrderCents: cents.nullable().optional().describe('Smallest order the code works on'),
      appliesTo: z.enum(['order', 'categories']).optional().describe('order when omitted'),
      categoryIds: z.array(id).optional().describe('Required when appliesTo is categories'),
      startsAt: isoDate.nullable().optional(),
      expiresAt: isoDate.nullable().optional(),
      maxUses: z.number().int().positive().nullable().optional().describe('Total uses allowed; unlimited when omitted'),
      maxUsesPerPhone: z.number().int().positive().nullable().optional(),
      phone: z.string().nullable().optional().describe('Customer phone for a personal code'),
    },
    run: async ({ count, prefix, code, phone, ...shared }, { api }) => {
      if (count !== undefined || prefix !== undefined) {
        if (!count || !prefix) throw new ApiError(400, 'count_and_prefix', 'Creating several codes needs both count and prefix.');
        const r = await api.post('/codes/bulk', { ...compact(shared), prefix, count });
        return { created: r.codes.length, codes: r.codes };
      }
      return api.post('/codes', compact({ ...shared, code, phone }));
    },
  }),

  defineTool({
    name: 'update_code',
    title: 'Disable, re-enable or re-date a promo code',
    description: 'Sets a promo code to disabled or active, and/or changes its expiry (null removes the expiry). Codes cannot be deleted.',
    input: {
      codeId: id,
      status: z.enum(['active', 'disabled']).optional(),
      expiresAt: isoDate.nullable().optional(),
    },
    destructive: true,
    run: ({ codeId, ...fields }, { api }) => api.patch(`/codes/${codeId}`, compact(fields)),
  }),

  defineTool({
    name: 'send_code_message',
    title: 'Send a personal code to its customer',
    description:
      'Gives a personal promo code to its customer and marks the code as sent. channel whatsapp (default) only builds the WhatsApp link and message: nothing is sent, give the link to the person to open. channel email sends the email now from the store Gmail (ask first); it fails with no_email when the customer has no email, email_opted_out when they unsubscribed from offers. Only works for codes that belong to a phone number.',
    input: { codeId: id, channel: z.enum(['whatsapp', 'email']).optional() },
    destructive: true, // it changes the code: marks it as sent
    run: (a, { api }) => api.post(a.channel === 'email' ? `/codes/${a.codeId}/email` : `/codes/${a.codeId}/send`),
  }),

  defineTool({
    name: 'list_loyalty',
    title: 'List loyalty rules and campaigns',
    description:
      'Loyalty rules issue a personal code automatically when an order is delivered: next_order rules on every delivered order, milestone rules when it is the customer\'s Nth delivered order. Campaigns are one-off batches of gift codes issued to a group of customers.',
    input: {},
    readOnly: true,
    run: async (_a, { api }) => {
      const [rules, campaigns] = await Promise.all([settle(api.get('/loyalty/rules')), settle(api.get('/loyalty/campaigns'))]);
      return { rules: 'items' in rules ? rules.items : rules, campaigns: 'items' in campaigns ? campaigns.items : campaigns };
    },
  }),

  defineTool({
    name: 'save_loyalty_rule',
    title: 'Create or replace a loyalty rule',
    description:
      'Creates a loyalty rule (no id) or replaces one (with id). Replacing overwrites every field, so send the complete rule each time: anything left out goes back to its default (isActive true, validDays 30). Rules cannot be deleted; send isActive false to switch one off.',
    input: {
      id: id.optional().describe('Rule to replace; omit to create'),
      name: z.string(),
      kind: z.enum(['next_order', 'milestone']),
      orderNumber: z.number().int().min(1).nullable().optional().describe('For milestone: which delivered order triggers it, for example 5'),
      rewardKind: REWARD,
      rewardValue: z.number().int().min(0).optional().describe('Percent (1-100) or cents; ignored for free_delivery'),
      minOrderCents: cents.nullable().optional(),
      validDays: z.number().int().min(1).max(365).optional().describe('How long the issued code works (default 30)'),
      isActive: z.boolean().optional(),
    },
    destructive: true,
    run: ({ id: ruleId, ...fields }, { api }) => (ruleId ? api.put(`/loyalty/rules/${ruleId}`, compact(fields)) : api.post('/loyalty/rules', compact(fields))),
  }),

  defineTool({
    name: 'create_campaign',
    title: 'Issue gift codes to a group of customers',
    description:
      'Issues one personal single-use gift code to every customer matching the filter (blocked customers are always left out) and emails each code to customers who gave an email, when Gmail is connected in Settings; the rest wait in find_codes with source campaign and sent false, to be sent on WhatsApp. This cannot be undone. Always call it with dryRun true first to get the number of customers, tell the person that number, and only then run it for real. The campaign runs in the background; this waits up to 20 seconds and returns its state (status done, or still issuing/sending).',
    input: {
      dryRun: z.boolean().optional().describe('true: only count the matching customers; nothing is issued'),
      name: z.string().optional().describe('Required unless dryRun'),
      filter: CAMPAIGN_FILTER,
      rewardKind: REWARD.optional().describe('Required unless dryRun'),
      rewardValue: z.number().int().min(0).optional(),
      minOrderCents: cents.nullable().optional(),
      validDays: z.number().int().min(1).max(365).optional().describe('How long each code works (default 30)'),
    },
    run: async ({ dryRun, filter, ...fields }, { api }) => {
      if (dryRun) {
        const p = (await api.post('/loyalty/campaigns/preview', { filter: compact(filter), limit: 1 })) as { customers: number };
        return { customers: p.customers };
      }
      let c = (await api.post('/loyalty/campaigns', { ...compact(fields), filter: compact(filter) })) as { id: number; status: string };
      // the campaign runs in the background: wait a little for it to finish
      for (let i = 0; i < 40 && ['queued', 'issuing', 'sending'].includes(c.status); i++) {
        await new Promise((r) => setTimeout(r, 500));
        const { recipients: _r, hasMore: _h, ...rest } = (await api.get(`/loyalty/campaigns/${c.id}`, { limit: 1 })) as { id: number; status: string; recipients: unknown; hasMore: unknown };
        c = rest;
      }
      return c;
    },
  }),
];
